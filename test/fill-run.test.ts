import { describe, expect, it } from 'vitest';

import type { FillResult, Outcome } from '../vendor/shufersal-cart/src/cart/fill.js';
import type { ListItem } from '../vendor/shufersal-cart/src/list/parse-list.js';
import type { Candidate } from '../vendor/shufersal-cart/src/shufersal/types.js';
import { BlockedError } from '../vendor/shufersal-cart/src/shufersal/transport.js';
import type { BmapItem } from '../lib/bmap.js';
import type { Choices } from '../vendor/shufersal-cart/src/list/choices.js';
import type { EarlierRun, RunStatus, StoredChoice } from '../lib/db.js';
import { chooseSigOk } from '../lib/sign.js';
import { fillRun, isNetworkError, type FillDeps, type RunReport } from '../lib/fill-run.js';
import type { Mail } from '../lib/mail.js';
import { buildMail } from '../lib/report.js';
import { toListItems, type CartPort } from '../lib/shufersal.js';

const SAT_1805 = new Date('2026-11-21T16:05:00Z');
const SUN_0900 = new Date('2026-11-22T07:00:00Z');

const product = (code: string, name: string, price = '9.90 ₪'): Candidate => ({
  code,
  sku: code.slice(2),
  name,
  brand: null,
  unitDescription: null,
  sellingMethod: 'BY_UNIT',
  inStock: true,
  price: 9.9,
  priceText: price,
});

const LIST: BmapItem[] = [
  { id: 'a', title: 'חלב 3%', amount: '2' },
  { id: 'b', title: 'ביצים L', amount: '' },
  { id: 'c', title: 'לחם אחיד', amount: '' },
  { id: 'd', title: 'משהו מוזר', amount: '' },
];

/** Shufersal's answer per line: added, ambiguous, already in cart, not found. A remembered choice is added. */
function fakeFill(lines: ListItem[], choices?: Choices): FillResult {
  const outcomes: Outcome[] = lines.map((item) => {
    const remembered = choices?.get(item.query);
    if (remembered) return { status: 'added', item, product: product(remembered.code, remembered.name), cartQty: item.quantity, via: 'remembered' };
    if (item.query.startsWith('חלב')) return { status: 'added', item, product: product('P_1', 'חלב תנובה 3%'), cartQty: item.quantity };
    if (item.query.startsWith('ביצים')) return { status: 'ambiguous', item, candidates: [product('P_2', 'ביצים L 12'), product('P_3', 'ביצי חופש L')] };
    if (item.query.startsWith('לחם')) return { status: 'already-in-cart', item, code: 'P_4', cartQty: 1, name: 'לחם אחיד פרוס' };
    return { status: 'not-found', item };
  });
  return { dryRun: false, outcomes, stoppedEarly: null };
}

type Setup = {
  mode?: FillDeps['mode'];
  now?: Date;
  /** This week's scheduled runs. A plain status is a run that did not lose the connection. */
  earlier?: Array<RunStatus | EarlierRun>;
  /** What reading the Buy Me a Pie list throws, if anything. */
  listFails?: Error;
  signedIn?: boolean;
  list?: BmapItem[];
  fill?: CartPort["fill"];
  lock?: boolean;
  mailFails?: boolean;
  /** Product codes in the last 4 orders, or an error reading them. */
  past?: string[] | Error;
  choices?: Record<string, StoredChoice>;
  /** What a fresh read of the cart shows (for unconfirmed adds). */
  cart?: Map<string, number>;
};

