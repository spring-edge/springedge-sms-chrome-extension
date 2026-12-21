// Header and template picker shared by both extensions. Reads web/get_headers and web/get_templates, cached.

import { getHeaders, getTemplates } from "./api.js";
import { getCache, saveCache } from "./store.js";
import { isPromotional, varCount } from "./dlt.js";

const CACHE_MS = 6 * 60 * 60 * 1000;

/** Headers ([{header_name,type,templates}]), from cache unless older than 6 h or force. */
export async function loadHeaders(cfg, force = false) {
  const cache = await getCache();
  if (!force && cache.headers && Date.now() - cache.headersAt < CACHE_MS) return cache.headers;
  const headers = await getHeaders(cfg);
  await saveCache({ ...cache, headers, headersAt: Date.now(), templates: force ? {} : cache.templates ?? {} });
  return headers;
}

/** Template texts of one header, cached the same way. */
export async function loadTemplates(cfg, sender, force = false) {
  const cache = await getCache();
  const hit = cache.templates?.[sender];
  if (!force && hit && Date.now() - hit.at < CACHE_MS) return hit.list;
  const { templates } = await getTemplates({ ...cfg, sender }, sender);
  const list = templates.map((t) => t.template_text ?? t.text ?? "").filter(Boolean);
  const fresh = await getCache();
  await saveCache({ ...fresh, templates: { ...(fresh.templates ?? {}), [sender]: { list, at: Date.now() } } });
  return list;
}

const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

/** Fill a <select> with headers. Label shows type so promotional ones are obvious. */
export function fillHeaderSelect(select, headers, chosen) {
  select.replaceChildren(el("option", { value: "", textContent: headers.length ? "Choose a sender header" : "No approved headers on this account" }));
  for (const h of headers) {
    select.append(el("option", { value: h.header_name, textContent: `${h.header_name} (${isPromotional(h) ? "Promotional" : h.type || "Transactional"})` }));
  }
  if (chosen && headers.some((h) => h.header_name === chosen)) select.value = chosen;
}

/** Fill a <select> with template texts, shortened, with the number of variables. */
export function fillTemplateSelect(select, list, chosen, emptyText = "No approved templates for this header") {
  select.replaceChildren(el("option", { value: "", textContent: list.length ? "Choose an approved template" : emptyText }));
  list.forEach((t, i) => {
    const short = t.length > 70 ? `${t.slice(0, 70)}…` : t;
    const n = varCount(t);
    select.append(el("option", { value: String(i), textContent: `${short}${n ? `  [${n} blank${n > 1 ? "s" : ""}]` : ""}`, title: t }));
  });
  if (chosen != null && list[chosen] != null) select.value = String(chosen);
}

export { el };
