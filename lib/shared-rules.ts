/** Shared rules inventory contracts and display rules (#323). */
export type BranchVersion = { state: "installed" | "not installed" | "no branch" | "unavailable"; version: string | null };
export interface RulesRepo {
  name: string; production: string; staging: BranchVersion; live: BranchVersion;
  installPr: string | null; checkedAt: string | null;
}
export interface OwnerList { page: number; complete: boolean; refreshedAt: string | null; error: string | null; names: string[] }
export interface RulesInventory {
  reference: string | null; referenceAt: string | null; referenceError: string | null;
  owners: Record<string, OwnerList>; repos: RulesRepo[];
}

/** Reads only the managed marker, ignoring versions mentioned elsewhere in AGENTS.md. */
export function rulesVersion(text: string): string | null {
  return /gemsforge:agents-block:start\s+v(\d+\.\d+\.\d+)\b/i.exec(text)?.[1] ??
    /GemsForge engine\s+v(\d+\.\d+\.\d+)\b/i.exec(text)?.[1] ?? null;
}

/** Compares numeric versions, including multi-digit minor versions. */
export function rulesState(value: BranchVersion, reference: string | null): "current" | "behind" | "ahead" | "unknown" | BranchVersion["state"] {
  if (value.state !== "installed" || !value.version) return value.state;
  if (!reference) return "unknown";
  const a = value.version.split(".").map(Number), b = reference.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? "behind" : "ahead";
  return "current";
}


/** Checks saved inventory before it is reused or rendered after a partial refresh. */
export function isRulesInventory(value: unknown): value is RulesInventory {
  if (!value || typeof value !== "object") return false;
  const r = value as RulesInventory;
  const branch = (v: BranchVersion) => v && ["installed", "not installed", "no branch", "unavailable"].includes(v.state) &&
    (v.version === null || typeof v.version === "string" && /^\d+\.\d+\.\d+$/.test(v.version));
  return (r.reference === null || typeof r.reference === "string" && /^\d+\.\d+\.\d+$/.test(r.reference)) &&
    (r.referenceAt === null || typeof r.referenceAt === "string") &&
    (r.referenceError === null || typeof r.referenceError === "string") &&
    Boolean(r.owners && typeof r.owners === "object" && Object.values(r.owners).every(o => o && Array.isArray(o.names) && typeof o.complete === "boolean")) &&
    Array.isArray(r.repos) && r.repos.every(row => row && typeof row.name === "string" && typeof row.production === "string" &&
      branch(row.staging) && branch(row.live) && (row.checkedAt === null || typeof row.checkedAt === "string") &&
      (row.installPr === null || typeof row.installPr === "string" && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(row.installPr)));
}
