// DLT helpers: approved templates use {#var#} for each variable part; only those parts may change.

export const VAR = "{#var#}";

/** Literal pieces around each {#var#}: "Hi {#var#}, ok" -> ["Hi ", ", ok"] (vars = pieces.length - 1). */
export const templateParts = (text) => String(text ?? "").split(VAR);

/** Number of variables in a template. */
export const varCount = (text) => templateParts(text).length - 1;

/** Fill each {#var#} with values[i] (missing -> ""). */
export function fillTemplate(text, values = []) {
  const parts = templateParts(text);
  return parts.reduce((out, p, i) => out + p + (i < parts.length - 1 ? String(values[i] ?? "") : ""), "");
}

/** Problems with the values for a template: empty variables, line breaks, too long. Empty list = fine. */
export function valueProblems(text, values = []) {
  const n = varCount(text);
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = String(values[i] ?? "");
    if (!v.trim()) out.push(`blank ${i + 1} is empty`);
    else if (/[\r\n]/.test(v)) out.push(`blank ${i + 1} has a line break`);
    else if (v.length > 30) out.push(`blank ${i + 1} is longer than 30 characters (DLT limit per blank)`);
  }
  return out;
}

/** True for a Promotional header (type text from web/get_headers). */
export const isPromotional = (header) => /promo/i.test(String(header?.type ?? ""));

/** Hour and minute in India (UTC+5:30) for a Date. */
export function indiaTime(d = new Date()) {
  const m = (d.getUTCHours() * 60 + d.getUTCMinutes() + 330) % 1440;
  return { hour: Math.floor(m / 60), minute: m % 60 };
}

/** Promotional SMS may go only 9:00 AM to 9:00 PM India time. */
export function promoWindowOpen(d = new Date()) {
  const { hour } = indiaTime(d);
  return hour >= 9 && hour < 21;
}

/** SMS parts a text uses: GSM 160 / 153 per part, Unicode 70 / 67 per part. */
export function smsParts(text, unicode) {
  const len = [...String(text)].length;
  if (len === 0) return 0;
  const [one, many] = unicode ? [70, 67] : [160, 153];
  return len <= one ? 1 : Math.ceil(len / many);
}

/** Final delivery states (no point asking again). */
export const FINAL = new Set(["DELIVRD", "UNDELIV", "FAILED", "EXPIRED", "EXPIRED-DLR", "REJECTD", "DNDNUMB", "INVLD-NUM"]);

/** Plain-English meaning of a status or error, for people who do not know the codes. */
export function explainStatus(s) {
  const k = String(s ?? "").toUpperCase();
  return ({
    "DELIVRD": "Delivered",
    "AWAITED-DLR": "Sent, waiting for delivery report",
    "EXPIRED-DLR": "No delivery report received",
    "UNDELIV": "Not delivered (phone off or out of reach)",
    "FAILED": "Failed",
    "EXPIRED": "Expired before delivery",
    "REJECTD": "Rejected by the operator (often a template or header mismatch)",
    "DNDNUMB": "Blocked: number is on DND",
    "INVLD-NUM": "Invalid number",
  })[k] ?? s;
}
