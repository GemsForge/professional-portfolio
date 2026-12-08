/**
 * Minimal Google Drive client for the Worker (#240): replaces the contents of
 * one existing Drive file as a Google service account. No SDK; the token is a
 * signed JWT exchanged at Google's OAuth endpoint, using WebCrypto.
 *
 * The service account only reaches files shared with it, so the owner shares
 * BRAND.md with the account's email as Editor. Its JSON key is a Worker secret
 * (`GOOGLE_DRIVE_SERVICE_ACCOUNT`) and never in Git. Kept free of framework
 * imports so Node tests can run it with a stubbed `fetch`.
 */

/** The fields this client needs from a service account JSON key. */
export interface ServiceAccountKey {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

/** Drive file details used to detect edits made in Drive since the last update. */
export interface DriveFileInfo {
  id: string;
  name: string;
  modifiedTime: string;
}

/** A Drive call that failed, with a message the studio can show as is. */
export class DriveError extends Error {
  /** HTTP status the studio API answers with. */
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
const TOKEN_URI = "https://oauth2.googleapis.com/token";
const FILE_FIELDS = "id,name,modifiedTime";

/** Parses the secret; returns null when it is missing or not a service account key. */
export function parseServiceAccount(secret: string | undefined): ServiceAccountKey | null {
  if (!secret) return null;
  try {
    const key = JSON.parse(secret) as Partial<ServiceAccountKey>;
    if (typeof key.client_email !== "string" || typeof key.private_key !== "string") return null;
    if (!key.private_key.includes("PRIVATE KEY")) return null;
    return { client_email: key.client_email, private_key: key.private_key, token_uri: key.token_uri };
  } catch {
    return null;
  }
}

const base64url = (bytes: Uint8Array | string) => {
  const data = typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** Imports the PEM PKCS#8 private key for RS256 signing. */
async function signingKey(pem: string): Promise<CryptoKey> {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(body), (char) => char.charCodeAt(0));
  return crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
}

/** Exchanges a one-hour signed assertion for a Drive access token. */
export async function driveAccessToken(key: ServiceAccountKey, now = Date.now()): Promise<string> {
  const audience = key.token_uri || TOKEN_URI;
  const issuedAt = Math.floor(now / 1000);
  const unsigned = `${base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${base64url(JSON.stringify({
    iss: key.client_email, scope: DRIVE_SCOPE, aud: audience, iat: issuedAt, exp: issuedAt + 3600,
  }))}`;
  let signature: ArrayBuffer;
  try {
    signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await signingKey(key.private_key), new TextEncoder().encode(unsigned));
  } catch {
    throw new DriveError("The Google service account key could not be read. Set the secret again.", 503);
  }
  const response = await fetch(audience, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${base64url(new Uint8Array(signature))}` }),
  });
  const token = await response.json().catch(() => null) as { access_token?: string } | null;
  if (!response.ok || !token?.access_token) throw new DriveError("Google refused the service account sign-in. Check the key and that the Drive API is enabled.", 502);
  return token.access_token;
}

/** Turns a Drive error status into a message that says what to fix. */
function driveFailure(status: number): DriveError {
  if (status === 404) return new DriveError("BRAND.md was not found in Drive, or it is not shared with the service account.", 502);
  if (status === 403) return new DriveError("The service account can see BRAND.md but cannot edit it. Share it as Editor.", 502);
  return new DriveError(`Google Drive answered ${status}. Try again in a minute.`, 502);
}

/** Reads the file's name and last change time. */
export async function driveFileInfo(token: string, fileId: string): Promise<DriveFileInfo> {
  const response = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=${FILE_FIELDS}&supportsAllDrives=true`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw driveFailure(response.status);
  return response.json() as Promise<DriveFileInfo>;
}

/**
 * Replaces the file's contents (Drive keeps the old revision) and returns its
 * new details. The file keeps its id, name, sharing and folder.
 */
export async function replaceDriveFile(token: string, fileId: string, body: string, contentType: string): Promise<DriveFileInfo> {
  const response = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=media&fields=${FILE_FIELDS}&supportsAllDrives=true`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": contentType },
    body,
  });
  if (!response.ok) throw driveFailure(response.status);
  return response.json() as Promise<DriveFileInfo>;
}
