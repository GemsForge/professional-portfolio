import { updateAllowance } from "../lib/integration-register.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { EMPTY_REGISTER, INTEGRATIONS, allowanceStatus, quotaRetry, validateRegister } from "../lib/integration-register.ts";
import { integrationRegisterRequest } from "../lib/integration-register-server.ts";
import { ownerDashboardRequest } from "../lib/owner-dashboard-server.ts";
import { quotaRead } from "../lib/quota-read.ts";
import { Budget } from "../lib/owner-dashboard-sources.ts";

const now = new Date("2026-12-14T15:00:00.000Z");
const row = {
  id: "example-1", integration: "notion", app: "Example app", method: "REST",
  environment: "staging", alias: "Example team", shared: "Example pool", kind: "rate",
  unit: "requests", window: "hour", timezone: "UTC", plan: "verified",
  limit: 100, used: 90, verifiedAt: "2026-12-14T14:00:00.000Z",
  measuredAt: "2026-12-14T14:45:00.000Z", resetAt: "", state: "active", evidence: "manual report",
};
const register = { thresholds: [70, 90, 100], allowances: [row] };

test("inventory includes candidates and optional providers without inventing account usage", () => {
  assert.equal(INTEGRATIONS.length, 19);
  assert.deepEqual(EMPTY_REGISTER.allowances, []);
  assert.ok(INTEGRATIONS.find(p => p.id === "forms").candidate);
  assert.ok(INTEGRATIONS.find(p => p.id === "api-bible").optional);
});

test("register rejects unsafe fields, conflicting shared pools and unsupported measurements", () => {
  assert.ok(validateRegister(register));
  assert.ok(validateRegister({ ...register, allowances: [row, { ...row, id: "example-2", integration: "gmail" }] }));
  for (const change of [{ alias: "person@example.com" }, { secret: "token" }, { limit: 0 }, { plan: "unknown" },
    { measuredAt: "" }, { window: "unknown" }, { used: -1 }, { integration: "missing" }]) {
    assert.equal(validateRegister({ ...register, allowances: [{ ...row, ...change }] }), false);
  }
  assert.equal(validateRegister({ ...register, thresholds: [90, 70, 100] }), false);
  assert.equal(validateRegister({ ...register, allowances: [row, { ...row, id: "example-2", used: 91 }] }), false);
});

test("warnings require current comparable measurements and respect reset and disabled states", () => {
  assert.deepEqual(allowanceStatus(row, register.thresholds, now), { state: "measured", percent: 90, remaining: 10, warning: 90 });
  assert.equal(allowanceStatus({ ...row, used: 110 }, register.thresholds, now).remaining, 0);
  assert.equal(allowanceStatus({ ...row, used: 110 }, register.thresholds, now).warning, 100);
  assert.equal(allowanceStatus({ ...row, used: null }, register.thresholds, now).state, "unknown");
  assert.equal(allowanceStatus({ ...row, resetAt: "2026-12-14T14:50:00.000Z" }, register.thresholds, now).state, "stale");
  assert.equal(allowanceStatus(row, register.thresholds, new Date("2026-12-15T15:00:00Z")).warning, null);
  assert.equal(allowanceStatus({ ...row, state: "optional" }, register.thresholds, now).state, "optional");
});

/** An R2 stand-in that enforces the same conditional-write contract. */
function memoryBucket() {
  let data = null;
  let version = 0;
  const etag = () => `"${version.toString(16)}"`;
  return {
    async get() { return data === null ? null : { httpEtag: etag(), json: async () => JSON.parse(data) }; },
    async put(_key, body, options) {
      const h = options.onlyIf;
      if ((h.get("If-None-Match") === "*" && data !== null) || (h.has("If-Match") && h.get("If-Match") !== etag())) return null;
      data = body; version++; return { httpEtag: etag() };
    },
  };
}
const url = "https://example.test/api/owner-dashboard/integrations";
const put = (body, origin = "https://example.test") => new Request(url, { method: "PUT", headers: { Origin: origin }, body: JSON.stringify(body) });