function harness(setup: Setup = {}) {
  const marked: string[] = [];
  const mails: Mail[] = [];
  const saved: RunReport[] = [];
  const events: string[] = [];
  const remembered: Record<string, StoredChoice> = { ...setup.choices };
  const port: CartPort = {
    fill: setup.fill ?? (async (lines, choices) => fakeFill(lines, choices)),
    cartContents: async () => (events.push('cart read'), setup.cart ?? new Map()),
    pastProducts: async () => {
      events.push('past orders');
      if (setup.past instanceof Error) throw setup.past;
      return new Set(setup.past ?? []);
    },
    total: async () => 123.4,
    close: async () => void events.push('session saved'),
  };
  const deps: FillDeps = {
    mode: setup.mode ?? 'scheduled',
    now: () => setup.now ?? SAT_1805,
    log: () => {},
    waitForNetwork: async () => true,
    runsForWeek: async () => (setup.earlier ?? []).map((r) => (typeof r === 'string' ? { status: r, network: false } : r)),
    saveRun: async (r) => void saved.push(structuredClone(r)),
    takeLock: async () => (events.push('lock'), setup.lock ?? true),
    releaseLock: async () => void events.push('unlock'),
    connectShufersal: async () => ((setup.signedIn ?? true) ? port : null),
    unpurchased: async () => {
      if (setup.listFails) throw setup.listFails;
      return setup.list ?? LIST;
    },
    loadChoices: async () => ({ ...remembered }),
    saveChoice: async (key, choice) => void (remembered[key] = choice),
    markPurchased: async (item) => void marked.push(item.id),
    toListItems,
    sendMail: async (mail) => {
      if (setup.mailFails) throw new Error('Resend answered 401');
      mails.push(mail);
    },
  };
  return { deps, marked, mails, saved, events, remembered };
}

