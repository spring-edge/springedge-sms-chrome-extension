import { sendSms, getBalance, getStatus, friendlyError, MIN_SEND_GAP_MS } from "./api.js";
import { templateParts, varCount, isPromotional, promoWindowOpen, FINAL, explainStatus } from "./dlt.js";
import { parseCsv, toRecords, guessPhoneColumn, toCsv } from "./csv.js";
import { planBulk } from "./bulk.js";
import { getConfig, getLast, saveLast, refreshBadge, addHistory, updateHistory } from "./store.js";
import { loadHeaders, loadTemplates, fillHeaderSelect, fillTemplateSelect, el } from "./picker.js";

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_ROWS = 10000;
const SHOW_ROWS = 500;
const STATUS_GAP_MS = 550; // status calls: 120 a minute per key

let cfg, credits = null, headers = [], templates = [];
let columns = [], records = [], plan = null;
let results = new Map(); // row index -> { state, messageId, groupId, detail, status }
let running = false, paused = false, stopAsked = false, confirmArmed = false;
// Why the last run stopped, and the row it stopped on (that row was not sent and is tried again with the rest).
// Kept on screen until the list, template or columns change, so a credits refresh cannot wipe it.
let stopNotice = null, stopKind = "error", stoppedAt = null;
// A failed load of headers or templates: shown in step 1 (step 4 may be hidden) until the next load works.
function loadNotice(text) {
  $("loadnotice").hidden = !text;
  $("loadnotice").textContent = text ?? "";
}

$("settings").onclick = $("open-settings").onclick = () => chrome.runtime.openOptionsPage();

const header = () => headers.find((h) => h.header_name === $("header").value);
const template = () => ($("template").value === "" ? null : templates[Number($("template").value)] ?? null);

function notice(text, kind = "warn") {
  $("notice").hidden = !text;
  $("notice").textContent = text ?? "";
  $("notice").className = `notice${kind === "error" ? " error" : ""}`;
}

// Step 1: header and template
async function loadAll(force = false) {
  loadNotice(null);
  try {
    headers = await loadHeaders(cfg, force);
    const last = await getLast();
    fillHeaderSelect($("header"), headers, last.bulkHeader ?? (headers.length === 1 ? headers[0].header_name : null));
    await chooseHeader(force, last.bulkHeader === $("header").value ? last.bulkTemplate : null);
  } catch (e) {
    loadNotice(friendlyError(e.message));
  }
}
async function chooseHeader(force = false, keep = null) {
  loadNotice(null);
  templates = [];
  fillTemplateSelect($("template"), [], null, header() ? "Loading templates…" : "Choose a sender header first");
  const h = header();
  if (h) {
    try { templates = await loadTemplates(cfg, h.header_name, force); } catch (e) { loadNotice(`Could not load templates. ${friendlyError(e.message)}`); }
    fillTemplateSelect($("template"), templates, keep);
  }
  chooseTemplate();
}
function chooseTemplate() {
  const t = template();
  $("tpltext").hidden = !t;
  // Show the template with its blanks marked, instead of the raw {#var#} codes.
  $("tpltext").replaceChildren(...(t ? templateParts(t).flatMap((part, i, all) =>
    i < all.length - 1 ? [part, el("span", { className: "blank", textContent: `blank ${i + 1}` })] : [part]) : []));
  lastCache = { ...lastCache, bulkHeader: $("header").value, bulkTemplate: t ? Number($("template").value) : null };
  saveLast(lastCache);
  renderVarMap();
  replan();
}
let lastCache = {};
$("header").onchange = () => chooseHeader();
$("template").onchange = chooseTemplate;
$("reload").onclick = () => loadAll(true);

// Step 2: list
function loadText(text, name) {
  const rows = parseCsv(text);
  const r = toRecords(rows);
  if (r.records.length > MAX_ROWS) {
    $("listinfo").textContent = `This list has ${r.records.length} rows. Up to ${MAX_ROWS} at a time; split the file.`;
    columns = []; records = [];
  } else {
    columns = r.columns; records = r.records;
    $("listinfo").textContent = records.length ? `${records.length} rows, columns: ${columns.join(", ")}` : rows.length ? "Only a header row found; add rows below it." : "";
  }
  $("filename").textContent = name ?? "";
  results = new Map();
  stopNotice = null; stoppedAt = null;
  fillColumns();
  $("varmap").replaceChildren(); // new list: guess the columns again
  renderVarMap();
  replan();
}
$("file").onchange = async () => {
  const f = $("file").files[0];
  if (!f) return;
  if (f.size > 5 * 1024 * 1024) { $("listinfo").textContent = "That file is over 5 MB. Split it into smaller files."; return; }
  $("paste").value = "";
  loadText(await f.text(), f.name);
  $("file").value = "";
};
let pasteTimer;
$("paste").oninput = () => { clearTimeout(pasteTimer); pasteTimer = setTimeout(() => loadText($("paste").value, ""), 300); };
$("sample").onclick = () => download("springedge-sample.csv", toCsv([["Name", "Mobile", "Amount"], ["Asha", "9876543210", "1,250"], ["Ravi", "9811122233", "980"]]));

