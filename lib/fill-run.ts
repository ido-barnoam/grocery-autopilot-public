import type { FillResult, Outcome } from '../vendor/shufersal-cart/src/cart/fill.js';
import { choiceKey, Choices } from '../vendor/shufersal-cart/src/list/choices.js';
import type { ListItem } from '../vendor/shufersal-cart/src/list/parse-list.js';
import { BlockedError, SessionError } from '../vendor/shufersal-cart/src/shufersal/transport.js';
import { skuOf, type Candidate } from '../vendor/shufersal-cart/src/shufersal/types.js';
import type { BmapItem } from './bmap.js';
import type { EarlierRun, RunStatus, StoredChoice } from './db.js';
import type { Mail } from './mail.js';
import { buildMail } from './report.js';
import type { CartPort } from './shufersal.js';
import { cutoffClock, fillWindow, israelClock, SCHEDULE, startClock, weekOf } from './time.js';

/** DESIGN.md 4.4. Every outside call is passed in, so the whole run can be tested offline. */

export const MAX_LINES = 100;
const LOCK_MINUTES = 10;

/**
 * scheduled: the weekly job. manual: a fill you start in Terminal.
 * rehearsal: the weekly job started by a one-off launchd job on any day (npm run -s job -- rehearse).
 * Only scheduled runs count as "this week already ran".
 */
export type Mode = 'scheduled' | 'manual' | 'rehearsal';

/** byWeight: sold by weight, which the fill never adds (the library only adds BY_UNIT products). */
export type CandidateReport = { code: string; sku: string | null; name: string; unit: string | null; price: string | null; byWeight?: true };

export type LineReport = {
  text: string;
  /** The product words the search used, and the key a remembered choice is stored under. */
  query?: string;
  key?: string;
  quantity: number;
  note?: string;
  result: Outcome['status'] | 'unreadable';
  product?: string;
  /** remembered: an earlier choice. past-orders: the only option bought in the last 4 orders. */
  via?: 'remembered' | 'past-orders';
  candidates?: CandidateReport[];
  error?: string;
  /** Marked purchased in Buy Me a Pie. */
  marked: boolean;
};

export type RunReport = {
  id: string;
  week: string;
  mode: Mode;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string;
  /** Israel time the run started, e.g. "18:04". */
  clock: string;
  message?: string;
  /** The run stopped because the internet connection dropped (the laptop went back to sleep, Wi-Fi left). The next start time tries again. */
  network?: true;
  lines: LineReport[];
  /** Lines over MAX_LINES, left for next time. */
  leftOut: number;
  total: number | null;
  errors: string[];
  mailError?: string;
};

export type FillDeps = {
  mode: Mode;
  now(): Date;
  log(message: string): void;
  /** True once the internet answers (the laptop may have just woken). */
  waitForNetwork(): Promise<boolean>;
  /** This week's scheduled runs (manual runs do not count). */
  runsForWeek(week: string): Promise<EarlierRun[]>;
  saveRun(report: RunReport): Promise<void>;
  takeLock(minutes: number): Promise<boolean>;
  releaseLock(): Promise<void>;
  /** Null when signed out even after the hidden re-login. */
  connectShufersal(): Promise<CartPort | null>;
  unpurchased(): Promise<BmapItem[]>;
  /** Remembered choices, by choice key. */
  loadChoices(): Promise<Record<string, StoredChoice>>;
  saveChoice(key: string, choice: StoredChoice): Promise<void>;
  markPurchased(item: BmapItem): Promise<void>;
  toListItems(items: BmapItem[]): { lines: ListItem[]; unreadable: Array<{ item: BmapItem; reason: string }> };
  sendMail(mail: Mail): Promise<void>;
};

const MARKED: ReadonlyArray<Outcome['status']> = ['added', 'already-in-cart', 'duplicate'];
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The laptop lost the internet in the middle of a run: Node's "fetch failed", a reset or timed-out
 * connection, a name that would not resolve. Not a refusal by Shufersal (BlockedError) and not a
 * failed login, which are never retried (CLAUDE.md).
 */
const NETWORK_CODES = /\b(ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETDOWN|ENETUNREACH|EHOSTUNREACH|EHOSTDOWN|EPIPE|UND_ERR_[A-Z_]+)\b/;
const NETWORK_TEXT = /fetch failed|socket hang up|network is down|getaddrinfo|operation was aborted|aborted due to timeout|other side closed/i;

