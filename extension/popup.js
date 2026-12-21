import { sendSms, getBalance, getStatus, needsUnicode, friendlyError, MIN_SEND_GAP_MS } from "./api.js";
import { normalisePhone, splitNumberEntries } from "./phone.js";
import { templateParts, varCount, fillTemplate, valueProblems, isPromotional, promoWindowOpen, smsParts, FINAL, explainStatus } from "./dlt.js";
import { getConfig, addHistory, getHistory, updateHistory, getLast, saveLast, refreshBadge } from "./store.js";
import { loadHeaders, loadTemplates, fillHeaderSelect, fillTemplateSelect, el } from "./picker.js";

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_NUMBERS = 10;

if (new URLSearchParams(location.search).has("window")) document.body.classList.add("window");

let cfg, headers = [], templates = [], sending = false;
// The outcome of the last send or load (error or warning). It stays on screen until the user changes the form,
// so update() must not wipe it: form problems take priority, otherwise this is shown.
let result = null; // { text, kind }

const openSettings = () => chrome.runtime.openOptionsPage();
$("settings").onclick = openSettings;
$("open-settings").onclick = openSettings;

// Tabs
function showTab(name) {
  for (const t of ["send", "history"]) {
    $(`tab-${t}`).setAttribute("aria-selected", String(t === name));
    $(t).hidden = t !== name;
  }
  if (name === "history") renderHistory();
}
$("tab-send").onclick = () => showTab("send");
$("tab-history").onclick = () => showTab("history");
// Bulk sending needs a full page (CSV, column matching, results table): open it in a tab, reusing an open one.
$("tab-bulk").onclick = async () => {
  const url = chrome.runtime.getURL("app.html");
  const [tab] = await chrome.tabs.query({ url });
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else await chrome.tabs.create({ url });
  window.close();
};

// WhatsApp has its own page (templates, numbers or a CSV, status), opened in a tab like Bulk send.
$("tab-wa").onclick = async () => {
  const url = chrome.runtime.getURL("wa.html");
  const [tab] = await chrome.tabs.query({ url });
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
  } else await chrome.tabs.create({ url });
  window.close();
};

function notice(text, kind = "warn") {
  const n = $("notice");
  n.hidden = !text;
  n.textContent = text ?? "";
  n.className = `notice${kind === "error" ? " error" : ""}`;
}

const header = () => headers.find((h) => h.header_name === $("header").value);
const template = () => ($("template").value === "" ? null : templates[Number($("template").value)] ?? null);
const values = () => [...document.querySelectorAll("#vars input")].map((i) => i.value);

/** Numbers typed in the box: { good: [91…], bad: [raw] }. */
function numbers() {
  const raw = splitNumberEntries($("to").value);
  const good = [], bad = [];
  for (const r of raw) {
    const n = normalisePhone(r);
    if (n) { if (!good.includes(n)) good.push(n); } else bad.push(r);
  }
  return { good, bad };
}

function renderVars() {
  const t = template();
  const box = $("vars");
  box.replaceChildren();
  if (!t) return;
  const parts = templateParts(t);
  for (let i = 0; i < parts.length - 1; i++) {
    const before = parts[i].trim().split(/\s+/).slice(-3).join(" ");
    const after = parts[i + 1].trim().split(/\s+/).slice(0, 3).join(" ");
    const id = `var-${i}`;
    box.append(el("div", { className: "var-row" },
      el("label", { htmlFor: id, textContent: `Blank ${i + 1}: “${before ? `…${before} ` : ""}___${after ? ` ${after}…` : ""}”` }),
      el("input", { id, type: "text", maxLength: 30, autocomplete: "off", oninput: edited })));
  }
}

