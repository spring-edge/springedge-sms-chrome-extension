// Phone normalisation to India format 91XXXXXXXXXX (12 digits, no plus).

/** One number to 91XXXXXXXXXX, or null if it is not a valid Indian mobile. */
export function normalisePhone(raw) {
  let d = String(raw ?? "").replace(/\D+/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return /^91[6-9]\d{9}$/.test(d) ? d : null;
}

/** Every valid number in a field such as "98765 43210 / +91-98111-22233" (split on / , ; | and newlines), unique. */
export function normalisePhones(raw) {
  const out = [];
  for (const part of String(raw ?? "").split(/[\/,;|\n]+/)) {
    const n = normalisePhone(part);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

/**
 * Split the quick-send box into entries. Commas, semicolons and line breaks separate numbers. A pasted list
 * separated only by spaces ("98111 22233 98111 22244" stays one entry, but "9811122233 9811122244" is two)
 * is split on spaces when the whole entry is not one valid number and every space-separated piece is.
 */
export function splitNumberEntries(raw) {
  const out = [];
  for (const entry of String(raw ?? "").split(/[,;\n\r]+/).map((s) => s.trim()).filter(Boolean)) {
    if (normalisePhone(entry)) { out.push(entry); continue; }
    const pieces = entry.split(/\s+/).filter(Boolean);
    if (pieces.length > 1 && pieces.every((p) => normalisePhone(p))) out.push(...pieces);
    else out.push(entry);
  }
  return out;
}
