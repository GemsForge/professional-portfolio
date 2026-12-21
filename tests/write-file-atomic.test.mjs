import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { isAtomicTempFile, writeFileAtomic } from "../scripts/write-file-atomic.mjs";

/**
 * #533: `prepare-pages.mjs` reruns during `test:portfolio` while other test
 * processes read its outputs. A plain `writeFile` empties the target first, so
 * those readers could parse a half-written `lib/static-pages.json`. These
 * checks pin the helper's contract: the target is replaced, never edited in place.
 */
const OLD = JSON.stringify({ version: "old", body: "x".repeat(256 * 1024) });
const NEW = JSON.stringify({ version: "new", body: "y".repeat(256 * 1024) });

/** Runs `check` in a fresh temp folder that holds `page.json` with the old contents. */
async function withTarget(check) {
  const dir = await mkdtemp(path.join(tmpdir(), "write-file-atomic-"));
  const file = path.join(dir, "page.json");
  await writeFile(file, OLD);
  try {
    await check(file, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * A reader that opened the file before the write still reads the complete old
 * contents, while a new reader sees the complete new ones. An in-place write
 * fails this check: the open reader sees the file emptied and rewritten.
 */
async function assertReplacedInOneStep(write) {
  await withTarget(async (file) => {
    const reader = await open(file, "r");
    try {
      await write(file, NEW);
      assert.equal(await reader.readFile("utf8"), OLD, "a reader that opened the file before the write saw it change");
    } finally {
      await reader.close();
    }
    assert.equal(await readFile(file, "utf8"), NEW);
  });
}

test("writeFileAtomic replaces the file instead of rewriting it in place", async () => {
  await assertReplacedInOneStep(writeFileAtomic);
});

test("the replacement check catches a plain writeFile, which rewrites the file in place", async () => {
  await assert.rejects(assertReplacedInOneStep((file, data) => writeFile(file, data)), /a reader that opened the file before the write saw it change/);
});

test("a failed write leaves the target untouched and no temp file behind", async () => {
  await withTarget(async (_file, dir) => {
    // rename cannot replace a folder that has files in it, so the write fails after the temp file exists.
    const target = path.join(dir, "busy");
    await mkdir(target);
    await writeFile(path.join(target, "keep.txt"), "kept");
    await assert.rejects(writeFileAtomic(target, NEW));
    assert.deepEqual(await readdir(target), ["keep.txt"]);
    assert.deepEqual((await readdir(dir)).sort(), ["busy", "page.json"], "no temp file was left in the folder");
  });
});

test("concurrent writers to one file leave one complete value and no temp files", async () => {
  await withTarget(async (file, dir) => {
    const values = Array.from({ length: 12 }, (_, index) => JSON.stringify({ writer: index, body: String(index).repeat(64 * 1024) }));
    let partial = 0;
    let done = false;
    // Poll while the writers run: every read must parse as one of the written values.
    const reader = (async () => {
      while (!done) {
        const text = await readFile(file, "utf8");
        if (text !== OLD && !values.includes(text)) partial += 1;
      }
    })();
    await Promise.all(values.map((value) => writeFileAtomic(file, value)));
    done = true;
    await reader;
    assert.equal(partial, 0, "a reader saw a partial file");
    assert.ok(values.includes(await readFile(file, "utf8")), "the target holds one writer's complete value");
    assert.deepEqual(await readdir(dir), ["page.json"], "no temp file was left in the folder");
  });
});

test("the page build writes every generated file through writeFileAtomic", async () => {
  const builder = await readFile("scripts/prepare-pages.mjs", "utf8");
  assert.doesNotMatch(builder, /\bwriteFile\(/, "prepare-pages.mjs still has a plain writeFile");
  for (const output of ["lib/static-pages.json", "lib/page-templates.json", "lib/walkthrough-steps.json", "static-source/assets/site-themes.css", "public/robots.txt"]) {
    assert.match(builder, new RegExp(`writeFileAtomic\\("${output.replace(/[.]/g, "\\.")}"`), `${output} is not written atomically`);
  }
});

test("a folder copy filtered with isAtomicTempFile survives a writer in the same folder", async () => {
  await withTarget(async (file, dir) => {
    for (let index = 0; index < 200; index += 1) await writeFile(path.join(dir, `asset-${index}.txt`), "x".repeat(2048));
    let done = false;
    // Keeps a temp file appearing and vanishing in the folder being copied, as a second build would.
    const writer = (async () => { while (!done) await writeFileAtomic(file, NEW); })();
    try {
      for (let round = 0; round < 20; round += 1) {
        const copy = path.join(dir, "..", `${path.basename(dir)}-copy-${round}`);
        try {
          await cp(dir, copy, { recursive: true, filter: (source) => !isAtomicTempFile(source) });
          assert.equal((await readdir(copy)).filter(isAtomicTempFile).length, 0, "a temp file was copied");
        } finally {
          await rm(copy, { recursive: true, force: true });
        }
      }
    } finally {
      done = true;
      await writer;
    }
  });
});

test("isAtomicTempFile matches only writeFileAtomic temp names", () => {
  assert.equal(isAtomicTempFile("static-source/assets/.site-themes.css.4242-0123456789ab.tmp"), true);
  for (const name of ["site-themes.css", ".site-themes.css", "notes.tmp", ".draft.tmp", ".site-themes.css.4242-xyz.tmp"]) {
    assert.equal(isAtomicTempFile(`static-source/assets/${name}`), false, name);
  }
});

test("the page build skips temp files when it copies the assets folder", async () => {
  const builder = await readFile("scripts/prepare-pages.mjs", "utf8");
  assert.match(builder, /cp\("static-source\/assets", "public\/assets", \{ recursive: true, filter: \(source\) => !isAtomicTempFile\(source\) \}\)/);
});