describe('the Saturday fill', () => {
  it('fills, marks only what is in the cart, saves the report and emails a summary', async () => {
    const h = harness();
    const report = await fillRun(h.deps);
    expect(report?.status).toBe('filled');
    expect(report?.week).toBe('2026-11-21');
    expect(h.marked).toEqual(['a', 'c']);
    expect(report?.lines.map((l) => [l.text, l.result, l.marked])).toEqual([
      ['חלב 3%', 'added', true],
      ['ביצים L', 'ambiguous', false],
      ['לחם אחיד', 'already-in-cart', true],
      ['משהו מוזר', 'not-found', false],
    ]);
    expect(report?.lines[0]?.quantity).toBe(2);
    expect(report?.total).toBe(123.4);
    expect(h.saved).toHaveLength(1);
    expect(h.mails[0]?.subject).toBe('Shufersal cart ready: 1 added, 2 need you');
    expect(h.mails[0]?.text).toContain('ביצים L: ביצים L 12 · 9.90 ₪ | ביצי חופש L · 9.90 ₪');
    expect(h.mails[0]?.text).toContain('Cart total: ₪123.40');
    // eggs had several options, so past orders were read
    expect(h.events).toEqual(['lock', 'past orders', 'session saved', 'unlock']);
  });

  it('does nothing when this week already has a run', async () => {
    const h = harness({ earlier: ['filled'] });
    expect(await fillRun(h.deps)).toBeNull();
    expect(h.mails).toHaveLength(0);
    expect(h.events).toEqual([]);
  });

  it('skips with an email when the laptop woke after the 22:00 cutoff', async () => {
    const h = harness({ now: SUN_0900 });
    const report = await fillRun(h.deps);
    expect(report?.status).toBe('skipped');
    expect(report?.week).toBe('2026-11-21');
    expect(h.mails[0]?.subject).toBe('Shufersal cart: skipped this week');
    expect(h.events).toEqual([]); // never took the lock or touched Shufersal
  });

  it('a manual run fills on any day, even after an earlier run', async () => {
    const h = harness({ mode: 'manual', now: SUN_0900, earlier: ['login-expired'] });
    expect((await fillRun(h.deps))?.status).toBe('filled');
  });

  it('a rehearsal fills on any day, even after this week ran, and says it was a rehearsal', async () => {
    const h = harness({ mode: 'rehearsal', now: SUN_0900, earlier: ['filled'] });
    const report = await fillRun(h.deps);
    expect(report?.status).toBe('filled');
    expect(h.saved.at(-1)?.mode).toBe('rehearsal');
    expect(h.mails[0]?.subject).toMatch(/^Shufersal cart ready/);
    expect(h.mails[0]?.text).toContain('The rehearsal of the Saturday fill ran at');
  });

  it('a manual run says it was manual, not the Saturday fill', async () => {
    const h = harness({ mode: 'manual', now: SUN_0900 });
    await fillRun(h.deps);
    expect(h.mails[0]?.text).toContain('The manual fill ran at');
  });

  it('stops and asks for a login when the session and the Chrome profile are signed out', async () => {
    const h = harness({ signedIn: false });
    const report = await fillRun(h.deps);
    expect(report?.status).toBe('login-expired');
    expect(h.marked).toEqual([]);
    expect(h.mails[0]?.subject).toBe('Shufersal cart: log in again');
    expect(h.mails[0]?.text).toContain('npm run -s login');
    expect(h.events).toEqual(['lock', 'unlock']);
  });

  it('reports an empty list without filling', async () => {
    let filled = false;
    const h = harness({ list: [], fill: async (l) => ((filled = true), fakeFill(l)) });
    expect((await fillRun(h.deps))?.status).toBe('empty');
    expect(filled).toBe(false);
    expect(h.mails[0]?.subject).toBe('Shufersal cart: the list is empty');
  });

  it('stops at once on a refusal: nothing marked, no retry, an email saying not to run again', async () => {
    let attempts = 0;
    const h = harness({
      fill: async () => {
        attempts++;
        throw new BlockedError('HTTP 429');
      },
    });
    const report = await fillRun(h.deps);
    expect(attempts).toBe(1);
    expect(report?.status).toBe('blocked');
    expect(h.marked).toEqual([]);
    expect(h.mails[0]?.subject).toBe('Shufersal cart: Shufersal refused the connection');
    expect(h.mails[0]?.text).toContain('Do not run the fill again.');
    expect(h.events).toContain('unlock');
  });

  it('a run that stopped part-way is an error, and nothing is marked', async () => {
    const h = harness({ fill: async (lines) => ({ ...fakeFill(lines.slice(0, 0)), stoppedEarly: 'session lost' }) });
    const report = await fillRun(h.deps);
    expect(report?.status).toBe('error');
    expect(h.marked).toEqual([]);
  });

  it('a later Saturday slot tries again when every earlier run this week lost the connection', async () => {
    const h = harness({ earlier: [{ status: 'error', network: true }, { status: 'error', network: true }] });
    expect((await fillRun(h.deps))?.status).toBe('filled');
  });

  it('does not try again after a run that failed for another reason', async () => {
    for (const status of ['blocked', 'login-expired', 'error', 'empty'] as const) {
      const h = harness({ earlier: [{ status: 'error', network: true }, { status, network: false }] });
      expect(await fillRun(h.deps)).toBeNull();
      expect(h.events).toEqual([]);
    }
  });

  it('a dropped connection is saved as a network error, with an email that says it tries again and what to run', async () => {
    const lost = new TypeError('fetch failed', { cause: Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }) });
    const h = harness({ listFails: lost });
    const report = await fillRun(h.deps);
    expect(report?.status).toBe('error');
    expect(h.saved.at(-1)?.network).toBe(true);
    expect(h.marked).toEqual([]);
    expect(h.events).toEqual(['lock', 'session saved', 'unlock']);
    const mail = h.mails[0];
    expect(mail?.subject).toBe('Shufersal cart: the laptop lost the internet connection');
    expect(mail?.text).toContain('The Saturday fill started at 18:05 and stopped because the internet connection dropped (fetch failed).');
    expect(mail?.text).toContain('It tries again by itself at 18:30');
    expect(mail?.text).toContain('npm run -s fill -- --manual');
    expect(mail?.html).toContain(' &#38;&#38; npm run -s fill -- --manual</pre>');
  });

  it('a line that failed because the connection dropped stops the run, so nothing is half-marked', async () => {
    const h = harness({
      fill: async (lines) => ({
        dryRun: false,
        outcomes: lines.map((item, i) =>
          i === 0 ? { status: 'added', item, product: product('P_1', 'חלב תנובה 3%'), cartQty: 2 } : { status: 'error', item, message: 'fetch failed' },
        ),
        stoppedEarly: null,
      }),
    });
    const report = await fillRun(h.deps);
    expect(report?.status).toBe('error');
    expect(report?.network).toBe(true);
    expect(h.marked).toEqual([]); // the retry finds the milk already in the cart and marks it then
  });

  it('after the last Saturday slot, and for a manual run, the email says it does not try again', async () => {
    const lost = new TypeError('fetch failed');
    const late = harness({ listFails: lost, now: new Date('2026-11-21T19:40:00Z') }); // 21:40 in Israel
    await fillRun(late.deps);
    expect(late.mails[0]?.text).toContain('It does not try again by itself.');
    const manual = harness({ listFails: lost, mode: 'manual', now: SUN_0900 });
    await fillRun(manual.deps);
    expect(manual.mails[0]?.text).toContain('It does not try again by itself.');
    expect(manual.mails[0]?.text).toContain('The manual fill started at');
  });

  it('a refusal or an ordinary error is not a network error', async () => {
    expect(isNetworkError(new BlockedError('HTTP 429'))).toBe(false);
    expect(isNetworkError(new Error('Buy Me a Pie answered 500'))).toBe(false);
    expect(isNetworkError(new TypeError('fetch failed'))).toBe(true);
    expect(isNetworkError(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))).toBe(true);
    expect(isNetworkError(new Error('x', { cause: Object.assign(new Error('y'), { code: 'ENOTFOUND' }) }))).toBe(true);
    const h = harness({ fill: async () => Promise.reject(new BlockedError('HTTP 403')) });
    expect((await fillRun(h.deps))?.network).toBeUndefined();
  });

  it('does nothing when another fill holds the lock', async () => {
    const h = harness({ lock: false });
    expect(await fillRun(h.deps)).toBeNull();
    expect(h.mails).toHaveLength(0);
  });

  it('notes a failed email in the saved report', async () => {
    const h = harness({ mailFails: true });
    const report = await fillRun(h.deps);
    expect(report?.mailError).toContain('401');
    expect(h.saved.at(-1)?.mailError).toContain('401');
  });

  it('fills at most 100 lines and says how many were left', async () => {
    const many = Array.from({ length: 105 }, (_, i) => ({ id: String(i), title: `חלב ${i}` }));
    const h = harness({ list: many });
    const report = await fillRun(h.deps);
    expect(report?.lines).toHaveLength(100);
    expect(report?.leftOut).toBe(5);
    expect(h.mails[0]?.text).toContain('5 were left for next time');
  });
});