export function isNetworkError(error: unknown): boolean {
  if (error instanceof SessionError) return false;
  for (let e: unknown = error, depth = 0; e && depth < 4; depth++) {
    const err = e as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown };
    if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
    if (typeof err.code === 'string' && NETWORK_CODES.test(err.code)) return true;
    const text = typeof err.message === 'string' ? err.message : typeof e === 'string' ? e : '';
    if (NETWORK_TEXT.test(text) || NETWORK_CODES.test(text)) return true;
    e = err.cause;
  }
  return false;
}

/** Thrown when a line failed because the connection dropped, so the whole run is retried rather than reported line by line. */
class ConnectionLost extends Error {}

function productName(o: Outcome): string | undefined {
  if ('product' in o && o.product.name) return o.product.name;
  if (o.status === 'already-in-cart') return o.name;
  return undefined;
}

const byWeight = (c: Candidate) => Boolean(c.sellingMethod && c.sellingMethod !== 'BY_UNIT');

const candidateReport = (c: Candidate): CandidateReport => ({
  code: c.code,
  sku: c.sku ?? skuOf(c.code),
  name: c.name,
  unit: c.unitDescription,
  price: c.priceText,
  ...(byWeight(c) ? { byWeight: true as const } : {}),
});

export function lineReport(o: Outcome, marked: boolean, pastOrder?: Candidate[]): LineReport {
  const via = 'via' in o && o.via === 'remembered' ? (pastOrder ? 'past-orders' : 'remembered') : undefined;
  const candidates = 'candidates' in o ? o.candidates : pastOrder;
  return {
    text: o.item.raw,
    query: o.item.query,
    key: choiceKey(o.item.query),
    quantity: o.item.quantity,
    ...(o.item.note ? { note: o.item.note } : {}),
    result: o.status,
    ...(productName(o) ? { product: productName(o) } : {}),
    ...(via ? { via } : {}),
    ...(candidates ? { candidates: candidates.map(candidateReport) } : {}),
    ...(o.status === 'error' ? { error: o.message } : {}),
    marked,
  };
}

