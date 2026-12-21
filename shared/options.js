import { getBalance, friendlyError } from "./api.js";
import { getConfig, saveApiKey, saveCache, refreshBadge } from "./store.js";

const $ = (id) => document.getElementById(id);
const say = (text, cls = "good") => { $("msg").textContent = text; $("msg").className = cls; };

/** Header status pill + the "ready" card. state: off | checking | on | bad */
function status(state, text) {
  $("status").className = `status ${state}`;
  $("statustext").textContent = text;
  $("ready").hidden = state !== "on";
}

async function check(key) {
  if (!key) return status("off", "Not connected");
  status("checking", "Checking…");
  try {
    const { credits } = await getBalance({ apiKey: key });
    status("on", `Connected · ${credits} credits`);
    return credits;
  } catch (e) {
    // Offline is not a bad key: say so neutrally.
    if (/network error/i.test(String(e.message))) status("checking", "Cannot reach SpringEdge");
    else status("bad", "Key not working");
    throw e;
  }
}

$("version").textContent = `Version ${chrome.runtime.getManifest().version}`;
const { apiKey } = await getConfig();
$("key").value = apiKey;
check(apiKey).catch((e) => say(friendlyError(e.message), "bad"));

$("show").onclick = () => {
  const k = $("key");
  k.type = k.type === "password" ? "text" : "password";
  $("show").textContent = k.type === "password" ? "Show" : "Hide";
};

$("key").onkeydown = (e) => { if (e.key === "Enter") $("save").click(); };

$("save").onclick = async () => {
  const key = $("key").value.trim();
  if (!key) return say("Paste your API key first.", "bad");
  $("save").disabled = true;
  say("Checking the key…", "muted");
  try {
    const credits = await check(key);
    await saveApiKey(key);
    await saveCache({});
    await refreshBadge({ apiKey: key }, getBalance);
    say(`Saved. Your account has ${credits} credits.`);
  } catch (e) {
    const m = String(e.message);
    say(/invalid api key/i.test(m) ? "That API key is not valid. Copy it again from web.springedge.com (API Keys)." : friendlyError(m).replace(" Check the key in Settings (gear icon).", ""), "bad");
  } finally {
    $("save").disabled = false;
  }
};

// Removing asks for a second click, so a stray click does not log the user out.
let armTimer = null;
$("clear").onclick = async () => {
  if (!armTimer) {
    $("clear").textContent = "Click again to remove the key";
    armTimer = setTimeout(() => { armTimer = null; $("clear").textContent = "Remove key"; }, 4000);
    return;
  }
  clearTimeout(armTimer); armTimer = null;
  $("clear").textContent = "Remove key";
  await saveApiKey("");
  await saveCache({});
  await chrome.storage.local.remove(["waConfig", "waTemplates"]); // WhatsApp IDs and copied templates go with the key
  await chrome.action.setBadgeText({ text: "" });
  $("key").value = "";
  status("off", "Not connected");
  say("Key removed from this browser.");
};

$("openbulk").onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("app.html") });
