import os from 'node:os';
import path from 'node:path';

import { fillCart, type FillResult } from '../vendor/shufersal-cart/src/cart/fill.js';
import type { Choices } from '../vendor/shufersal-cart/src/list/choices.js';
import type { ShoppingConfig } from '../vendor/shufersal-cart/src/config.js';
import { parseList, type ListItem } from '../vendor/shufersal-cart/src/list/parse-list.js';
import { ShufersalClient } from '../vendor/shufersal-cart/src/shufersal/client.js';
import { savedSession } from '../vendor/shufersal-cart/src/shufersal/connect.js';
import { CookieJar } from '../vendor/shufersal-cart/src/shufersal/cookies.js';
import { HttpSession } from '../vendor/shufersal-cart/src/shufersal/http-session.js';
import { ShufersalSession } from '../vendor/shufersal-cart/src/shufersal/session.js';
import { BlockedError, probeSignedIn, type Transport } from '../vendor/shufersal-cart/src/shufersal/transport.js';
import type { BmapItem } from './bmap.js';
import { quantityFrom } from './parse.js';

/** Laptop only (DESIGN.md D2). Vercel functions never import this file. */

export const CART_URL = 'https://www.shufersal.co.il/online/he/cart/cartsummary';
export const HOME_PATH = '/online/he/A';

type Log = (message: string) => void;

/**
 * Phase 0 showed Shufersal can answer with a small page that is not the store, without the
 * 403/429 or challenge text the library looks for. The real store page carries a _csrf meta.
 * Anything else is treated as a refusal (DESIGN.md 4.3).
 */
export async function assertStoreAnswers(transport: Transport): Promise<void> {
  const response = await transport.request('GET', HOME_PATH);
  if (response.status !== 200 || !/<meta\s+name="_csrf"/.test(response.text)) {
    throw new BlockedError(`Shufersal answered ${response.status} with a page that is not the store (${response.text.length} bytes).`);
  }
}

/**
 * A signed-in session without ever showing a window (DESIGN.md D11):
 *  1. the saved session, refreshed by each run;
 *  2. otherwise the laptop's Chrome login profile, started hidden.
 * Null when both are signed out. A refusal (BlockedError) is passed on, never retried.
 */
export async function connectQuietly(config: ShoppingConfig, log: Log): Promise<HttpSession | null> {
  await assertStoreAnswers(new HttpSession(new CookieJar(), path.join(os.tmpdir(), 'grocery-autopilot-anonymous.json')));

  const saved = await savedSession(config, log);
  if (saved) return saved;

  log('The saved session has expired. Trying the Chrome login profile, hidden.');
  const browser = new ShufersalSession(config, log);
  let cookies;
  try {
    if (!(await browser.openHiddenIfSignedIn())) {
      log('The Chrome login profile is signed out too.');
      return null;
    }
    cookies = await browser.exportCookies();
  } finally {
    await browser.close();
  }
  const cookieFile = path.resolve(process.cwd(), config.cookieFile);
  const jar = new CookieJar(cookies);
  const http = new HttpSession(jar, cookieFile);
  if (!(await probeSignedIn(http))) return null;
  jar.save(cookieFile);
  log('Got a fresh session from the Chrome login profile.');
  return http;
}

/** DESIGN.md 4.4: the last 4 orders are what "your past orders" means. */
export const PAST_ORDERS = 4;

export type CartPort = {
  fill(items: ListItem[], choices: Choices): Promise<FillResult>;
  /** Product codes bought in the last PAST_ORDERS orders. */
  pastProducts(): Promise<Set<string>>;
  /** Product code -> quantity, read from the cart now. */
  cartContents(): Promise<Map<string, number>>;
  /** The site's own "to pay" total. */
  total(): Promise<number | null>;
  /** Saves the refreshed session for next week. */
  close(): Promise<void>;
};

export function cartPort(http: HttpSession, delayMs: number): CartPort {
  const client = new ShufersalClient(http);
  return {
    fill: (items, choices) => fillCart(client, items, { dryRun: false, delayMs, pause: (ms) => http.pause(ms), choices }),
    cartContents: () => client.cart(),
    pastProducts: async () => {
      const codes = new Set<string>();
      for (const order of (await client.orders()).slice(0, PAST_ORDERS)) {
        await http.pause(delayMs);
        for (const item of await client.orderItems(order.code)) codes.add(item.code);
      }
      return codes;
    },
    total: async () => (await client.cartSummary()).toPay,
    close: () => http.close(),
  };
}

/**
 * Buy Me a Pie items -> cart lines. Line numbers are positions in `items` (1-based), so each
 * outcome can be traced back to its list item. Amount: a plain whole number is the quantity,
 * anything else ("1 ק"ג", "גדול") goes into the note and the quantity is 1.
 */
export function toListItems(items: BmapItem[]): { lines: ListItem[]; unreadable: Array<{ item: BmapItem; reason: string }> } {
  const lines: ListItem[] = [];
  const unreadable: Array<{ item: BmapItem; reason: string }> = [];
  items.forEach((item, index) => {
    const parsed = parseList(item.title.replace(/\r?\n/g, ' '));
    const first = parsed.items[0];
    if (!first) {
      unreadable.push({ item, reason: parsed.errors[0]?.reason ?? 'no product text' });
      return;
    }
    const { quantity, note } = quantityFrom(item.amount);
    lines.push({
      ...first,
      line: index + 1,
      // An explicit "x2" in the title wins over the amount field.
      quantity: first.quantity > 1 ? first.quantity : quantity,
      ...(note ? { note } : {}),
    });
  });
  return { lines, unreadable };
}
