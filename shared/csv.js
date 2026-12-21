// CSV reading and writing for the bulk sender. Handles quotes, "" escapes, CRLF, a BOM, and ; or tab separators.

/** Guess the separator from the first line: comma, semicolon or tab. */
export function detectSeparator(text) {
  const first = String(text).split(/\r?\n/, 1)[0] ?? "";
  const count = (c) => first.split(c).length - 1;
  return [",", ";", "\t"].reduce((best, c) => (count(c) > count(best) ? c : best), ",");
}

/** Parse CSV text into rows (arrays of strings). Blank lines are dropped. */
export function parseCsv(text, sep = detectSeparator(text)) {
  const s = String(text).replace(/^﻿/, "");
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false; }
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === sep) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ""));
}

/** Rows with a header line to { columns, records: [{col: value}] }. Duplicate or empty header names get a number. */
export function toRecords(rows) {
  if (!rows.length) return { columns: [], records: [] };
  const seen = new Map();
  const columns = rows[0].map((h, i) => {
    let name = h.trim() || `Column ${i + 1}`;
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    if (n) name = `${name} (${n + 1})`;
    return name;
  });
  const records = rows.slice(1).map((r) => Object.fromEntries(columns.map((c, i) => [c, (r[i] ?? "").trim()])));
  return { columns, records };
}

/** Guess which column holds phone numbers (by name, then by content). */
export function guessPhoneColumn(columns, records) {
  const byName = columns.find((c) => /mobile|phone|number|contact|whatsapp|cell/i.test(c));
  if (byName) return byName;
  return columns.find((c) => records.slice(0, 20).filter((r) => /^\+?[\d\s-]{10,15}$/.test(r[c] ?? "")).length >= Math.min(3, records.length)) ?? columns[0] ?? "";
}

const cell = (v) => {
  const s = String(v ?? "");
  // Leading = + - @ would run as a formula in Excel; prefix a quote so the file is safe to open.
  const safe = /^[=+\-@]/.test(s) && !/^[+-]?\d[\d\s]*$/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** Write rows (arrays) as CSV text with CRLF line ends and a BOM so Excel reads Hindi correctly. */
export const toCsv = (rows) => "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
