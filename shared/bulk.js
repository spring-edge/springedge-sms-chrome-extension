// Bulk plan: turn records + mapping into checked messages, before anything is sent.

import { normalisePhone } from "./phone.js";
import { fillTemplate, valueProblems, smsParts } from "./dlt.js";
import { needsUnicode } from "./api.js";

/**
 * mapping.phone: column name; mapping.vars: [{ column } | { text }] one per {#var#}.
 * Returns { rows: [{ n, to, raw, values, message, parts, unicode, problems, duplicate }], ok, bad, duplicates, credits }.
 * A row with problems or a repeat number (same number + same text) is not sent.
 */
export function planBulk(template, records, mapping) {
  const seen = new Set();
  const rows = records.map((r, i) => {
    const raw = r[mapping.phone] ?? "";
    const to = normalisePhone(raw);
    const values = (mapping.vars ?? []).map((m) => (m?.column != null ? r[m.column] ?? "" : m?.text ?? "").trim());
    const message = fillTemplate(template, values);
    const unicode = needsUnicode(message);
    const problems = [];
    if (!to) problems.push(raw ? "invalid mobile number" : "no mobile number");
    problems.push(...valueProblems(template, values));
    const key = `${to}\u0000${message}`;
    const duplicate = !!to && seen.has(key);
    if (to) seen.add(key);
    return { n: i + 2, to, raw, values, message, unicode, parts: smsParts(message, unicode), problems, duplicate };
  });
  const sendable = rows.filter((r) => !r.problems.length && !r.duplicate);
  return {
    rows,
    ok: sendable.length,
    bad: rows.filter((r) => r.problems.length).length,
    duplicates: rows.filter((r) => r.duplicate && !r.problems.length).length,
    credits: sendable.reduce((s, r) => s + r.parts, 0),
  };
}
