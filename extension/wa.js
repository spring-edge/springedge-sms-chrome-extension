import { makeClient, templateFields, planSend, sendPlan, rowsFromCsv, explain } from "./wa-core.js";
import { templateRequirements } from "./whatsapp/index.js";
import { getConfig } from "./store.js";
import { parseCsv, toRecords, guessPhoneColumn } from "./csv.js";
import { splitNumberEntries } from "./phone.js";

const $ = (id) => document.getElementById(id);
const store = { get: (k) => chrome.storage.local.get(k), set: (o) => chrome.storage.local.set(o) };
const HIST_MAX = 500;
let client = null, templates = [], records = [], columns = [], stopFlag = false;

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "dataset") Object.assign(e.dataset, v);
    else e[k] = v;
  }
  e.append(...kids);
  return e;
}
const conn = (text, cls) => { $("conn").textContent = text; $("conn").className = `pill ${cls ?? ""}`; };
const current = () => templates[Number($("tpl").value)] ?? null;
const mode = () => document.querySelector('input[name="mode"]:checked').value;

async function config() {
  const { apiKey } = await getConfig();
  const { waConfig = {} } = await store.get("waConfig");
  // baseUrl is never set by the page itself; only tests put it in storage to use a stand-in API.
  return { apiKey, phoneNumberId: waConfig.phoneNumberId ?? "", wabaId: waConfig.wabaId ?? "", baseUrl: waConfig.baseUrl };
}

async function connect(test = true) {
  const cfg = await config();
  $("pnid").value = cfg.phoneNumberId; $("waba").value = cfg.wabaId;
  if (!cfg.apiKey) { conn("No API key", "bad"); $("setupmsg").textContent = "Save your API key in Settings first."; return false; }
  if (!cfg.phoneNumberId || !cfg.wabaId) { conn("Not set up"); return false; }
  client = makeClient(cfg);
  if (!test) return true;
  try {
    const c = await client.testConnection();
    if (!c.ok) { conn("Number not found", "bad"); $("setupmsg").textContent = "The key works, but this Phone number ID is not in this WhatsApp account."; return false; }
    conn(`${c.displayPhoneNumber} · ${c.qualityRating}`, "good");
    $("setupmsg").textContent = `Connected: ${c.verifiedName} (${c.displayPhoneNumber}).`;
    return true;
  } catch (e) {
    conn("Not connected", "bad");
    $("setupmsg").textContent = explain(e.code, e.details ?? e.message);
    return false;
  }
}

async function loadTemplates(force) {
  const { waTemplates } = await store.get("waTemplates");
  if (!force && Array.isArray(waTemplates)) templates = waTemplates;
  else {
    try { templates = await client.listTemplates({ status: "APPROVED" }); await store.set({ waTemplates: templates }); }
    catch (e) { $("check").hidden = false; $("check").textContent = explain(e.code, e.details ?? e.message); templates = []; }
  }
  const sel = $("tpl");
  sel.replaceChildren(...templates.map((t, i) => el("option", { value: String(i), textContent: `${t.name} (${t.language}, ${String(t.category ?? "").toLowerCase()})` })));
  if (!templates.length) sel.append(el("option", { value: "", textContent: "No approved templates" }));
  renderTemplate();
}

function renderTemplate() {
  const t = current();
  $("tpltext").textContent = t ? (t.components ?? []).map((c) => [c.type, c.format, c.text].filter(Boolean).join(": ")).join("\n") : "";
  const box = $("fields"); box.replaceChildren();
  if (t) for (const f of templateFields(t)) box.append(el("label", { htmlFor: `f-${f.key}`, textContent: f.label }), el("input", { id: `f-${f.key}`, dataset: { key: f.key }, autocomplete: "off", oninput: validate }));
  renderMapping();
  validate();
}

function renderMapping() {
  const box = $("mapping"); box.replaceChildren();
  const t = current();
  if (!t || !columns.length) return;
  const opts = (chosen) => [el("option", { value: "", textContent: "-" }), ...columns.map((c) => el("option", { value: c, textContent: c, selected: c === chosen }))];
  box.append(el("label", { textContent: "Phone column" }), el("select", { id: "m-phone", onchange: validate }, ...opts(guessPhoneColumn(columns, records))));
  templateFields(t).forEach((f, i) => box.append(el("label", { textContent: f.label }), el("select", { id: `m-${f.key}`, dataset: { key: f.key }, onchange: validate }, ...opts(columns.filter((c) => c !== guessPhoneColumn(columns, records))[i]))));
}

function rows() {
  const t = current(); if (!t) return [];
  if (mode() === "csv") {
    const mapping = {};
    for (const s of document.querySelectorAll("#mapping select[data-key]")) mapping[s.dataset.key] = s.value;
    return rowsFromCsv(records, $("m-phone")?.value, mapping);
  }
  const values = {};
  for (const i of document.querySelectorAll("#fields input")) values[i.dataset.key] = i.value;
  return splitNumberEntries($("to").value).slice(0, 10).map((phone) => ({ phone, values }));
}

