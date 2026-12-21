// Right-click a selected phone number -> "Send SMS to …" opens the send window with the number filled in.
// Only the selected text is read (Chrome passes it to the menu); the extension has no access to page contents.

import { normalisePhone } from "./phone.js";
import { getConfig, refreshBadge } from "./store.js";
import { getBalance } from "./api.js";

const MENU = "springedge-send";

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  chrome.contextMenus.create({ id: MENU, title: "Send SMS to \"%s\" with SpringEdge", contexts: ["selection"] });
  const { apiKey } = await getConfig();
  if (!apiKey && reason === "install") chrome.runtime.openOptionsPage();
});

chrome.runtime.onStartup.addListener(async () => {
  const cfg = await getConfig();
  if (cfg.apiKey) refreshBadge(cfg, getBalance);
});

chrome.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== MENU) return;
  const number = normalisePhone(info.selectionText);
  // An invalid selection still opens the window, with the text in the box, so the user can correct it.
  await chrome.storage.session.set({ pendingNumber: number ? number.slice(2) : String(info.selectionText ?? "").trim().slice(0, 30) });
  try {
    await chrome.action.openPopup();
  } catch {
    await chrome.windows.create({ url: chrome.runtime.getURL("popup.html?window=1"), type: "popup", width: 420, height: 640 });
  }
});