// Step 3: columns
function fillColumns() {
  const sel = $("phonecol");
  const keep = sel.value;
  sel.replaceChildren(...columns.map((c) => el("option", { value: c, textContent: c })));
  sel.value = columns.includes(keep) ? keep : guessPhoneColumn(columns, records);
}
$("phonecol").onchange = replan;

function renderVarMap() {
  const t = template();
  const box = $("varmap");
  const prev = [...box.querySelectorAll(".varrow")].map((r) => ({ col: r.querySelector("select").value, text: r.querySelector("input").value }));
  box.replaceChildren();
  if (!t) return;
  const parts = templateParts(t);
  for (let i = 0; i < parts.length - 1; i++) {
    const before = parts[i].trim().split(/\s+/).slice(-3).join(" ");
    const after = parts[i + 1].trim().split(/\s+/).slice(0, 3).join(" ");
    const sel = el("select", { id: `vcol-${i}` },
      el("option", { value: "__text", textContent: "Same text for everyone…" }),
      ...columns.map((c) => el("option", { value: c, textContent: `Column: ${c}` })));
    // Keep the earlier choice; otherwise guess the i-th column that is not the phone column.
    const keep = prev[i]?.col;
    sel.value = keep && (keep === "__text" || columns.includes(keep)) ? keep : columns.filter((c) => c !== $("phonecol").value)[i] ?? "__text";
    const input = el("input", { type: "text", maxLength: 30, placeholder: "Text for this blank", value: prev[i]?.text ?? "" });
    const sync = () => { input.hidden = sel.value !== "__text"; replan(); };
    sel.onchange = sync;
    input.oninput = replan;
    input.hidden = sel.value !== "__text";
    box.append(el("div", { className: "varrow" },
      el("div", {}, el("label", { htmlFor: sel.id, textContent: `Blank ${i + 1}: “${before ? `…${before} ` : ""}___${after ? ` ${after}…` : ""}”` }), sel),
      el("div", {}, input)));
  }
}

function mapping() {
  return {
    phone: $("phonecol").value,
    vars: [...document.querySelectorAll("#varmap .varrow")].map((r) => {
      const v = r.querySelector("select").value;
      return v === "__text" ? { text: r.querySelector("input").value } : { column: v };
    }),
  };
}

// Step 4: check
function replan() {
  confirmArmed = false;
  stopNotice = null; stoppedAt = null;
  const t = template();
  $("step3").hidden = !records.length;
  $("step4").hidden = !records.length || !t;
  if (!t || !records.length) { plan = null; return updateButtons(); }
  plan = planBulk(t, records, mapping());
  renderSummary();
  renderTable();
  updateButtons();
}

function renderSummary() {
  const sent = [...results.values()].filter((r) => r.state === "sent").length;
  const failed = [...results.values()].filter((r) => r.state === "failed" || r.state === "unconfirmed").length;
  const box = (n, label, cls = "") => el("div", {}, el("b", { className: cls, textContent: String(n) }), label);
  const left = todo();
  $("summary").replaceChildren(
    results.size ? box(left.length, "left to send", left.length ? "warn" : "") : box(plan.ok, "ready to send", "good"),
    box(plan.bad, "with problems (skipped)", plan.bad ? "bad" : ""),
    box(plan.duplicates, "repeats (skipped)", plan.duplicates ? "warn" : ""),
    box(plan.credits, `credits needed${credits != null ? ` (you have ${credits})` : ""}`, credits != null && plan.credits > credits ? "bad" : ""),
    ...(results.size ? [box(sent, "sent", "good"), box(failed, "not sent", failed ? "bad" : "")] : []));
}

function rowStatus(i, r) {
  const res = results.get(i);
  if (res) {
    if (res.state === "sent") {
      const st = res.status ?? "AWAITED-DLR";
      return el("span", { className: `pill ${st === "DELIVRD" ? "good" : FINAL.has(st) ? "bad" : "warn"}`, textContent: explainStatus(st) });
    }
    if (res.state === "unconfirmed") return el("span", { className: "pill bad", textContent: "Unconfirmed: check the SpringEdge panel" });
    return el("span", { className: "pill bad", textContent: `Not sent: ${friendlyError(res.detail)}`, title: res.detail ?? "" });
  }
  if (i === stoppedAt) return el("span", { className: "pill bad", textContent: "Not sent: the run stopped here (sent again with the remaining rows)" });
  if (r.problems.length) return el("span", { className: "pill bad", textContent: r.problems.join("; ") });
  if (r.duplicate) return el("span", { className: "pill warn", textContent: "Repeat of an earlier row" });
  return el("span", { className: "pill good", textContent: r.parts > 1 ? `OK (${r.parts} SMS parts)` : "OK" });
}