describe('list items to cart lines', () => {
  it('takes the quantity from the amount field, or keeps the amount as a note', () => {
    const { lines, unreadable } = toListItems([
      { id: '1', title: 'חלב', amount: '3' },
      { id: '2', title: 'עגבניות', amount: '1 ק"ג' },
      { id: '3', title: 'לחם x2', amount: '' },
      { id: '4', title: '   ', amount: '' },
    ]);
    expect(lines.map((l) => [l.line, l.query, l.quantity, l.note])).toEqual([
      [1, 'חלב', 3, undefined],
      [2, 'עגבניות', 1, '1 ק"ג'],
      [3, 'לחם', 2, undefined],
    ]);
    expect(unreadable.map((u) => u.item.id)).toEqual(['4']);
  });
});

describe('remembered choices and past orders ', () => {
  const eggs: StoredChoice = { code: 'P_3', sku: '3', name: 'ביצי חופש L', query: 'ביצים L', savedAt: '', source: 'picked' };

  it('adds a remembered choice without asking, and does not read past orders when nothing is left to ask', async () => {
    const h = harness({ choices: { 'l ביצים': eggs } });
    const report = await fillRun(h.deps);
    const line = report?.lines.find((l) => l.text === 'ביצים L');
    expect([line?.result, line?.via, line?.product, line?.marked]).toEqual(['added', 'remembered', 'ביצי חופש L', true]);
    expect(h.events).not.toContain('past orders');
  });

  it('adds the one option bought in past orders, remembers it, and says so', async () => {
    const h = harness({ past: ['P_2', 'P_99'] });
    const report = await fillRun(h.deps);
    const line = report?.lines.find((l) => l.text === 'ביצים L');
    expect([line?.result, line?.via, line?.product, line?.marked]).toEqual(['added', 'past-orders', 'ביצים L 12', true]);
    expect(line?.candidates?.map((c) => c.code)).toEqual(['P_2', 'P_3']); // kept, for the Change link
    expect(h.remembered[line!.key!]).toMatchObject({ code: 'P_2', sku: '2', source: 'past-orders', query: 'ביצים L' });
    expect(h.marked).toEqual(['a', 'b', 'c']);
  });

  it('does not pick a past product that is sold by weight', async () => {
    const weighed = (lines: ListItem[], choices?: Choices) => {
      const r = fakeFill(lines, choices);
      for (const o of r.outcomes) if (o.status === 'ambiguous') o.candidates[0] = { ...o.candidates[0]!, sellingMethod: 'BY_WEIGHT' };
      return r;
    };
    const h = harness({ past: ['P_2'], fill: async (lines, choices) => weighed(lines, choices) });
    const line = (await fillRun(h.deps))?.lines.find((l) => l.text === 'ביצים L');
    expect(line?.result).toBe('ambiguous');
    expect(line?.candidates?.[0]?.byWeight).toBe(true);
    expect(Object.keys(h.remembered)).toEqual([]);
  });

  it('reads the cart again when Shufersal does not confirm a past-order add', async () => {
    // The second fill (past orders) comes back unconfirmed.
    const unconfirmed = async (lines: ListItem[], choices?: Choices): Promise<FillResult> => {
      const r = fakeFill(lines, choices);
      if (lines.length === 1) r.outcomes = r.outcomes.map((o) => (o.status === 'added' ? { status: 'unverified', item: o.item, code: o.product.code } : o));
      return r;
    };
    const there = harness({ past: ['P_2'], fill: unconfirmed, cart: new Map([['P_2', 1]]) });
    const ok = await fillRun(there.deps);
    expect(ok?.lines.find((l) => l.text === 'ביצים L')).toMatchObject({ result: 'added', via: 'past-orders', marked: true });
    expect(ok?.errors).toEqual([]);

    const missing = harness({ past: ['P_2'], fill: unconfirmed });
    const bad = await fillRun(missing.deps);
    expect(bad?.lines.find((l) => l.text === 'ביצים L')).toMatchObject({ result: 'unverified', marked: false });
    expect(bad?.errors[0]).toContain('Shufersal did not take 1 product(s) chosen from your past orders: ביצים L');
    expect(missing.remembered[bad!.lines.find((l) => l.text === 'ביצים L')!.key!]?.code).toBe('P_2'); // tried again next time
  });

  it('still asks when two options were bought before, or none', async () => {
    for (const past of [['P_2', 'P_3'], ['P_99']]) {
      const h = harness({ past });
      const report = await fillRun(h.deps);
      expect(report?.lines.find((l) => l.text === 'ביצים L')?.result).toBe('ambiguous');
      expect(Object.keys(h.remembered)).toEqual([]);
    }
  });

  it('carries on when past orders cannot be read, but stops if Shufersal refuses', async () => {
    const h = harness({ past: new Error('HTTP 500') });
    const report = await fillRun(h.deps);
    expect(report?.status).toBe('filled');
    expect(report?.errors[0]).toContain('past Shufersal orders');

    const blocked = harness({ past: new BlockedError('HTTP 403') });
    expect((await fillRun(blocked.deps))?.status).toBe('blocked');
  });

  it('the email links each item that needs a choice, and each product picked for you, to a signed choose page', async () => {
    const h = harness({ past: ['P_99'] });
    const report = await fillRun(h.deps);
    const mail = buildMail(report!, { appUrl: 'https://example.vercel.app', secret: 's3cret' });
    const url = new URL(/Choose: (\S+)/.exec(mail.text)![1]!);
    expect(url.pathname).toBe('/api/choose');
    const ref = Number(url.searchParams.get('ref'));
    expect(report?.lines[ref]?.text).toBe('ביצים L');
    expect(chooseSigOk('s3cret', report!.id, ref, url.searchParams.get('sig'))).toBe(true);
    expect(chooseSigOk('s3cret', report!.id, ref + 1, url.searchParams.get('sig'))).toBe(false);
    expect(chooseSigOk('other', report!.id, ref, url.searchParams.get('sig'))).toBe(false);
    expect(mail.text).toContain('from next week it goes into the cart by itself');
    expect(mail.html).toContain('>Choose</a>');

    const picked = harness({ past: ['P_2'] });
    const mail2 = buildMail((await fillRun(picked.deps))!, { appUrl: 'https://example.vercel.app', secret: 's3cret' });
    expect(mail2.text).toContain('(from your past orders)');
    expect(mail2.text).toContain('Change: https://example.vercel.app/api/choose?');
  });
});

