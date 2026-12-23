/**
 * Item text, as people type it to Claude Duet or in Buy Me a Pie.
 * Kept free of the Shufersal library so the Vercel functions stay small.
 */

export const MAX_ITEMS_PER_ADD = 30;
export const MAX_TITLE_LENGTH = 100;
export const MAX_QUANTITY = 30;

export type NewItem = { title: string; amount: string };

const LEADING_QTY = /^(\d{1,2})\s*(?:x|×|\*)?\s+(.+)$/i;
const TRAILING_QTY = /^(.+?)\s*(?:x|×|\*)\s*(\d{1,2})$/i;

/**
 * "2 חלב" and "חלב x2" carry an amount. A bare trailing number does not: in product
 * names it almost always belongs to the name ("ביצים L 12", "קוקה קולה 1.5").
 */
export function parseAmount(text: string): NewItem {
  const title = text.trim().replace(/\s+/g, ' ');
  const lead = LEADING_QTY.exec(title);
  const trail = lead ? null : TRAILING_QTY.exec(title);
  const qty = lead?.[1] ?? trail?.[2];
  const rest = lead?.[2] ?? trail?.[1];
  if (qty && rest) {
    const n = Number.parseInt(qty, 10);
    if (n >= 1 && n <= MAX_QUANTITY) return { title: rest.trim(), amount: String(n) };
  }
  return { title, amount: '' };
}

/** Commas and new lines separate items. Empty pieces are dropped, repeats within one message too. */
export function parseAddItems(raw: string): { items: NewItem[]; tooMany: boolean } {
  const items: NewItem[] = [];
  for (const piece of raw.split(/[,،\n]/)) {
    if (!piece.trim()) continue;
    const item = parseAmount(piece.slice(0, MAX_TITLE_LENGTH));
    if (!item.title) continue;
    if (items.some((i) => i.title.toLocaleLowerCase('he') === item.title.toLocaleLowerCase('he'))) continue;
    items.push(item);
  }
  return { items: items.slice(0, MAX_ITEMS_PER_ADD), tooMany: items.length > MAX_ITEMS_PER_ADD };
}

/** Buy Me a Pie's amount field -> cart quantity. Anything but a plain whole number is a note. */
export function quantityFrom(amount: string | null | undefined): { quantity: number; note?: string } {
  const a = (amount ?? '').trim();
  if (a === '') return { quantity: 1 };
  if (/^\d+$/.test(a)) {
    const n = Number.parseInt(a, 10);
    if (n >= 1 && n <= MAX_QUANTITY) return { quantity: n };
  }
  return { quantity: 1, note: a };
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * The product a מק"ט typed or pasted on the choose page stands for. Shufersal shows it in the
 * product's pop-up, under על המוצר, next to מק"ט (e.g. 7296073746362). Spaces, dashes and
 * direction marks copied with it are ignored. A "P_" code or a Shufersal product address
 * (…/p/P_<מקט>) is read too, in case one is pasted. Anything else is null.
 */
export function productFromSku(text: string): { code: string; sku: string } | null {
  const plain = text.replace(/[\s\u200e\u200f\u202a-\u202e-]/g, '');
  const digits = /^(?:P_)?(\d{4,14})$/i.exec(plain)?.[1] ?? fromAddress(text);
  return digits ? { code: `P_${digits}`, sku: digits } : null;
}

/** The מק"ט in a Shufersal product address, …/p/P_<מקט>. Only shufersal.co.il counts. */
function fromAddress(text: string): string | undefined {
  // The first web address in the text; without one, the first word that names the site.
  const raw = text.match(/https?:\/\/\S+/i)?.[0] ?? text.match(/(?:^|\s)((?:[\w-]+\.)*shufersal\.co\.il\/\S*)/i)?.[1];
  if (!raw) return undefined;
  let url: URL;
  try {
    url = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return undefined;
  }
  if (!/(^|\.)shufersal\.co\.il$/i.test(url.hostname)) return undefined;
  return `${url.pathname}${url.search}`.match(/(?:^|[/=])P_(\d{4,14})(?=$|[/?&#])/)?.[1];
}