function update() {
  const h = header(), t = template();
  const promo = isPromotional(h);
  $("consent-wrap").hidden = !promo;
  let problem = !h || !t ? "" : null;
  if (t) {
    const msg = fillTemplate(t, values());
    const uni = needsUnicode(msg);
    $("preview-wrap").hidden = false;
    $("preview").textContent = msg;
    const parts = smsParts(msg, uni);
    const { good } = numbers();
    $("meta").textContent = `${[...msg].length} characters, ${parts} SMS part${parts > 1 ? "s" : ""}${uni ? " (Unicode)" : ""}` +
      (good.length ? `, uses about ${parts * good.length} credit${parts * good.length > 1 ? "s" : ""}` : "");
    const vp = valueProblems(t, values());
    if (vp.length) problem = `Fill in the blanks: ${vp[0]}.`;
  } else $("preview-wrap").hidden = true;
  const { good, bad } = numbers();
  if (problem == null) {
    if (bad.length) problem = `Not a valid Indian mobile number: ${bad[0]}`;
    else if (!good.length) problem = "";
    else if (good.length > MAX_NUMBERS) problem = `Up to ${MAX_NUMBERS} numbers here. Use the Bulk send tab for more.`;
    else if (promo && !promoWindowOpen()) problem = "Promotional headers can only send between 9 AM and 9 PM India time.";
    else if (promo && !$("consent").checked) problem = "";
  }
  if (problem) notice(problem, "warn");
  else notice(result?.text ?? null, result?.kind ?? "warn");
  $("sendbtn").disabled = sending || problem != null;
  for (const e of [$("to"), $("header"), $("reload"), ...document.querySelectorAll("#vars input")]) e.disabled = sending;
  $("template").disabled = sending || !h;
  $("sendbtn").textContent = good.length > 1 ? `Send to ${good.length} numbers` : "Send SMS";
  fitTo();
}

/** The user changed the form: the last send result no longer applies. */
function edited() {
  result = null;
  update();
}

async function chooseHeader(force = false, keepTemplate = null) {
  const h = header();
  templates = [];
  fillTemplateSelect($("template"), [], null, header() ? "Loading templates…" : "Choose a sender header first");
  renderVars();
  if (!h) return update();
  $("template").disabled = true;
  try {
    templates = await loadTemplates(cfg, h.header_name, force);
    fillTemplateSelect($("template"), templates, keepTemplate);
  } catch (e) {
    result = { text: `Could not load templates. ${friendlyError(e.message)}`, kind: "error" };
  } finally {
    $("template").disabled = false;
  }
  renderVars();
  update();
}

async function loadAll(force = false) {
  $("header").disabled = true;
  try {
    headers = await loadHeaders(cfg, force);
    const last = await getLast();
    fillHeaderSelect($("header"), headers, last.header ?? (headers.length === 1 ? headers[0].header_name : null));
    await chooseHeader(force, last.header === $("header").value ? last.template : null);
  } catch (e) {
    result = { text: friendlyError(e.message), kind: "error" };
    update();
  } finally {
    $("header").disabled = false;
  }
}

$("header").onchange = () => { result = null; saveLast({ header: $("header").value, template: null }); chooseHeader(); };
$("template").onchange = () => { saveLast({ header: $("header").value, template: Number($("template").value) }); renderVars(); edited(); };
/** Grow the number box with its content (one line by default, up to the CSS max-height). */
function fitTo() {
  const t = $("to");
  t.style.height = "auto";
  t.style.height = `${t.scrollHeight + 2}px`;
}
$("to").oninput = () => { fitTo(); edited(); };
$("consent").onchange = edited;
$("reload").onclick = () => { result = null; loadAll(true); };

$("sendbtn").onclick = async () => {
  const h = header(), t = template();
  const { good } = numbers();
  const message = fillTemplate(t, values());
  sending = true;
  result = null;
  $("sending").replaceChildren();
  update();
  const done = []; // in send order
  let stop = null;
  try {
    for (let i = 0; i < good.length && !stop; i++) {
      $("sending").textContent = good.length > 1 ? `Sending ${i + 1} of ${good.length}…` : "Sending…";
      const r = await sendSms({ ...cfg, sender: h.header_name }, { to: good[i], message });
      const item = { id: crypto.randomUUID(), at: Date.now(), to: good[i], sender: h.header_name, text: message };
      if (r.ok) done.push({ ...item, messageId: r.messageIds[0] ?? null, groupId: r.groupId, status: "AWAITED-DLR" });
      else {
        done.push({ ...item, status: r.ambiguous ? "UNCONFIRMED" : "NOT SENT", error: r.detail });
        if (r.fatal || r.ambiguous || r.rateLimited) stop = r;
        else if (good.length === 1) stop = r;
      }
      if (i < good.length - 1) await sleep(MIN_SEND_GAP_MS);
    }
  } finally {
    // Whatever happens (even a storage error), record what was sent and leave only numbers that surely got
    // nothing in the box: refused ones and ones not tried. Sent and unconfirmed numbers leave it, so pressing
    // Send again cannot double-send them.
    try { await addHistory([...done].reverse()); } catch { /* history is a convenience; never block on it */ }
    sending = false;
    const sent = done.filter((d) => d.status === "AWAITED-DLR").length;
    const refused = done.filter((d) => d.status === "NOT SENT");
    const tried = new Set(done.map((d) => d.to));
    $("to").value = [...refused.map((d) => d.to), ...good.filter((n) => !tried.has(n))].join(", ");
    $("sending").replaceChildren();
    if (stop) {
      const left = good.length - done.length;
      const notTried = left > 0 ? ` ${left} number${left > 1 ? "s were" : " was"} not tried.` : "";
      result = stop.ambiguous
        ? { text: `${sent ? `${sent} sent. ` : ""}${friendlyError(stop.detail, { ambiguous: true })}${notTried}`, kind: "error" }
        : { text: `${sent ? `${sent} sent. ` : ""}Not sent: ${friendlyError(stop.detail)}${notTried}`, kind: "error" };
    } else {
      result = refused.length ? { text: `${refused.length} not sent: ${friendlyError(refused[0].error)} See Sent messages.`, kind: "error" } : null;
    }
    if (sent) $("sending").append(el("span", { className: "good", textContent: `Sent to ${sent} number${sent > 1 ? "s" : ""}. ` }),
      el("button", { className: "link", textContent: "See status", onclick: () => showTab("history") }));
    update();
    showCredits();
  }
};