describe('a product entered by its מק"ט', () => {
  const tuna: StoredChoice = { code: 'P_7', sku: '7', name: 'מק"ט 7', query: 'ביצים L', savedAt: '', source: 'sku', unconfirmed: true };
  /** The real store knows product 7 by its name. */
  const shop = async (lines: ListItem[], choices?: Choices) => {
    const r = fakeFill(lines, choices);
    r.outcomes = r.outcomes.map((o) => (o.status === 'added' && o.product.code === 'P_7' ? { ...o, product: product('P_7', 'ביצי חופש M') } : o));
    return r;
  };

  it('is added by its number, and the fill saves its real name', async () => {
    const h = harness({ choices: { 'l ביצים': tuna }, fill: shop });
    const report = await fillRun(h.deps);
    const line = report?.lines.find((l) => l.text === 'ביצים L');
    expect([line?.result, line?.via, line?.product]).toEqual(['added', 'remembered', 'ביצי חופש M']);
    expect(h.remembered['l ביצים']).toEqual({ ...tuna, name: 'ביצי חופש M', unconfirmed: undefined });
    expect(h.remembered['l ביצים']).not.toHaveProperty('unconfirmed');
  });

  it('stays unconfirmed when Shufersal does not find it, and the email offers to choose again', async () => {
    const missing = async (lines: ListItem[], choices?: Choices) => {
      const r = fakeFill(lines, choices);
      r.outcomes = r.outcomes.map((o) => (o.status === 'added' && o.product.code === 'P_7' ? { status: 'error' as const, item: o.item, message: 'no product with מקט 7' } : o));
      return r;
    };
    const h = harness({ choices: { 'l ביצים': tuna }, fill: missing });
    const report = await fillRun(h.deps);
    expect(h.remembered['l ביצים']?.unconfirmed).toBe(true);
    const mail = buildMail(report!, { appUrl: 'https://example.vercel.app', secret: 's3cret' });
    expect(mail.text).toMatch(/ביצים L: no product with מקט 7\n {2}Choose: /);
    expect(mail.text).toMatch(/משהו מוזר: not found\n {2}Choose: /); // a line that was not found can get a link too
  });
});

