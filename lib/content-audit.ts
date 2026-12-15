/** Audit fields for owner-managed content. Older records may lack the owner identifier. */
export interface ContentAudit { updatedBy?: string; updatedAt?: string; unpublished?: boolean }

/** Reads the verified owner identifier after the caller has passed the owner gate. */
export function contentOwner(request: Request): string {
  return (request.headers.get("oai-authenticated-user-id") ?? "").slice(0, 200);
}
