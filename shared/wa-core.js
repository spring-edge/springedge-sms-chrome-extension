// WhatsApp logic for the extension, with no browser APIs, so it can be tested in Node.
// Uses the shared SpringEdge WhatsApp library (shared/whatsapp/, copied from ../whatsapp/ts).
import { WhatsAppClient, normalizePhone, templateRequirements, buildTemplateComponents, idempotencyKey, SpringEdgeWhatsAppError } from "./whatsapp/index.js";

export const MAX_ROWS = 1000;
export const SEND_GAP_MS = 250; // 240 a minute, under the 300 a minute limit

export function makeClient({ apiKey, phoneNumberId, wabaId, baseUrl }, transport) {
  return new WhatsAppClient({ apiKey, phoneNumberId, wabaId, ...(baseUrl ? { baseUrl } : {}), ...(transport ? { transport } : {}), maxRetries: 2, timeoutMs: 30000 });
}

/** The inputs a template needs, for building the form: [{key, label, kind}] in send order. */
export function templateFields(template) {
  const r = templateRequirements(template);
  const out = [];
  if (r.header && r.header.format === "TEXT") r.header.variables.forEach((v) => out.push({ key: `header:${v}`, label: `Header {{${v}}}`, kind: "text" }));
  if (r.header && ["IMAGE", "VIDEO", "DOCUMENT"].includes(r.header.format)) out.push({ key: "header:link", label: `${r.header.format[0] + r.header.format.slice(1).toLowerCase()} link (public https)`, kind: "link" });
  r.body.variables.forEach((v) => out.push({ key: `body:${v}`, label: `{{${v}}}`, kind: "text" }));
  r.buttons.filter((b) => b.needsValue && !(r.category === "AUTHENTICATION")).forEach((b) => out.push({ key: `button:${b.index}`, label: `Button ${b.index + 1} value`, kind: "text" }));
  return out;
}

/** Form values {key: value} -> template values for buildTemplateComponents. */
export function toTemplateValues(template, form) {
  const r = templateRequirements(template);
  const v = {};
  if (r.header && r.header.format === "TEXT" && r.header.variables.length) v.header = { text: form[`header:${r.header.variables[0]}`] };
  if (r.header && ["IMAGE", "VIDEO", "DOCUMENT"].includes(r.header.format)) v.header = { link: form["header:link"] };
  if (r.body.variables.length) {
    v.body = {};
    for (const name of r.body.variables) v.body[name] = form[`body:${name}`];
  }
  const buttons = {};
  for (const b of r.buttons) if (form[`button:${b.index}`] !== undefined) buttons[b.index] = form[`button:${b.index}`];
  if (Object.keys(buttons).length) v.buttons = buttons;
  return v;
}

/**
 * Plan a send: one entry per unique valid number. Each row is {phone, values:{key: value}}.
 * Checks every row before anything is sent. Returns {ready:[{phone, components}], problems:[{row, phone, error}], duplicates}.
 */
export function planSend(template, rows) {
  const ready = [], problems = [], seen = new Set();
  let duplicates = 0;
  rows.slice(0, MAX_ROWS).forEach((row, i) => {
    let phone;
    try { phone = normalizePhone(row.phone); } catch (e) { problems.push({ row: i + 1, phone: String(row.phone ?? ""), error: e.message }); return; }
    if (seen.has(phone)) { duplicates++; return; }
    try {
      const components = buildTemplateComponents(template, toTemplateValues(template, row.values));
      seen.add(phone);
      ready.push({ phone, components });
    } catch (e) { problems.push({ row: i + 1, phone, error: e.message }); }
  });
  if (rows.length > MAX_ROWS) problems.push({ row: MAX_ROWS + 1, phone: "", error: `Only the first ${MAX_ROWS} rows are sent at a time.` });
  return { ready, problems, duplicates };
}

/**
 * Send a plan, one by one, paced. batchId makes the Idempotency-Key, so pressing Send again for the same batch never double-sends.
 * Stops on errors that would hit every message (wrong key, WhatsApp off, template refused, balance, number disconnected).
 */
const STOP_CODES = new Set([190, 10, 132001, 131042, 133010, 132000, 131008, 132012]);
export async function sendPlan(client, template, plan, { batchId, onResult = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), shouldStop = () => false } = {}) {
  const results = [];
  for (let i = 0; i < plan.ready.length; i++) {
    if (shouldStop()) break;
    const item = plan.ready[i];
    let res;
    try {
      const r = await client.sendTemplate(item.phone, template.name, String(template.language), item.components,
        { idempotencyKey: idempotencyKey("chx", batchId, item.phone), reference: `chrome-${batchId}` });
      res = { phone: item.phone, ok: true, messageId: r.messageId, status: r.messageStatus ?? "sent" };
    } catch (e) {
      const known = e instanceof SpringEdgeWhatsAppError;
      res = { phone: item.phone, ok: false, kind: known ? e.kind : "unknown", code: known ? e.code : null, error: known ? (e.details ?? e.message) : String(e) };
    }
    results.push(res);
    onResult(res, i);
    if (!res.ok && res.code !== null && STOP_CODES.has(res.code)) { results.stopped = res.error; break; }
    if (i < plan.ready.length - 1) await sleep(SEND_GAP_MS);
  }
  return results;
}

/** CSV records ({column: value}) + mapping {fieldKey: column} -> rows for planSend. */
export function rowsFromCsv(records, phoneColumn, mapping) {
  return records.map((rec) => {
    const values = {};
    for (const [key, col] of Object.entries(mapping)) values[key] = col ? rec[col] : "";
    return { phone: rec[phoneColumn], values };
  });
}

/** Plain explanation for a few common codes. */
export function explain(code, fallback) {
  const map = {
    190: "API key not allowed for WhatsApp (or from this IP). Check API Keys on web.springedge.com.",
    10: "WhatsApp is not enabled on this account.",
    131047: "24-hour window closed: only templates can be sent until the customer writes again.",
    131026: "Not on WhatsApp or can't be delivered.",
    132001: "No approved template with that name and language.",
    131042: "Not enough balance.",
    131050: "This person opted out of marketing messages.",
    133010: "The WhatsApp number is not connected any more.",
  };
  return map[code] ?? fallback ?? "Not sent.";
}
