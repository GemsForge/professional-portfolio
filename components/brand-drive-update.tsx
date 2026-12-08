"use client";

import { useEffect, useState } from "react";
import { BRAND_KIT_API } from "@/lib/brand-kit-content";

/** What `GET /api/brand-kit/drive` returns. */
interface DriveStatus {
  configured: boolean;
  serviceAccount: string | null;
  fileId: string;
  url: string;
  lastUpdate: { modifiedTime: string; updatedAt: string; savedAt: string } | null;
}

/** Props for {@link BrandDriveUpdate}. */
export interface BrandDriveUpdateProps {
  /** `savedAt` of the kit in storage, or null before the first save. */
  savedAt: string | null;
  /** True while the editor has unsaved changes; the update writes only the saved kit. */
  dirty: boolean;
}

const JSON_HEADERS = { "Content-Type": "application/json", Accept: "application/json" };

/**
 * Brand kit aside block (#240) that replaces BRAND.md in Google Drive with the
 * saved kit. Shows the last update, explains setup when the Worker has no
 * service account, and asks before overwriting edits made in Drive. Status and
 * results are announced through a polite live region.
 */
export function BrandDriveUpdate({ savedAt, dirty }: BrandDriveUpdateProps) {
  const [status, setStatus] = useState<DriveStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);

  // Load the Drive status once after mount; the guard drops a late answer after unmount.
  useEffect(() => {
    let active = true;
    void fetch(`${BRAND_KIT_API}/drive`, { headers: { Accept: "application/json" }, cache: "no-store" })
      .then((response) => (response.ok ? response.json() as Promise<DriveStatus> : null))
      .then((next) => { if (active && next) setStatus(next); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  /**
   * Sends the update. On a Drive-side edit it asks, then retries with the Drive
   * `modifiedTime` the owner confirmed; a newer Drive edit asks again.
   */
  const update = async (overwriteModifiedTime?: string): Promise<void> => {
    const overwrite = overwriteModifiedTime !== undefined;
    setBusy(true);
    setMessage(overwrite ? "Replacing BRAND.md in Drive…" : "Updating BRAND.md in Drive…");
    setFailed(false);
    const response = await fetch(`${BRAND_KIT_API}/drive`, {
      method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ baseSavedAt: savedAt, ...(overwrite ? { overwriteModifiedTime } : {}) }),
    }).catch(() => null);
    const body = await response?.json().catch(() => ({})) as { error?: string; warning?: string; driveChanged?: boolean; driveModifiedTime?: string; lastUpdate?: DriveStatus["lastUpdate"] } | undefined;
    if (response?.ok && body?.lastUpdate) {
      setStatus((current) => current && { ...current, lastUpdate: body.lastUpdate! });
      setMessage(body.warning ?? "BRAND.md in Drive now matches the saved Brand kit.");
      setBusy(false);
      return;
    }
    if (response?.status === 409 && body?.driveChanged && body.driveModifiedTime && window.confirm(body.error ?? "Replace BRAND.md in Drive?")) {
      return update(body.driveModifiedTime);
    }
    setFailed(true);
    setMessage(body?.driveChanged ? "Not updated. BRAND.md in Drive was left as it is." : body?.error ?? "Drive could not be reached. Check your connection and try again.");
    setBusy(false);
  };

  const lastUpdate = status?.lastUpdate;
  const blocked = busy || dirty || !savedAt || !status?.configured;
  return (
    <>
      <h2 id="brand-drive-heading">Google Drive</h2>
      {status && !status.configured ? (
        <p className="home-hint">Drive updates are not set up. Share BRAND.md with a Google service account as Editor and add its key as the <code>GOOGLE_DRIVE_SERVICE_ACCOUNT</code> Worker secret (docs/brand-kit-drive.md). Until then, download BRAND.md and upload it to Drive.</p>
      ) : (
        <p className="home-hint">
          {!savedAt ? "Save the Brand kit first, then update BRAND.md."
            : dirty ? "Save your changes first. Drive gets the saved version."
            : lastUpdate ? <>Last updated {new Date(lastUpdate.updatedAt).toLocaleString()}{lastUpdate.savedAt === savedAt ? ", from this save." : ", from an earlier save."}</>
            : "Not updated from the studio yet."}
        </p>
      )}
      <button type="button" className="studio-button studio-button-secondary" disabled={blocked} aria-describedby="brand-drive-status" onClick={() => void update()}>
        {busy ? "Updating…" : "Update BRAND.md in Drive"}
      </button>
      {status ? <a className="brand-drive-link" href={status.url} target="_blank" rel="noopener noreferrer">Open BRAND.md in Drive<span className="visually-hidden"> (opens in a new tab)</span></a> : null}
      <p id="brand-drive-status" className={failed ? "home-error" : "home-hint"} role="status" aria-live="polite">{message}</p>
    </>
  );
}