let plan = null;
function validate() {
  const t = current();
  plan = t ? planSend(t, rows()) : null;
  const box = $("check");
  if (!plan || (!plan.ready.length && !plan.problems.length)) { box.hidden = true; $("send").disabled = true; return; }
  const lines = [`${plan.ready.length} ready to send${plan.duplicates ? `, ${plan.duplicates} duplicate number(s) skipped` : ""}.`];
  for (const p of plan.problems.slice(0, 8)) lines.push(`Row ${p.row}${p.phone ? ` (${p.phone})` : ""}: ${p.error}`);
  if (plan.problems.length > 8) lines.push(`…and ${plan.problems.length - 8} more.`);
  box.hidden = false; box.textContent = lines.join("\n");
  box.className = `notice${plan.problems.length ? " error" : ""}`;
  $("send").disabled = plan.ready.length === 0 || plan.problems.length > 0;
}

$("send").onclick = async () => {
  const t = current(); if (!t || !plan?.ready.length) return;
  $("send").disabled = true; $("stop").hidden = false; stopFlag = false;
  const tbody = $("results").tBodies[0]; tbody.replaceChildren(); $("results").hidden = false;
  const batchId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const at = new Date().toISOString();
  const out = await sendPlan(client, t, plan, {
    batchId, shouldStop: () => stopFlag,
    onResult: (r, i) => {
      $("progress").textContent = `${i + 1} of ${plan.ready.length}`;
      tbody.append(el("tr", {}, el("td", { textContent: r.phone }), el("td", { textContent: r.ok ? "Accepted" : (r.kind === "unknown" ? "No clear answer (may have been sent)" : `Not sent: ${explain(r.code, r.error)}`) }), el("td", { textContent: r.ok ? r.status : "" })));
    },
  });
  const sent = out.filter((r) => r.ok).map((r) => ({ at, to: r.phone, template: t.name, id: r.messageId, status: r.status }));
  const { waHistory = [] } = await store.get("waHistory");
  await store.set({ waHistory: [...sent, ...waHistory].slice(0, HIST_MAX) });
  $("progress").textContent = `Done: ${sent.length} accepted, ${out.length - sent.length} not sent${out.stopped ? ` (stopped: ${out.stopped})` : ""}.`;
  $("stop").hidden = true; validate(); renderHistory();
};
$("stop").onclick = () => { stopFlag = true; };

async function renderHistory() {
  const { waHistory = [] } = await store.get("waHistory");
  $("hist").hidden = waHistory.length === 0;
  $("histbody").replaceChildren(...waHistory.slice(0, 100).map((h) => el("tr", {}, el("td", { textContent: new Date(h.at).toLocaleString() }), el("td", { textContent: h.to }), el("td", { textContent: h.template }), el("td", { textContent: h.status }))));
}
$("refresh").onclick = async () => {
  const { waHistory = [] } = await store.get("waHistory");
  let n = 0;
  for (const h of waHistory.filter((x) => !["read", "failed"].includes(x.status)).slice(0, 50)) {
    try { const s = await client.getStatus(h.id); if (s.status) { h.status = s.status; n++; } } catch (e) { $("histmsg").textContent = explain(e.code, e.details ?? e.message); if (e.kind === "retry") break; }
  }
  await store.set({ waHistory }); $("histmsg").textContent = `${n} checked.`; renderHistory();
};
$("clearhist").onclick = async () => { await store.set({ waHistory: [] }); renderHistory(); };

$("savewa").onclick = async () => {
  const { waConfig: old = {} } = await store.get("waConfig");
  await store.set({ waConfig: { ...old, phoneNumberId: $("pnid").value.trim(), wabaId: $("waba").value.trim() }, waTemplates: null });
  $("setupmsg").textContent = "Checking…";
  if (await connect(true)) { $("compose").hidden = false; await loadTemplates(true); }
};
$("reloadtpl").onclick = () => loadTemplates(true);
$("tpl").onchange = renderTemplate;
$("to").oninput = validate;
for (const r of document.querySelectorAll('input[name="mode"]')) r.onchange = () => { $("few").hidden = mode() !== "few"; $("csv").hidden = mode() !== "csv"; validate(); };
$("csvfile").onchange = async () => {
  const f = $("csvfile").files[0]; if (!f) return;
  const parsed = toRecords(parseCsv(await f.text()));
  records = parsed.records; columns = parsed.columns;
  renderMapping(); validate();
};

if (await connect(false)) { $("compose").hidden = false; await loadTemplates(false); conn("Ready", "good"); }
renderHistory();
