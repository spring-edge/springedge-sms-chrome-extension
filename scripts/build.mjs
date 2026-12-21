// Build the extension: dist/<name>/ (load unpacked) and dist/<name>-<version>.zip (Chrome Web Store upload).
// The shared files are copied next to the extension's own. PRIVACY_URL in HTML is replaced.
// Usage: node scripts/build.mjs [--privacy https://...]
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const privacy = arg("--privacy") ?? process.env.PRIVACY_URL ?? "https://docs.google.com/document/d/15egRElFwrSrq270mcpxbCWZZzMR9eVwAVDg5eHcBCrY/view"; // the extension's own policy (Google Doc)
const NAMES = { extension: "springedge-sms" };

rmSync(join(root, "dist"), { recursive: true, force: true });
for (const [dir, name] of Object.entries(NAMES)) {
  const out = join(root, "dist", name);
  mkdirSync(out, { recursive: true });
  cpSync(join(root, "shared"), out, { recursive: true });
  cpSync(join(root, dir), out, { recursive: true });
  for (const f of readdirSync(out).filter((f) => f.endsWith(".html"))) {
    const p = join(out, f);
    writeFileSync(p, readFileSync(p, "utf8").replaceAll("PRIVACY_URL", privacy));
  }
  const { version } = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
  const zip = join(root, "dist", `${name}-${version}.zip`);
  if (existsSync(zip)) rmSync(zip);
  execFileSync("zip", ["-qrX", zip, "."], { cwd: out });
  console.log(`built dist/${name}/ and dist/${name}-${version}.zip`);
}