test("register storage validates, rejects cross-origin saves and protects concurrent edits", async () => {
  const bucket = memoryBucket();
  assert.equal((await integrationRegisterRequest(put({ register, revision: null }, "https://other.test"), bucket)).status, 403);
  assert.equal((await integrationRegisterRequest(put({ register: {}, revision: null }), bucket)).status, 400);
  const saved = await integrationRegisterRequest(put({ register, revision: null }), bucket);
  const { revision } = await saved.json();
  assert.equal(saved.status, 200);
  assert.equal((await integrationRegisterRequest(put({ register, revision: null }), bucket)).status, 409);
  assert.equal((await integrationRegisterRequest(put({ register, revision }), bucket)).status, 200);
  const loaded = await integrationRegisterRequest(new Request(url), bucket);
  assert.equal(loaded.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual((await loaded.json()).register, register);
});

test("dashboard gate refuses anonymous register requests before storage access", async () => {
  const result = await ownerDashboardRequest(new Request(url), { BUCKET: { get() { throw new Error("unexpected read"); } } });
  assert.equal(result.status, 401);
});

test("quota reads retry once within budget and suppress long-window exhaustion", async () => {
  const budget = new Budget(4);
  let calls = 0;
  const fetcher = async () => ++calls === 1 ? Response.json({ error: "rate limit" }, { status: 429, headers: { "Retry-After": "1" } }) : Response.json({ ok: true });
  const delays = [];
  assert.equal((await quotaRead(fetcher, budget, "https://example.test/v1/items", {}, async ms => { delays.push(ms); })).status, 200);
  assert.deepEqual(delays, [1000]);
  assert.equal(budget.used, 2);
  const exhausted = async () => { calls++; return Response.json({ error: "daily quota exhausted" }, { status: 429, headers: { "Retry-After": "1" } }); };
  await assert.rejects(quotaRead(exhausted, budget, "https://example.test/v1/items", {}, async () => {}), /quota exceeded/);
  await assert.rejects(quotaRead(exhausted, budget, "https://example.test/v1/other", {}), /quota exhausted/);
  assert.equal(calls, 3);
  assert.deepEqual(quotaRetry(429, "3600", false), { quota: true, delayMs: null });
  await assert.rejects(quotaRead(fetcher, budget, "https://example.test/v1/items", { method: "POST" }), /require a read/);
});

/** Timezones are provider reset metadata, separate from privacy-safe aliases. */
test("register accepts real reset timezones and rejects invalid zones", () => {
  for (const timezone of ["UTC", "America/New_York", "Asia/Kolkata", ""]) {
    assert.ok(validateRegister({ ...register, allowances: [{ ...row, timezone }] }));
  }
  assert.equal(validateRegister({ ...register, allowances: [{ ...row, timezone: "not-a-zone" }] }), false);
});

test("named subscription plans remain backward compatible and validate input", () => {
 assert.ok(validateRegister(register));
 for (const planName of ["Free", "Vedic Mercury", "Business Standard"]) assert.ok(validateRegister({...register, allowances:[{...row,planName}]}));
 assert.equal(validateRegister({...register,allowances:[{...row,planName:"person@example.com"}]}),false);
});

test("editing a shared pool updates all members and permits removal", () => {
  const second = { ...row, id: "example-2", integration: "gmail" };
  const initial = { ...register, allowances: [row, second] };
  const next = updateAllowance(initial, { ...row, used: 95 });
  assert.ok(validateRegister(next));
  assert.equal(next.allowances[1].used, 95);
  assert.equal(initial.allowances[1].used, row.used);
  assert.ok(validateRegister({ ...next, allowances: next.allowances.filter(a => a.id !== row.id) }));
  const moved = updateAllowance(initial, { ...row, shared: "Other", used: 95 });
  assert.equal(moved.allowances[1].used, row.used);
  assert.ok(validateRegister(moved));
});
