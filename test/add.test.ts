import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET as add } from '../api/add.js';

const LIST_NAME = 'סופר';
type Item = { id: string; title: string; amount?: string; is_purchased?: boolean; deleted?: boolean };

function stub(items: Item[]) {
  const calls: Array<{ method: string; url: string; body?: string }> = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET';
    calls.push({ method, url, ...(init.body ? { body: String(init.body) } : {}) });
    if (url.endsWith('/lists')) return new Response(JSON.stringify([{ id: 'L1', name: LIST_NAME }]));
    if (url.endsWith('/items') && method === 'GET') return new Response(JSON.stringify(items));
    if (url.endsWith('/items') && method === 'POST') return new Response('{"id":"new"}', { status: 201 });
    return new Response('nope', { status: 500 });
  });
  return calls;
}

const addUrl = (items: string, t = 'add-token') => new Request(`https://x/api/add?t=${t}&items=${encodeURIComponent(items)}`);

beforeEach(() => {
  vi.stubEnv('ADD_TOKEN', 'add-token');
  vi.stubEnv('BUYMEAPIE_LOGIN', 'a@b.c');
  vi.stubEnv('BUYMEAPIE_PIN', '1234');
  vi.stubEnv('BUYMEAPIE_LIST_NAME', LIST_NAME);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('/api/add', () => {
  it('answers 404 to a wrong or missing token, and calls nothing', async () => {
    const calls = stub([]);
    expect((await add(addUrl('חלב', 'wrong'))).status).toBe(404);
    expect((await add(new Request('https://x/api/add?items=x'))).status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it('adds new items with their amount and skips ones already on the list', async () => {
    const calls = stub([
      { id: '1', title: ' חלב ' },
      { id: '2', title: 'לחם אחיד', is_purchased: true },
      { id: '3', title: 'ביצים', deleted: true },
    ]);
    const response = await add(addUrl('חלב, 2 ביצים, לחם אחיד'));
    const html = await response.text();
    const posts = calls.filter((c) => c.method === 'POST').map((c) => JSON.parse(c.body!));
    expect(posts).toEqual([
      { amount: '2', is_purchased: false, title: 'ביצים' },
      { amount: '', is_purchased: false, title: 'לחם אחיד' },
    ]);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('Added to the list: ביצים (2), לחם אחיד.');
    expect(html).toContain('Already on the list: חלב.');
  });

  it('says so when Buy Me a Pie fails', async () => {
    vi.stubGlobal('fetch', async () => new Response('down', { status: 503 }));
    const response = await add(addUrl('חלב'));
    expect(response.status).toBe(502);
    expect(await response.text()).toContain('Add them in Buy Me a Pie instead.');
  });
});
