import { errorText, notFound, tokenMatches } from '../lib/auth.js';
import { BmapClient, sameTitle } from '../lib/bmap.js';
import { escapeHtml, MAX_ITEMS_PER_ADD, parseAddItems } from '../lib/parse.js';

/**
 * GET /api/add?t=ADD_TOKEN&items=חלב,2 ביצים,לחם x2 (DESIGN.md 4.4).
 * Claude Duet opens this link and reads the page back to you, so the answer is short, plain HTML.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (!tokenMatches(url.searchParams.get('t'), process.env['ADD_TOKEN'])) return notFound();

  const { items, tooMany } = parseAddItems(url.searchParams.get('items') ?? '');
  if (items.length === 0) return page(['No items were given. Nothing was added.'], 400);

  try {
    const client = BmapClient.fromEnv();
    const list = await client.householdList();
    const open = await client.unpurchased(list.id);
    const added: string[] = [];
    const already: string[] = [];
    for (const item of items) {
      if (open.some((o) => sameTitle(o.title, item.title))) {
        already.push(item.title);
        continue;
      }
      await client.addItem(list.id, item.title, item.amount);
      added.push(item.amount ? `${item.title} (${item.amount})` : item.title);
    }
    console.log('[add]', JSON.stringify({ added: added.length, already: already.length }));
    return page([
      added.length ? `Added to the list: ${added.join(', ')}.` : 'Nothing new was added.',
      ...(already.length ? [`Already on the list: ${already.join(', ')}.`] : []),
      ...(tooMany ? [`Only the first ${MAX_ITEMS_PER_ADD} items were taken. Send the rest separately.`] : []),
    ]);
  } catch (error) {
    console.error('[add] failed', errorText(error));
    return page([`Could not add the items: ${errorText(error)}`, 'Add them in Buy Me a Pie instead.'], 502);
  }
}

function page(lines: string[], status = 200): Response {
  const body = lines.map((l) => `<p>${escapeHtml(l)}</p>`).join('');
  const html = `<!doctype html><html dir="rtl" lang="he"><meta charset="utf-8"><title>Grocery list</title><body>${body}</body></html>`;
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
