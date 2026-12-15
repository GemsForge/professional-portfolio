/** Owner-only register storage (#408). The dashboard snapshot refresh never writes this key. */
import { EMPTY_REGISTER, validateRegister } from "./integration-register.ts";

const KEY = "owner/dashboard/integration-register.json";
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: {
  "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow",
} });

/** Handles register reads and writes after the dashboard's owner authorization gate. */
export async function integrationRegisterRequest(request: Request, bucket: R2Bucket | undefined): Promise<Response> {
  if (!bucket) return reply({ error: "Register storage is unavailable." }, 503);
  const url = new URL(request.url);
  if (request.method === "GET") {
    const object = await bucket.get(KEY);
    if (!object) return reply({ register: EMPTY_REGISTER, revision: null });
    const register = await object.json<unknown>().catch(() => null);
    return validateRegister(register) ? reply({ register, revision: object.httpEtag }) :
      reply({ error: "The saved integration register could not be read." }, 502);
  }
  if (request.method !== "PUT") return reply({ error: "Use GET or PUT." }, 405);
  if (request.headers.get("Origin") !== url.origin) return reply({ error: "Save from this website." }, 403);
  const body = await request.text();
  if (body.length > 100_000) return reply({ error: "The register is too large." }, 413);
  let input: { register?: unknown; revision?: unknown };
  try { input = JSON.parse(body); } catch { return reply({ error: "Invalid register." }, 400); }
  if (!input || !validateRegister(input.register) ||
    !(input.revision === null || (typeof input.revision === "string" && /^"[a-f0-9]+"$/i.test(input.revision)))) {
    return reply({ error: "Check the allowance fields and warning thresholds." }, 400);
  }
  // Conditional writes protect another tab's changes, including the first save.
  const condition = new Headers(input.revision === null ? { "If-None-Match": "*" } : { "If-Match": input.revision as string });
  const saved = await bucket.put(KEY, JSON.stringify(input.register), { onlyIf: condition, httpMetadata: { contentType: "application/json" } });
  return saved ? reply({ register: input.register, revision: saved.httpEtag }) :
    reply({ error: "The register changed in another tab. Reload before saving." }, 409);
}