describe('emails', () => {
  it('every subject starts with "Shufersal cart", which Claude Duet looks for', () => {
    const base: RunReport = { id: 'x', week: 'w', mode: 'scheduled', status: 'filled', startedAt: '', clock: '18:00', lines: [], leftOut: 0, total: null, errors: [] };
    for (const status of ['filled', 'empty', 'skipped', 'login-expired', 'blocked', 'error'] as const) {
      const mail = buildMail({ ...base, status });
      expect(mail.subject.startsWith('Shufersal cart')).toBe(true);
      expect(mail.text).toContain('Nothing was ordered or paid.');
      expect(mail.html).toContain('dir="rtl"');
    }
  });
});

describe('the store check', () => {
  const transport = (status: number, text: string) => ({
    request: async () => ({ status, contentType: 'text/html', text, finalUrl: 'https://www.shufersal.co.il/online/he/A' }),
    pause: async () => {},
    close: async () => {},
  });
  it('passes the real store page and refuses the small page Vercel got', async () => {
    const { assertStoreAnswers } = await import('../lib/shufersal.js');
    await expect(assertStoreAnswers(transport(200, '<html><meta name="_csrf" content="t"></html>'))).resolves.toBeUndefined();
    await expect(assertStoreAnswers(transport(200, '<html>'.padEnd(441, ' ')))).rejects.toBeInstanceOf(BlockedError);
  });
});
