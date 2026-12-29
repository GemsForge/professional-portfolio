// Brings the GemsForge UI library (GemsForge/ui: `@gemsforge/tokens` and `@gemsforge/ui`) into this
// repository without a package registry (#429).
//
//   node scripts/sync-gemsforge-ui.mjs                 write the generated files from the installed package
//   node scripts/sync-gemsforge-ui.mjs --check         fail if a generated file is out of date
//   node scripts/sync-gemsforge-ui.mjs --from ../ui    pack both packages from a GemsForge/ui checkout
//
// `--from` takes a checkout of GemsForge/ui on its released branch (`master`) with `npm ci` done. It
// builds and packs the two packages into `vendor/gemsforge/`, removes their older tarballs, points
// `package.json` at the new ones and runs `npm install`, then rewrites the generated files. Commit the
// tarballs, `package.json`, `package-lock.json` and the two generated files together.
//
// Generated files (never edit by hand):
//   design/tokens.css                 a copy of the package's generated tokens file
//   design/gemsforge-components.css   the package's components.css without its `gf.base` layer. That layer
//                                     resets every element (box-sizing, body, headings, links), which moved
//                                     existing Studio screens; the component classes don't need it here.
//   design/gemsforge-studio-dark.css  the library's dark values under Studio's own dark switch (#434). The
//                                     library goes dark on `data-mode="dark"`; Studio sets `data-theme="dark"`.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, readdirSync, rmSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VENDOR = "vendor/gemsforge";
const TOKENS_OUT = "design/tokens.css";
const COMPONENTS_OUT = "design/gemsforge-components.css";
const STUDIO_DARK_OUT = "design/gemsforge-studio-dark.css";
const PACKAGES = ["@gemsforge/tokens", "@gemsforge/ui"];

/** The generated tokens file inside the installed `@gemsforge/tokens` package. */
export const installedTokensPath = (base = root) => path.join(base, "node_modules/@gemsforge/tokens/dist/tokens.css");

/** The component stylesheet inside the installed `@gemsforge/tokens` package. */
export const installedComponentsPath = (base = root) => path.join(base, "node_modules/@gemsforge/tokens/components/components.css");

/**
 * Removes the `@layer gf.base { ... }` block from the library's component stylesheet, leaving the layer
 * order statement and every other layer untouched.
 * @param {string} css - The package's `components.css`.
 * @returns {string} The stylesheet without the base layer, under a "generated" header.
 * @throws {Error} When the base layer block can't be found (the package's layout changed).
 */
export function withoutBaseLayer(css) {
  const start = css.search(/@layer\s+gf\.base\s*\{/);
  if (start < 0) throw new Error("components.css has no '@layer gf.base {' block; update withoutBaseLayer.");
  let depth = 0;
  let end = -1;
  for (let i = css.indexOf("{", start); i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) { end = i + 1; break; }
  }
  if (end < 0) throw new Error("components.css: the gf.base layer block is not closed.");
  const header = "/* Generated from @gemsforge/tokens components.css without its gf.base layer. Do not edit: run node scripts/sync-gemsforge-ui.mjs. */\n";
  return header + css.slice(0, start) + css.slice(end).replace(/^\n+/, "\n");
}

/**
 * Re-targets the library's GemsForge dark values at Studio's dark switch, `:root[data-theme="dark"]`.
 * System dark with no explicit choice is already covered by the tokens file's own media query.
 * @param {string} tokens - The package's generated `tokens.css`.
 * @returns {string} One rule holding the dark custom properties, under a "generated" header.
 * @throws {Error} When the GemsForge dark block can't be found (the package's layout changed).
 */
export function studioDarkBridge(tokens) {
  const block = tokens.match(/\[data-theme="gemsforge"\]\[data-mode="dark"\]\s*\{([^}]*)\}/);
  if (!block) throw new Error("tokens.css has no [data-theme=\"gemsforge\"][data-mode=\"dark\"] block; update studioDarkBridge.");
  const lines = block[1].split("\n").map((line) => line.trim()).filter((line) => line.startsWith("--"));
  const header = "/* Generated from @gemsforge/tokens: the GemsForge dark values for Studio's data-theme=\"dark\". Do not edit: run node scripts/sync-gemsforge-ui.mjs. */\n";
  return `${header}:root[data-theme="dark"] {\n${lines.map((line) => `  ${line}`).join("\n")}\n}\n`;
}

/** The generated files as `[output path, expected content]` pairs. */
function generated(base = root) {
  const tokens = readFileSync(installedTokensPath(base), "utf8");
  return [
    [TOKENS_OUT, tokens],
    [STUDIO_DARK_OUT, studioDarkBridge(tokens)],
    [COMPONENTS_OUT, withoutBaseLayer(readFileSync(installedComponentsPath(base), "utf8"))],
  ];
}

/**
 * Compares the generated files with what the installed package produces.
 * @param {string} [base] - Repository root.
 * @returns {boolean} True when every generated file is up to date.
 */
export function tokensInSync(base = root) {
  try {
    return generated(base).every(([file, content]) => readFileSync(path.join(base, file), "utf8") === content);
  } catch {
    return false;
  }
}

/** Writes the generated design files from the installed package. */
export function writeTokens(base = root) {
  mkdirSync(path.join(base, "design"), { recursive: true });
  for (const [file, content] of generated(base)) writeFileSync(path.join(base, file), content);
}

/**
 * Whether a file in `vendor/gemsforge/` is a tarball of one of the two packages this script packs. Others, such as
 * `@gemsforge/messenger` (#543), have their own update pull requests and stay.
 * @param {string} file - File name.
 * @returns {boolean}
 */
export const isOwnTarball = (file) => PACKAGES.some((name) => new RegExp(`^${name.replace("@", "").replace("/", "-")}-\\d.*\\.tgz$`).test(file));

/**
 * Builds and packs both packages from a GemsForge/ui checkout into `vendor/gemsforge/` and installs them.
 * @param {string} uiDir - Path to the checkout.
 */
function packFrom(uiDir) {
  const ui = path.resolve(uiDir);
  const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: "inherit" });
  for (const name of PACKAGES) run("npm", ["run", "build", "-w", name], ui);
  const dest = path.join(root, VENDOR);
  mkdirSync(dest, { recursive: true });
  for (const file of readdirSync(dest).filter(isOwnTarball)) rmSync(path.join(dest, file));
  run("npm", ["pack", ...PACKAGES.flatMap((name) => ["-w", name]), "--pack-destination", dest], ui);
  const tarballs = readdirSync(dest).filter(isOwnTarball).map((file) => `./${VENDOR}/${file}`);
  run("npm", ["install", "--save-exact", "--no-audit", "--no-fund", ...tarballs], root);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const from = args.includes("--from") ? args[args.indexOf("--from") + 1] : undefined;
  if (args.includes("--from") && !from) throw new Error("--from needs the path of a GemsForge/ui checkout.");
  if (args.includes("--check")) {
    if (!tokensInSync()) {
      console.error(`${TOKENS_OUT}, ${STUDIO_DARK_OUT} or ${COMPONENTS_OUT} is out of date. Run: node scripts/sync-gemsforge-ui.mjs`);
      process.exit(1);
    }
    console.log(`${TOKENS_OUT}, ${STUDIO_DARK_OUT} and ${COMPONENTS_OUT} match @gemsforge/tokens.`);
  } else {
    if (from) packFrom(from);
    writeTokens();
    console.log(`Wrote ${TOKENS_OUT}, ${STUDIO_DARK_OUT} and ${COMPONENTS_OUT} from @gemsforge/tokens.`);
  }
}