function renderTable() {
  const body = $("table").tBodies[0];
  // Problems first, so they are seen without scrolling.
  const order = plan.rows.map((r, i) => i).sort((a, b) => (results.size ? 0 : (plan.rows[b].problems.length > 0) - (plan.rows[a].problems.length > 0)) || a - b);
  body.replaceChildren(...order.slice(0, SHOW_ROWS).map((i) => {
    const r = plan.rows[i];
    return el("tr", {}, el("td", { textContent: String(r.n) }), el("td", { textContent: r.to ? `+${r.to}` : r.raw }),
      el("td", { className: "msg", textContent: r.message }), el("td", {}, rowStatus(i, r)));
  }));
  $("more").textContent = plan.rows.length > SHOW_ROWS ? `Showing ${SHOW_ROWS} of ${plan.rows.length} rows. Download the results for all of them.` : "";
}

const isPromo = () => isPromotional(header());
const todo = () => plan ? plan.rows.map((r, i) => i).filter((i) => !plan.rows[i].problems.length && !plan.rows[i].duplicate && !results.has(i)) : [];

function updateButtons() {
  const promo = isPromo();
  $("consent-wrap").hidden = !promo;
  const left = todo();
  let block = null;
  if (!plan || !left.length) block = "";
  else if (promo && !promoWindowOpen()) block = "Promotional headers can only send between 9 AM and 9 PM India time.";
  else if (promo && !$("consent").checked) block = "";
  else if (credits != null && plan.credits > credits && !results.size) block = `Not enough credits: this list needs about ${plan.credits}, the account has ${credits}.`;
  // Priority: a reason the button is blocked, then why the last run stopped.
  if (!running) {
    if (block) notice(block, "warn");
    else if (stopNotice) notice(stopNotice, stopKind);
    else notice(null);
  }
  const n = left.length;
  const c = left.reduce((s, i) => s + plan.rows[i].parts, 0);
  $("sendbtn").hidden = running || (results.size > 0 && n === 0);
  $("sendbtn").disabled = block != null;
  $("sendbtn").textContent = confirmArmed ? `Confirm: send ${n} SMS (about ${c} credit${c === 1 ? "" : "s"})` : results.size && n ? `Send the remaining ${n}` : `Send to ${n} number${n === 1 ? "" : "s"}`;
  $("pausebtn").hidden = $("stopbtn").hidden = !running;
  $("pausebtn").textContent = paused ? "Resume" : "Pause";
  $("download").hidden = $("statusbtn").hidden = !results.size || running;
  for (const id of ["header", "file", "paste", "phonecol", "reload"]) $(id).disabled = running;
  $("template").disabled = running || !header();
  for (const e of document.querySelectorAll("#varmap select, #varmap input")) e.disabled = running;
}
$("consent").onchange = () => { confirmArmed = false; updateButtons(); };

$("sendbtn").onclick = async () => {
  if (!confirmArmed) { confirmArmed = true; return updateButtons(); }
  confirmArmed = false;
  await run();
};
$("pausebtn").onclick = () => { paused = !paused; updateButtons(); };
$("stopbtn").onclick = () => { stopAsked = true; paused = false; };

