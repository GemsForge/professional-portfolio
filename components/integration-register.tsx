"use client";

import "./integration-register.css";

import { useEffect, useState, type FormEvent } from "react";
import { EMPTY_REGISTER, INTEGRATIONS, PUBLIC_LIMITS, METHODS, QUOTA_KINDS, allowanceStatus, validateRegister, updateAllowance, type Allowance, type IntegrationId, type IntegrationRegister } from "@/lib/integration-register";

/** Creates an empty manual record. No public default is copied into an account allowance. */
function newAllowance(integration: IntegrationId): Allowance {
  const provider = INTEGRATIONS.find(p => p.id === integration)!;
  return {
    id: crypto.randomUUID(), integration, app: provider.app, method: provider.method.startsWith("REST") ? "REST" : "Apps Script",
    planName: "Unknown", environment: "unknown", alias: "", shared: "", kind: "rate", unit: "requests", window: "unknown",
    timezone: "", plan: "unknown", limit: null, used: null, verifiedAt: "", measuredAt: "", resetAt: "", state: "active", evidence: "unknown",
  };
}

/** Converts stored UTC timestamps to local input values for owner verification. */
function localTime(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Edits one allowance without changing the saved register until the owner submits. */
function AllowanceEditor({ initial, onSave, onCancel }: { initial: Allowance; onSave: (a: Allowance) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState("");
  const change = <K extends keyof Allowance>(key: K, value: Allowance[K]) => setDraft(old => ({ ...old, [key]: value }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!validateRegister({ ...EMPTY_REGISTER, allowances: [draft] })) {
      setError("Check the aliases, dates, plan and measurement fields. Use short labels without account IDs or credentials.");
      return;
    }
    onSave(draft);
  };
  return <form onSubmit={submit} className="dash-wait-group">
    <p className="dash-muted">Use short, non-identifying aliases. Never enter keys, emails or private account IDs. Enter measurements only when verified for this allowance.</p>
    <div className="integration-fields">
      <label>Subscription plan name<input value={draft.planName ?? "Unknown"} maxLength={64} onChange={e => change("planName", e.target.value)} /></label>
      {(["app", "alias", "shared", "unit", "timezone"] as const).map(key => <label key={key}>
        {{ app: "Consuming app", alias: "Account or project alias", shared: "Shared allowance alias", unit: "Unit", timezone: "Reset timezone" }[key]}
        <input value={draft[key]} maxLength={key === "timezone" ? 64 : 32} onChange={e => change(key, e.target.value)} />
      </label>)}
      {([
        ["method", METHODS], ["environment", ["production", "staging", "development", "unknown"]],
        ["kind", QUOTA_KINDS], ["window", ["minute", "hour", "day", "month", "total", "unknown"]],
        ["plan", ["verified", "configured", "unknown"]], ["state", ["active", "disabled", "optional", "unavailable"]],
        ["evidence", ["unknown", "provider console", "response headers", "manual report"]],
      ] as const).map(([key, options]) => <label key={key}>
        {{ method: "Connection", environment: "Environment", kind: "Quota type", window: "Window", plan: "Allowance type", state: "State", evidence: "Verification source" }[key]}
        <select value={draft[key]} onChange={e => change(key, e.target.value as never)}>{options.map(option => <option key={option}>{option}</option>)}</select>
      </label>)}
      {(["limit", "used"] as const).map(key => <label key={key}>{key === "limit" ? "Allowance" : "Measured usage"}
        <input type="number" min={key === "limit" ? 1 : 0} step="any" value={draft[key] ?? ""} onChange={e => change(key, e.target.value === "" ? null : Number(e.target.value))} />
      </label>)}
      {(["verifiedAt", "measuredAt", "resetAt"] as const).map(key => <label key={key}>
        {{ verifiedAt: "Verified at", measuredAt: "Measured at", resetAt: "Next reset (if known)" }[key]}
        <input type="datetime-local" value={localTime(draft[key])} onChange={e => change(key, e.target.value ? new Date(e.target.value).toISOString() : "")} />
      </label>)}
    </div>
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="studio-button studio-button-secondary">Save allowance</button>{" "}
    <button type="button" className="studio-button studio-button-secondary" onClick={onCancel}>Cancel</button>
  </form>;
}

/** Reads the owner register and validates the response before exposing it to the panel. */
async function readRegister() {
  const response = await fetch("/api/owner-dashboard/integrations", { cache: "no-store" });
  const data = await response.json() as { register?: unknown; revision?: string | null; error?: string };
  if (!response.ok || !validateRegister(data.register)) throw new Error(data.error || "Could not read the register.");
  return { register: data.register, revision: data.revision ?? null };
}

/** The maintained register sits beside the existing live limits and token checks. */
export function IntegrationRegisterPanel() {
  const [register, setRegister] = useState<IntegrationRegister>(EMPTY_REGISTER);
  const [revision, setRevision] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState<Allowance | null>(null);
  const [thresholds, setThresholds] = useState<number[]>([70, 90, 100]);
  const [now, setNow] = useState<Date | null>(null);
  const load = async () => {
    try {
      const data = await readRegister();
      setRegister(data.register); setThresholds(data.register.thresholds); setRevision(data.revision ?? null);
      setLoaded(true); setEditing(null); setNow(new Date()); setMessage("");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not read the register."); }
    finally { setBusy(false); }
  };
  useEffect(() => {
    let active = true;
    void readRegister().then(data => {
      if (!active) return;
      setRegister(data.register); setThresholds(data.register.thresholds); setRevision(data.revision);
      setLoaded(true); setNow(new Date());
    }).catch(error => {
      if (active) setMessage(error instanceof Error ? error.message : "Could not read the register.");
    }).finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);
  // Recompute freshness while the panel stays open, including minute-window readings.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  const save = async (next: IntegrationRegister) => {
    if (!validateRegister(next)) { setMessage("Check thresholds and shared allowances. Shared entries must have matching measurements."); return; }
    setBusy(true);
    try {
      const response = await fetch("/api/owner-dashboard/integrations", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ register: next, revision }),
      });
      const data = await response.json() as { register?: unknown; revision?: string; error?: string };
      if (!response.ok || !validateRegister(data.register)) throw new Error(data.error || "Could not save the register.");
      setRegister(data.register); setRevision(data.revision ?? null); setThresholds(data.register.thresholds);
      setEditing(null); setNow(new Date()); setMessage("Register saved.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save the register."); }
    finally { setBusy(false); }
  };
  return <div className="dash-register">
    <h3 className="dash-subhead">API integration register</h3>
    <p className="dash-muted">Public guidance is separate from account allowances. Usage is manually verified unless a live source is shown above. Google’s own MCP Standard Tier enforcement across projects is announced for April 1, 2027; those quotas do not establish a ChatGPT connector allowance.</p>
    {message && <p role="status">{message}</p>}
    <button type="button" className="studio-button studio-button-secondary" disabled={busy} onClick={() => { setBusy(true); void load(); }}>Reload register</button>
    {loaded && <>
      <fieldset disabled={busy}>
        <legend>Warning thresholds (%)</legend>
        <div className="integration-fields">{thresholds.map((value, index) => <label key={index}>Threshold {index + 1}
          <input type="number" min="1" max="100" value={value || ""} onChange={e => setThresholds(old => old.map((n, i) => i === index ? Number(e.target.value) : n))} />
        </label>)}</div>
        <button type="button" className="studio-button studio-button-secondary" onClick={() => void save({ ...register, thresholds })}>Save thresholds</button>
      </fieldset>
      <details><summary>Integration inventory · {INTEGRATIONS.length} providers</summary>
        <ul className="dash-list dash-limits">
          {INTEGRATIONS.map(provider => <li key={provider.id}>
            <span className="dash-meta"><strong>{provider.name}</strong>
              <span className="dash-chip">{"candidate" in provider ? "Candidate" : "optional" in provider ? "Optional" : "Account unverified"}</span></span>
            <span>{provider.app} · {provider.method}</span>
            <span className="dash-muted">{provider.note}</span>
            {PUBLIC_LIMITS[provider.id]?.map(limit => <span className="dash-muted" key={limit}>{limit}</span>)}
            {PUBLIC_LIMITS[provider.id] && <span className="dash-muted">Public reference checked 14 Dec 2026 · account plan unverified</span>}
            <a href={provider.url} target="_blank" rel="noopener noreferrer">Provider documentation<span className="visually-hidden"> for {provider.name} (opens in a new tab)</span></a>
            {register.allowances.filter(a => a.integration === provider.id).map(a => {
              const status = allowanceStatus(a, register.thresholds, now ?? new Date());
              return <div key={a.id}>
                <p>{a.app} · {a.method} · {a.environment} · {a.kind} · {a.window}{a.alias ? ` · ${a.alias}` : ""}{a.shared ? ` · shared: ${a.shared} (same allowance)` : ""}</p>
                <p className={status.warning ? "dash-chip dash-chip-warn" : "dash-muted"}>
                  {status.state === "measured" ? `${a.used} / ${a.limit} ${a.unit} · ${Math.round(status.percent!)}% · ${status.remaining} remaining${status.warning ? ` · ${status.warning}% warning` : ""}` : `${status.state}${a.used !== null ? ` · last reading ${a.used} ${a.unit}` : ""}`}
                </p>
                <p className="dash-muted">Plan {a.planName ?? "Unknown"} · Allowance {a.limit ?? "unknown"} {a.unit} · {a.plan} · {a.evidence} · verified {a.verifiedAt || "unknown"} · measured {a.measuredAt || "unknown"} · reset {a.resetAt || "unknown"} {a.timezone}</p>
                <button type="button" className="studio-button studio-button-secondary" onClick={() => setEditing(a)}>Edit allowance</button>{" "}
                <button type="button" className="studio-button studio-button-secondary" disabled={busy} onClick={() => {
                  if (window.confirm("Remove this allowance from the register?")) void save({ ...register, allowances: register.allowances.filter(row => row.id !== a.id) });
                }}>Remove allowance</button>
              </div>;
            })}
            <button type="button" className="studio-button studio-button-secondary" onClick={() => setEditing(newAllowance(provider.id))}>Add allowance</button>
            {editing?.integration === provider.id && <AllowanceEditor key={editing.id} initial={editing} onCancel={() => setEditing(null)}
              onSave={a => void save(updateAllowance(register, a))} />}
          </li>)}
        </ul>
      </details>
    </>}
  </div>;
}