/** Returns the report, or null when the run had nothing to do (already ran, too early, no network). */
export async function fillRun(deps: FillDeps): Promise<RunReport | null> {
  const started = deps.now();
  const week = weekOf(started);
  const window = fillWindow(started);
  const report: RunReport = {
    id: `${week}_${started.toISOString().replace(/[:.]/g, '-')}`,
    week,
    mode: deps.mode,
    status: 'error',
    startedAt: started.toISOString(),
    clock: israelClock(started),
    lines: [],
    leftOut: 0,
    total: null,
    errors: [],
  };

  if (!(await deps.waitForNetwork())) {
    deps.log('No internet connection. Nothing was done.');
    return null;
  }

  if (deps.mode === 'scheduled') {
    const earlier = await deps.runsForWeek(week);
    // A run that lost the internet connection does not count: the next start time tries again.
    if (earlier.some((r) => !r.network)) {
      deps.log(`This week already has a run (${earlier.map((r) => r.status).join(', ')}). Nothing to do.`);
      return null;
    }
    if (earlier.length > 0) deps.log(`${earlier.length} earlier run(s) this week lost the internet connection. Trying again.`);
    if (window === 'early') {
      deps.log(`It is ${SCHEDULE.day} before ${startClock()}. Nothing to do.`);
      return null;
    }
    if (window === 'late') {
      report.status = 'skipped';
      report.message = `The laptop was asleep or off at ${startClock()} on ${SCHEDULE.day} and only ran this at ${report.clock}, after the ${cutoffClock()} cutoff.`;
      return finish(deps, report);
    }
  }

  if (!(await deps.takeLock(LOCK_MINUTES))) {
    deps.log('Another fill is running. Nothing was done.');
    return null;
  }

  let port: CartPort | null = null;
  try {
    port = await deps.connectShufersal();
    if (!port) {
      report.status = 'login-expired';
      return await finish(deps, report);
    }

    const all = await deps.unpurchased();
    if (all.length === 0) {
      report.status = 'empty';
      return await finish(deps, report);
    }
    const items = all.slice(0, MAX_LINES);
    report.leftOut = all.length - items.length;

    const { lines, unreadable } = deps.toListItems(items);
    for (const u of unreadable) {
      report.lines.push({ text: u.item.title, quantity: 1, result: 'unreadable', error: u.reason, marked: false });
    }

    const choices = await deps.loadChoices();
    deps.log(`Filling ${lines.length} lines (${Object.keys(choices).length} remembered choices).`);
    const result: FillResult = await port.fill(lines, Choices.fromRecord(choices));
    // The library reports a failed search as a line error and carries on. When the connection dropped,
    // stop here instead: nothing is marked, and the retry finds what did reach the cart as already in it.
    const dropped = result.outcomes.find((o) => o.status === 'error' && isNetworkError(o.message));
    if (dropped && dropped.status === 'error') throw new ConnectionLost(dropped.message);
    if (result.stoppedEarly) {
      report.status = 'error';
      report.message = `The run stopped part-way: ${result.stoppedEarly}`;
    }

    if (!result.stoppedEarly) await confirmUnverified(deps, port, result, report, 'on the list');
    const fromPastOrders = result.stoppedEarly ? new Map<number, Candidate[]>() : await usePastOrders(deps, port, result, choices, report);

    for (const o of result.outcomes) {
      let marked = false;
      const item = items[o.item.line - 1];
      if (item && MARKED.includes(o.status)) {
        try {
          await deps.markPurchased(item);
          marked = true;
        } catch (error) {
          report.errors.push(`Could not mark "${item.title}" as bought in Buy Me a Pie: ${errorText(error)}`);
        }
      }
      report.lines.push(lineReport(o, marked, fromPastOrders.get(o.item.line)));
    }
    await confirmEntered(deps, result, choices, report);

    try {
      report.total = await port.total();
    } catch (error) {
      if (error instanceof BlockedError) throw error;
      report.errors.push(`Could not read the cart total: ${errorText(error)}`);
    }
    if (!result.stoppedEarly) report.status = 'filled';
    return await finish(deps, report);
  } catch (error) {
    report.status = error instanceof BlockedError ? 'blocked' : 'error';
    report.message = errorText(error);
    if (error instanceof ConnectionLost || isNetworkError(error)) report.network = true;
    return await finish(deps, report);
  } finally {
    await port?.close().catch((e: unknown) => deps.log(`Could not save the session: ${errorText(e)}`));
    await deps.releaseLock().catch((e: unknown) => deps.log(`Could not release the lock: ${errorText(e)}`));
  }
}

/**
 * DESIGN.md D8 and 4.4 step 5a: an item with several options, where exactly one
 * of them was bought in the last 4 Shufersal orders, gets that product. It is remembered, added
 * with the same exact lookup as any remembered choice, and listed in the email as "from your past
 * orders" with a link to change it. Two or more past products still ask you. Replaces those
 * outcomes in `result` and returns their original options, by line.
 */
async function usePastOrders(
  deps: FillDeps,
  port: CartPort,
  result: FillResult,
  choices: Record<string, StoredChoice>,
  report: RunReport,
): Promise<Map<number, Candidate[]>> {
  const options = new Map<number, Candidate[]>();
  const ambiguous = result.outcomes.filter((o): o is Outcome & { status: 'ambiguous'; candidates: Candidate[] } => o.status === 'ambiguous');
  if (ambiguous.length === 0) return options;

  let bought: Set<string>;
  try {
    bought = await port.pastProducts();
  } catch (error) {
    if (error instanceof BlockedError) throw error;
    report.errors.push(`Could not read your past Shufersal orders: ${errorText(error)}`);
    return options;
  }

  const picks: ListItem[] = [];
  for (const o of ambiguous) {
    const matches = o.candidates.filter((c) => bought.has(c.code));
    // A product sold by weight is never added automatically, so it is not picked for you either.
    const pick = matches.length === 1 && !byWeight(matches[0]!) ? matches[0] : undefined;
    const key = choiceKey(o.item.query);
    const sku = pick ? (pick.sku ?? skuOf(pick.code)) : null;
    if (!pick || !sku || !key) continue;
    const choice: StoredChoice = { code: pick.code, sku, name: pick.name, query: o.item.query, savedAt: deps.now().toISOString(), source: 'past-orders' };
    try {
      await deps.saveChoice(key, choice);
    } catch (error) {
      report.errors.push(`Could not remember "${pick.name}" for "${o.item.raw}": ${errorText(error)}`);
      continue;
    }
    choices[key] = choice;
    picks.push(o.item);
    options.set(o.item.line, o.candidates);
  }
  if (picks.length === 0) return options;

  deps.log(`Adding ${picks.length} item(s) bought in your past orders.`);
  const second = await port.fill(picks, Choices.fromRecord(choices));
  await confirmUnverified(deps, port, second, report, 'chosen from your past orders');
  for (const o of second.outcomes) {
    const at = result.outcomes.findIndex((r) => r.item.line === o.item.line);
    if (at >= 0) result.outcomes[at] = o;
  }
  if (second.stoppedEarly) {
    report.status = 'error';
    report.message = `The run stopped part-way: ${second.stoppedEarly}`;
    result.stoppedEarly = second.stoppedEarly;
  }
  return options;
}

