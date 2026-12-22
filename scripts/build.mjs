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

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) rmSync(join(root, "dist"), { recursive: true, force: true });
for (const [dir, name] of isMain ? Object.entries(NAMES) : []) {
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

  // Firefox (addons.mozilla.org): same files, with a Firefox manifest. The Chrome build above is unchanged.
  const ffOut = join(root, "dist", `${name}-firefox`);
  cpSync(out, ffOut, { recursive: true });
  const ffManifest = firefoxManifest(JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")));
  writeFileSync(join(ffOut, "manifest.json"), JSON.stringify(ffManifest, null, 2) + "\n");
  const ffZip = join(root, "dist", `${name}-firefox-${version}.zip`);
  if (existsSync(ffZip)) rmSync(ffZip);
  execFileSync("zip", ["-qrX", ffZip, "."], { cwd: ffOut });
  console.log(`built dist/${name}-firefox/ and dist/${name}-firefox-${version}.zip`);
}

// Firefox has no extension service workers: the background runs as a module script (an event page), and
// signing needs a Gecko id and, for new extensions, the data the extension sends out (shown at install).
export function firefoxManifest(chrome) {
  const m = structuredClone(chrome);
  m.background = { scripts: [chrome.background.service_worker], type: chrome.background.type ?? "module" };
  delete m.minimum_chrome_version;
  m.browser_specific_settings = {
    gecko: {
      id: "springedge-sms@springedge.com",
      strict_min_version: "140.0",
      data_collection_permissions: {
        // Sent to SpringEdge (web.springedge.com) only, to send messages: the API key, recipients' phone numbers
        // and the message text or template values. Nothing is sent anywhere else.
        required: ["authenticationInfo", "personallyIdentifyingInfo", "personalCommunications"],
      },
    },
  };
  return m;
}
