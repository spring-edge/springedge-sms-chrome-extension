// Settings and history in chrome.storage.local (this computer only; never synced).

const get = (k) => chrome.storage.local.get(k);
const set = (o) => chrome.storage.local.set(o);

export async function getConfig() {
  const { apiKey = "" } = await get("apiKey");
  return { apiKey };
}
export const saveApiKey = (apiKey) => set({ apiKey: String(apiKey).trim() });

/** Cached headers and templates, so the popup opens fast. */
export async function getCache() {
  const { cache = {} } = await get("cache");
  return cache;
}
export const saveCache = (cache) => set({ cache });

export const HISTORY_MAX = 200;
export async function getHistory() {
  const { history = [] } = await get("history");
  return history;
}
export async function addHistory(items) {
  const history = await getHistory();
  await set({ history: [...items, ...history].slice(0, HISTORY_MAX) });
}
export async function updateHistory(fn) {
  await set({ history: fn(await getHistory()) });
}

/** Last picked header and template, to open the popup where the user left it. */
export async function getLast() {
  const { last = {} } = await get("last");
  return last;
}
export const saveLast = (last) => set({ last });

/** Short badge text for a credit balance: 101 -> "101", 12500 -> "12k". */
export function badgeText(credits) {
  const n = Number(credits);
  if (!Number.isFinite(n)) return "";
  if (n < 1000) return String(Math.floor(n));
  if (n < 1e6) return `${Math.floor(n / 1000)}k`;
  return `${Math.floor(n / 1e6)}M`;
}

export async function refreshBadge(cfg, getBalance) {
  try {
    const { credits } = await getBalance(cfg);
    await chrome.action.setBadgeBackgroundColor({ color: Number(credits) < 50 ? "#c62828" : "#2e7d32" });
    await chrome.action.setBadgeText({ text: badgeText(credits) });
    await chrome.action.setTitle({ title: `SpringEdge: ${credits} credits` });
    return credits;
  } catch {
    await chrome.action.setBadgeText({ text: "" });
    return null;
  }
}