/**
 * A מק"ט entered on the choose page is saved by its number only (Vercel cannot reach
 * Shufersal, D2). When a fill finds the product, save its real name, so the choose page and the
 * email show it. A number that finds nothing stays unconfirmed; the email shows the error with a
 * Choose link.
 */
async function confirmEntered(deps: FillDeps, result: FillResult, choices: Record<string, StoredChoice>, report: RunReport): Promise<void> {
  for (const o of result.outcomes) {
    const key = choiceKey(o.item.query);
    const choice = key ? choices[key] : undefined;
    const name = productName(o);
    const code = 'product' in o ? o.product.code : o.status === 'already-in-cart' ? o.code : undefined;
    if (!choice?.unconfirmed || !name || code !== choice.code) continue;
    const { unconfirmed: _, ...rest } = choice;
    try {
      await deps.saveChoice(key, { ...rest, name });
      deps.log(`Found מק"ט ${choice.sku} for "${o.item.raw}": ${name}.`);
    } catch (error) {
      report.errors.push(`Could not save the name of "${name}" for "${o.item.raw}": ${errorText(error)}`);
    }
  }
}

/**
 * The site's answer to the bulk add normally lists every product added. When it does not
 * (2026-11-19: four products picked from past orders came back unconfirmed and were not in the
 * cart), read the cart once more before calling them unconfirmed. Only reads; never adds again.
 */
async function confirmUnverified(deps: FillDeps, port: CartPort, result: FillResult, report: RunReport, what: string): Promise<void> {
  const unverified = result.outcomes.filter((o): o is Outcome & { status: 'unverified' } => o.status === 'unverified');
  if (unverified.length === 0) return;
  let cart: Map<string, number>;
  try {
    cart = await port.cartContents();
  } catch (error) {
    if (error instanceof BlockedError) throw error;
    report.errors.push(`Could not read the cart again to check ${unverified.length} product(s): ${errorText(error)}`);
    return;
  }
  const missing: string[] = [];
  for (const o of unverified) {
    const cartQty = cart.get(o.code);
    if (cartQty === undefined) {
      missing.push(o.item.raw);
      continue;
    }
    result.outcomes[result.outcomes.indexOf(o)] = { status: 'added', item: o.item, product: { code: o.code }, cartQty, via: 'remembered' };
  }
  deps.log(`Checked ${unverified.length} unconfirmed product(s) in the cart again: ${unverified.length - missing.length} there, ${missing.length} missing. The cart has ${cart.size} products.`);
  if (missing.length) {
    report.errors.push(
      `Shufersal did not take ${missing.length} product(s) ${what}: ${missing.join(', ')}. They stay on the list, and the next fill tries them again.`,
    );
  }
}

/** Saves the report, then emails it. A failed email is noted in the saved report. */
async function finish(deps: FillDeps, report: RunReport): Promise<RunReport> {
  report.finishedAt = deps.now().toISOString();
  deps.log(`Result: ${report.status}${report.message ? ` - ${report.message}` : ''}`);
  try {
    await deps.saveRun(report);
  } catch (error) {
    report.errors.push(`Could not save the run report: ${errorText(error)}`);
  }
  try {
    await deps.sendMail(buildMail(report));
    deps.log('Email sent.');
  } catch (error) {
    report.mailError = errorText(error);
    deps.log(`Email not sent: ${report.mailError}`);
    await deps.saveRun(report).catch(() => {});
  }
  return report;
}
