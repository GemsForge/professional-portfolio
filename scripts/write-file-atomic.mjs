import { randomBytes } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Replaces `file` in one step, so a reader sees either the old contents or the
 * new ones and never a truncated file (#533).
 *
 * A plain `writeFile` empties the target before writing. `prepare-pages.mjs`
 * reruns during `npm run test:portfolio` while other test processes read its
 * outputs, and those readers could parse an empty or half-written
 * `lib/static-pages.json`. This helper writes a temp file beside the target,
 * which keeps it on the same filesystem so `rename` stays atomic, and then
 * renames it over the target.
 *
 * Each call uses its own temp name (process id plus random bytes), so
 * concurrent writers never share one; the last rename wins with a complete file.
 *
 * @param {string} file Target path, absolute or relative to the working folder.
 * @param {string | Uint8Array} data Contents, written as UTF-8 when a string.
 * @returns {Promise<void>} Resolves once the target holds `data`.
 * @throws When the write or rename fails. The target is then unchanged, and
 *   the temp file is removed.
 */
export async function writeFileAtomic(file, data) {
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}-${randomBytes(6).toString("hex")}.tmp`);
  try {
    await writeFile(temp, data);
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/** Matches the temp names `writeFileAtomic` uses: `.<name>.<pid>-<12 hex>.tmp`. */
const TEMP_NAME = /^\..+\.\d+-[0-9a-f]{12}\.tmp$/;

/**
 * Tells whether `file` is one of `writeFileAtomic`'s temp files.
 *
 * A temp file exists only between the write and the rename. A recursive copy
 * of the same folder (for example `cp("static-source/assets", ...)` in
 * `prepare-pages.mjs`) must skip it. Otherwise, while another build is
 * writing, the copy fails with ENOENT when the file is renamed away, or leaves
 * a stray temp file in its destination.
 *
 * @param {string} file Any path; only its last segment is checked.
 * @returns {boolean} True for a `writeFileAtomic` temp file name.
 */
export function isAtomicTempFile(file) {
  return TEMP_NAME.test(path.basename(file));
}
