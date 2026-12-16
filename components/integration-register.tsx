"use client";

import "./integration-register.css";

import { useEffect, useState, type FormEvent } from "react";
import { Button, ErrorSummary, FieldGroup, FormActions } from "@gemsforge/ui";
import { StudioSelect, StudioTextField } from "@/components/studio-form";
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

/**
 * Edits one allowance without changing the saved register until the owner submits.
 * Fields, the problem summary and the buttons are GemsForge UI library parts (#436).
 */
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
      <StudioTextField label="Subscription plan name" value={draft.planName ?? "Unknown"} maxLength={64} onChange={value => change("planName", value)} />
      {(["app", "alias", "shared", "unit", "timezone"] as const).map(key => <StudioTextField key={key}
        label={{ app: "Consuming app", alias: "Account or project alias", shared: "Shared allowance alias", unit: "Unit", timezone: "Reset timezone" }[key]}
        value={draft[key]} maxLength={key === "timezone" ? 64 : 32} onChange={value => change(key, value)} />)}
      {([
        ["method", METHODS], ["environment", ["production", "staging", "development", "unknown"]],
        ["kind", QUOTA_KINDS], ["window", ["minute", "hour", "day", "month", "total", "unknown"]],
        ["plan", ["verified", "configured", "unknown"]], ["state", ["active", "disabled", "optional", "unavailable"]],
        ["evidence", ["unknown", "provider console", "response headers", "manual report"]],
      ] as const).map(([key, options]) => <StudioSelect key={key}
        label={{ method: "Connection", environment: "Environment", kind: "Quota type", window: "Window", plan: "Allowance type", state: "State", evidence: "Verification source" }[key]}
        value={draft[key]} onChange={value => change(key, value as never)}>{options.map(option => <option key={option}>{option}</option>)}</StudioSelect>)}
      {(["limit", "used"] as const).map(key => <StudioTextField key={key} label={key === "limit" ? "Allowance" : "Measured usage"}
        type="number" min={key === "limit" ? 1 : 0} step="any" value={draft[key] === null ? "" : String(draft[key])} onChange={value => change(key, value === "" ? null : Number(value))} />)}
      {(["verifiedAt", "measuredAt", "resetAt"] as const).map(key => <StudioTextField key={key}
        label={{ verifiedAt: "Verified at", measuredAt: "Measured at", resetAt: "Next reset (if known)" }[key]}
        type="datetime-local" value={localTime(draft[key])} onChange={value => change(key, value ? new Date(value).toISOString() : "")} />)}
    </div>
    <ErrorSummary errors={[]} formError={error || undefined} title="This allowance can't be saved yet" titleLevel={4} />
    <FormActions align="start">
      <Button type="submit" variant="outline">Save allowance</Button>
      <Button variant="outline" tone="neutral" onPress={onCancel}>Cancel</Button>
    </FormActions>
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
    <Button variant="outline" disabled={busy} onPress={() => { setBusy(true); void load(); }}>Reload register</Button>
    {loaded && <>
      <FieldGroup legend="Warning thresholds (%)" disabled={busy}>
        <div className="integration-fields">{thresholds.map((value, index) => <StudioTextField key={index} label={`Threshold ${index + 1}`}
          type="number" min="1" max="100" value={value ? String(value) : ""} onChange={next => setThresholds(old => old.map((n, i) => i === index ? Number(next) : n))} />)}</div>
        <Button variant="outline" onPress={() => void save({ ...register, thresholds })}>Save thresholds</Button>
      </FieldGroup>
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
                <Button variant="outline" onPress={() => setEditing(a)}>Edit allowance</Button>{" "}
                <Button variant="outline" tone="neutral" disabled={busy} onPress={() => {
                  if (window.confirm("Remove this allowance from the register?")) void save({ ...register, allowances: register.allowances.filter(row => row.id !== a.id) });
                }}>Remove allowance</Button>
              </div>;
            })}
            <Button variant="outline" onPress={() => setEditing(newAllowance(provider.id))}>Add allowance</Button>
            {editing?.integration === provider.id && <AllowanceEditor key={editing.id} initial={editing} onCancel={() => setEditing(null)}
              onSave={a => void save(updateAllowance(register, a))} />}
          </li>)}
        </ul>
      </details>
    </>}
  </div>;
}