// History
async function renderHistory() {
  const list = await getHistory();
  const ul = $("histlist");
  ul.replaceChildren();
  $("refresh").hidden = $("clearhist").hidden = !list.length;
  if (!list.length) { $("histmsg").textContent = "Nothing sent from this browser yet."; return; }
  for (const h of list.slice(0, 50)) {
    const st = h.status ?? "";
    const cls = st === "DELIVRD" ? "good" : FINAL.has(st) || st === "NOT SENT" ? "bad" : "warn";
    const label = st === "NOT SENT" ? `Not sent: ${friendlyError(h.error)}` : st === "UNCONFIRMED" ? "Unconfirmed: check the SpringEdge panel" : explainStatus(st);
    ul.append(el("li", {},
      el("div", { className: "line1" },
        el("strong", { textContent: `+${h.to}` }),
        el("span", { className: `pill ${cls}`, textContent: label, title: st })),
      el("div", { className: "muted", textContent: `${new Date(h.at).toLocaleString("en-IN")} · ${h.sender}${h.messageId ? ` · id ${h.messageId}` : ""}` }),
      el("div", { className: "text", textContent: h.text, title: h.text })));
  }
}

$("refresh").onclick = async () => {
  const list = await getHistory();
  const todo = list.filter((h) => h.messageId && !FINAL.has(h.status)).slice(0, 30);
  if (!todo.length) { $("histmsg").textContent = "All statuses are final."; return; }
  $("refresh").disabled = true;
  const found = new Map();
  try {
    for (const [i, h] of todo.entries()) {
      $("histmsg").textContent = `Checking ${i + 1} of ${todo.length}…`;
      const { rows } = await getStatus(cfg, h.messageId);
      const row = rows.find((r) => String(r.id ?? r.messageid ?? "") === h.messageId) ?? rows[0];
      if (row?.status) found.set(h.id, { status: String(row.status), updated: row.UpdatedTime ?? null });
    }
    $("histmsg").textContent = `Updated ${found.size} message${found.size === 1 ? "" : "s"}.`;
  } catch (e) {
    $("histmsg").textContent = `Stopped: ${e.message}`;
  } finally {
    await updateHistory((all) => all.map((h) => (found.has(h.id) ? { ...h, ...found.get(h.id) } : h)));
    $("refresh").disabled = false;
    renderHistory();
  }
};

$("clearhist").onclick = async () => { await updateHistory(() => []); renderHistory(); };

async function showCredits() {
  const c = await refreshBadge(cfg, getBalance);
  $("credits").textContent = c == null ? "—" : `${c} credits`;
  $("credits").className = `pill ${c == null ? "" : Number(c) < 50 ? "bad" : "good"}`;
}

// Start
cfg = await getConfig();
if (!cfg.apiKey) {
  $("nokey").hidden = false;
  $("send").hidden = true;
  document.querySelector(".tabs").hidden = true;
  $("credits").hidden = true;
} else {
  const { pendingNumber } = await chrome.storage.session.get("pendingNumber");
  if (pendingNumber) { $("to").value = pendingNumber; await chrome.storage.session.remove("pendingNumber"); }
  showCredits();
  await loadAll();
}
