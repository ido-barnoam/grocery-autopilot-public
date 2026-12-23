import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { StoredChoice } from '../lib/db.js';
import { signChoose } from '../lib/sign.js';

/** The database is faked: these tests never leave the laptop. */
const db = vi.hoisted(() => ({
  runs: new Map<string, Record<string, unknown>>(),
  choices: new Map<string, StoredChoice>(),
}));
vi.mock('../lib/db.js', () => ({
  getRun: async (id: string) => db.runs.get(id) ?? null,
  getChoice: async (key: string) => db.choices.get(key) ?? null,
  saveChoice: async (key: string, c: StoredChoice) => void db.choices.set(key, c),
  forgetChoice: async (key: string) => void db.choices.delete(key),
}));

const { GET, POST } = await import('../api/choose.js');

const SECRET = 'choose-secret';
const RUN = '2026-11-21_run';
const EGGS = {
  text: 'ביצים L',
  query: 'ביצים L',
  key: 'l ביצים',
  result: 'ambiguous',
  candidates: [
    { code: 'P_2', sku: '2', name: 'ביצים L 12', unit: '12 יח', price: '13.90 ₪' },
    { code: 'P_3', sku: '3', name: 'ביצי חופש L', unit: null, price: '19.90 ₪' },
    { code: 'P_9', sku: '9', name: 'ביצים בתפזורת', unit: null, price: '2.90 ₪', byWeight: true },
  ],
};

const params = (ref: number, sig = signChoose(SECRET, RUN, ref)) => new URLSearchParams({ run: RUN, ref: String(ref), sig });
const get = (ref: number, sig?: string) => GET(new Request(`https://x/api/choose?${params(ref, sig)}`));
const post = (ref: number, extra: Record<string, string>, sig?: string) => {
  const body = params(ref, sig);
  for (const [k, v] of Object.entries(extra)) body.set(k, v);
  return POST(new Request('https://x/api/choose', { method: 'POST', body, headers: { 'content-type': 'application/x-www-form-urlencoded' } }));
};

beforeEach(() => {
  vi.stubEnv('CHOOSE_SECRET', SECRET);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  db.runs.clear();
  db.choices.clear();
  db.runs.set(RUN, { id: RUN, lines: [{ text: 'חלב', result: 'added' }, EGGS] });
});

describe('the choose page', () => {
  it('shows the item and its options, and changes nothing', async () => {
    const res = await get(1);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('ביצים L 12 · 12 יח · 13.90 ₪');
    expect(html).toContain('ביצי חופש L · 19.90 ₪');
    expect(db.choices.size).toBe(0);
  });

  it('answers 404 to a wrong or edited link, a missing secret, or a line without options', async () => {
    expect((await get(1, '0'.repeat(32))).status).toBe(404);
    expect((await get(0, signChoose(SECRET, RUN, 1))).status).toBe(404); // signature of another line
    expect((await get(0)).status).toBe(404); // "חלב" has no key: nothing to choose
    expect((await post(1, { pick: '0' }, signChoose('other', RUN, 1))).status).toBe(404);
    vi.stubEnv('CHOOSE_SECRET', '');
    expect((await get(1)).status).toBe(404);
    expect(db.choices.size).toBe(0);
  });

  it('remembers the pick under the line key, then shows it as the current choice', async () => {
    const res = await post(1, { pick: '1' });
    expect(await res.text()).toContain('From next week');
    expect(db.choices.get('l ביצים')).toMatchObject({ code: 'P_3', sku: '3', name: 'ביצי חופש L', query: 'ביצים L', source: 'picked' });

    const html = await (await get(1)).text();
    expect(html).toContain('Remembered now: <b>ביצי חופש L</b>');
    expect(html).toContain('forget it');
  });

  it('shows products sold by weight as add-by-hand, not as a choice', async () => {
    const html = await (await get(1)).text();
    expect(html).toContain("Sold by weight, so the app can't add these");
    expect(html).not.toContain('name="pick" value="2"');
    expect((await post(1, { pick: '2' })).status).toBe(400);
    expect(db.choices.size).toBe(0);
  });

  it('remembers an entered מק"ט, to be checked at the next fill', async () => {
    const res = await post(1, { sku: ' 7296073746362 ' });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('means מק&#34;ט 7296073746362');
    expect(db.choices.get('l ביצים')).toMatchObject({ code: 'P_7296073746362', sku: '7296073746362', query: 'ביצים L', source: 'sku', unconfirmed: true });

    const html = await (await get(1)).text();
    expect(html).toContain('Remembered now: <b>מק&#34;ט 7296073746362</b>');
    expect(html).toContain('מק"ט you entered, checked at the next fill');
  });

  it('refuses something that is not a מק"ט, and says where to find one', async () => {
    for (const sku of ['טונה', '12', 'https://example.com/p/P_7290115733099']) {
      const res = await post(1, { sku });
      expect(res.status).toBe(400);
      const html = await res.text();
      expect(html).toContain('That is not a מק&#34;ט');
      expect(html).toContain('copy the number next to מק&#34;ט');
    }
    expect(db.choices.size).toBe(0);
  });

  it('offers the מק"ט box under the options, and alone when nothing was found, with how to find one', async () => {
    const html = await (await get(1)).text();
    expect(html).toContain('Not here? Enter the product');
    expect(html).toMatch(/class="how">Where to find it: on shufersal\.co\.il, click the product, scroll down to על המוצר/);
    expect(html).toMatch(/<input class="sku"[^>]*title="Where to find it:/); // the same how-to on hover
    expect(html).not.toContain('link');
    db.runs.set(RUN, { id: RUN, lines: [{ text: 'ביסקוויטים', query: 'ביסקוויטים', key: 'ביסקוויטים', result: 'not-found' }] });
    const alone = await (await get(0, signChoose(SECRET, RUN, 0))).text();
    expect(alone).toContain('name="sku"');
    expect(alone).toContain('Enter the product');
    expect(alone).not.toContain('Which product do you mean');
  });

  it('shows which option the pointer is on, and that a tap chooses it', async () => {
    const html = await (await get(1)).text();
    expect(html).toContain('.opt:hover .hint');
    expect(html).toContain('Choose this ←');
    expect(html).toContain('@media (hover:none)');
  });

  it('forgets a remembered choice, and refuses an option that is not on the page', async () => {
    await post(1, { pick: '0' });
    await post(1, { action: 'forget' });
    expect(db.choices.size).toBe(0);
    expect((await post(1, { pick: '7' })).status).toBe(400);
  });
});