async function run() {
  const h = header();
  const list = todo();
  running = true; paused = false; stopAsked = false;
  stopNotice = null; stoppedAt = null;
  const before = new Set(results.keys());
  $("progress-wrap").hidden = false;
  updateButtons();
  let stopWhy = null;
  for (let k = 0; k < list.length; k++) {
    while (paused && !stopAsked) await sleep(300);
    if (stopAsked) { stopWhy = "Stopped by you."; break; }
    if (isPromo() && !promoWindowOpen()) { stopWhy = "It is past 9 PM India time; promotional SMS must wait until 9 AM."; break; }
    const i = list[k], row = plan.rows[i];
    $("progress").max = list.length; $("progress").value = k;
    $("progresstext").textContent = `Sending ${k + 1} of ${list.length}`;
    let r;
    for (let tries = 0; ; tries++) {
      r = await sendSms({ ...cfg, sender: h.header_name }, { to: row.to, message: row.message });
      if (!r.rateLimited || tries >= 3) break;
      $("progresstext").textContent = `SpringEdge asked to slow down; waiting ${r.retryAfter} s…`;
      await sleep(r.retryAfter * 1000);
    }
    if (r.ok) results.set(i, { state: "sent", messageId: r.messageIds[0] ?? null, groupId: r.groupId, status: "AWAITED-DLR" });
    else if (r.ambiguous) { results.set(i, { state: "unconfirmed", detail: r.detail }); stopWhy = "No answer from SpringEdge for one message. It may have gone out, so sending stopped to avoid a double SMS. Check the panel, then send the rest."; }
    else if (r.rateLimited) { stopWhy = "SpringEdge is still refusing (too many requests). Try again in a few minutes; unsent rows are kept."; stoppedAt = i; }
    else if (r.fatal) { stopWhy = `SpringEdge stopped the send: ${friendlyError(r.detail)}`; stoppedAt = i; }
    else results.set(i, { state: "failed", detail: r.detail });
    if (k % 10 === 0 || stopWhy) { renderSummary(); renderTable(); }
    if (stopWhy) break;
    await sleep(MIN_SEND_GAP_MS);
  }
  running = false;
  $("progress").value = $("progress").max;
  const sent = [...results.values()].filter((r) => r.state === "sent").length;
  $("progresstext").textContent = `${sent} sent.`;
  stopNotice = stopWhy;
  stopKind = stopAsked ? "warn" : "error";
  renderSummary(); renderTable();
  updateButtons();
  // Rows sent (or tried) in this run also go to the popup's Sent messages, so they survive closing this tab.
  const tried = [...results.entries()].filter(([i]) => !before.has(i)).map(([i, res]) => ({
    id: crypto.randomUUID(), at: Date.now(), to: plan.rows[i].to, sender: h.header_name, text: plan.rows[i].message, bulk: true,
    ...(res.state === "sent" ? { messageId: res.messageId, groupId: res.groupId, status: "AWAITED-DLR" }
      : { status: res.state === "unconfirmed" ? "UNCONFIRMED" : "NOT SENT", error: res.detail }),
  }));
  if (tried.length) { try { await addHistory(tried.reverse()); } catch { /* history is a convenience */ } }
  showCredits();
}

window.addEventListener("beforeunload", (e) => { if (running) { e.preventDefault(); e.returnValue = ""; } });

// Results and status
$("statusbtn").onclick = async () => {
  const ids = [...results.entries()].filter(([, r]) => r.state === "sent" && r.messageId && !FINAL.has(r.status)).slice(0, 300);
  if (!ids.length) { $("progresstext").textContent = "All statuses are final."; return; }
  $("statusbtn").disabled = true;
  const checked = new Map(); // messageId -> status, only what this click read
  try {
    for (const [k, [i, r]] of ids.entries()) {
      $("progresstext").textContent = `Checking delivery ${k + 1} of ${ids.length}…`;
      const { rows } = await getStatus(cfg, r.messageId);
      const row = rows.find((x) => String(x.id ?? x.messageid ?? "") === r.messageId) ?? rows[0];
      if (row?.status) { results.set(i, { ...r, status: String(row.status) }); checked.set(r.messageId, String(row.status)); }
      if (k % 20 === 0) renderTable();
      await sleep(STATUS_GAP_MS);
    }
    $("progresstext").textContent = "Delivery status updated.";
  } catch (e) {
    $("progresstext").textContent = `Stopped: ${e.message}`;
  } finally {
    // Keep the popup's Sent messages in step with what was just checked here.
    try {
      await updateHistory((all) => all.map((x) => (x.messageId && checked.has(x.messageId) && !FINAL.has(x.status) ? { ...x, status: checked.get(x.messageId) } : x)));
    } catch { /* history is a convenience */ }
    $("statusbtn").disabled = false;
    renderSummary(); renderTable();
  }
};

$("download").onclick = () => {
  const out = [["Row", "Mobile", "Message", "Result", "Message ID", "Delivery status", "Detail"]];
  plan.rows.forEach((r, i) => {
    const res = results.get(i);
    const result = res ? res.state : r.problems.length ? "skipped" : r.duplicate ? "repeat, skipped" : "not sent yet";
    out.push([r.n, r.to ?? r.raw, r.message, result, res?.messageId ?? "", res?.status ? explainStatus(res.status) : "", res?.detail ?? r.problems.join("; ")]);
  });
  download(`springedge-results-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.csv`, toCsv(out));
};

function download(name, text) {
  const a = el("a", { href: URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function showCredits() {
  credits = await refreshBadge(cfg, getBalance);
  $("credits").textContent = credits == null ? "—" : `${credits} credits`;
  $("credits").className = `pill ${credits == null ? "" : Number(credits) < 50 ? "bad" : "good"}`;
  if (plan) { renderSummary(); updateButtons(); }
}

// Start
cfg = await getConfig();
if (!cfg.apiKey) {
  $("nokey").hidden = false;
  $("steps").hidden = true;
  $("credits").hidden = true;
} else {
  lastCache = await getLast();
  await showCredits();
  await loadAll();
}
