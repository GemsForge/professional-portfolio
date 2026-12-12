import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * `public/charts/` serves flowchart images for the owner's Google Docs at
 * unlisted links (#347). Anyone with the exact link can see a chart, so the
 * file names must not be guessable and the folder must never list itself.
 */
const dir = new URL("../public/charts/", import.meta.url);
const files = readdirSync(dir);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

test("every chart has an unguessable 24-character hex name", () => {
  assert.ok(files.length > 0, "expected at least one chart");
  for (const name of files) {
    assert.match(name, /^[0-9a-f]{24}\.png$/, `${name} is not a random hex id`);
  }
});

test("the charts folder has no index or listing file", () => {
  for (const name of files) {
    assert.doesNotMatch(name, /^index\./i);
  }
});

test("every chart file is a real PNG", () => {
  for (const name of files) {
    const head = readFileSync(new URL(name, dir)).subarray(0, 8);
    assert.deepEqual(head, PNG_SIGNATURE, `${name} is not a PNG`);
  }
});
