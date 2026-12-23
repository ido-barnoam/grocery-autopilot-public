import path from 'node:path';

import type { LineReport, RunReport } from './fill-run.js';
import type { Mail } from './mail.js';
import { escapeHtml } from './parse.js';
import { chooseUrl } from './sign.js';
import { lastSlot, nextSlot, SCHEDULE } from './time.js';

/** The summary and error emails (DESIGN.md 4.5). Every subject starts "Shufersal cart", which Claude Duet looks for. */

const CART_URL = 'https://www.shufersal.co.il/online/he/cart/cartsummary';
/** This project's folder on the laptop, ready to paste after "cd". Quoted when it has spaces or other special characters. */
const FOLDER = path.resolve(import.meta.dirname, '..');
const PROJECT = /^[\w./-]+$/.test(FOLDER) ? FOLDER : `'${FOLDER.replaceAll("'", `'\\''`)}'`;
const NOTHING_ORDERED = 'Nothing was ordered or paid. You check the cart, pick a delivery slot and pay in the Shufersal app.';

/** A line of the email, with an optional link (choose, or change a remembered product). */
type Line = { text: string; link?: { label: string; url: string } };
type Section = { title: string; lines: Line[] };

/** Where choose links point and how they are signed. Without them the email has no links (tests). */
export type Links = { appUrl: string; secret: string } | null;

export function linksFromEnv(): Links {
  const appUrl = process.env['APP_URL'];
  const secret = process.env['CHOOSE_SECRET'];
  return appUrl && secret ? { appUrl, secret } : null;
}

const qty = (l: LineReport) => (l.quantity > 1 ? ` x${l.quantity}` : '');
const withNote = (l: LineReport) => (l.note ? ` (${l.note})` : '');
const options = (l: LineReport) =>
  (l.candidates ?? []).slice(0, 3).map((c) => [c.name, c.price, c.byWeight ? 'by weight' : null].filter(Boolean).join(' · '));
const VIA: Record<NonNullable<LineReport['via']>, string> = {
  remembered: '  (your earlier choice)',
  'past-orders': '  (from your past orders)',
};

export function sections(report: RunReport, links: Links = null): Section[] {
  const indexed = report.lines.map((line, ref) => ({ line, ref }));
  const of = (...results: LineReport['result'][]) => indexed.filter((x) => results.includes(x.line.result));
  const link = (ref: number, label: string) => (links && report.id ? { link: { label, url: chooseUrl(links.appUrl, links.secret, report.id, ref) } } : {});
  const plain = (text: string): Line => ({ text });
  const out: Section[] = [];
  const push = (title: string, lines: Line[]) => lines.length && out.push({ title: `${title} (${lines.length})`, lines });

  push(
    'Added to cart',
    of('added').map(({ line: l, ref }) => ({
      text: `${l.product ?? l.text}${qty(l)}  ← ${l.text}${withNote(l)}${l.via ? VIA[l.via] : ''}`,
      ...(l.via && l.key ? link(ref, 'Change') : {}),
    })),
  );
  push('Already in the cart', of('already-in-cart', 'duplicate').map(({ line: l }) => plain(`${l.product ?? l.text}  ← ${l.text}`)));
  push(
    'Needs your choice (still on the list)',
    of('ambiguous').map(({ line: l, ref }) => ({
      text: `${l.text}${qty(l)}${withNote(l)}: ${options(l).join(' | ') || 'no options'}`,
      ...(l.key && l.candidates?.length ? link(ref, 'Choose') : {}),
    })),
  );
  push(
    'Add these by hand (still on the list)',
    [
      // A Choose link here opens the page where you can enter the product's מק"ט for the line.
      ...of('not-found').map(({ line: l, ref }) => ({ text: `${l.text}: not found`, ...(l.key ? link(ref, 'Choose') : {}) })),
      ...of('out-of-stock').map(({ line: l, ref }) => ({
        text: `${l.text}: out of stock${options(l).length ? ` (${options(l).join(' | ')})` : ''}`,
        ...(l.key ? link(ref, 'Choose') : {}),
      })),
      ...of('by-weight').map(({ line: l, ref }) => ({ text: `${l.text}: sold by weight (${l.product ?? ''})`, ...(l.key ? link(ref, 'Choose') : {}) })),
      ...of('unverified').map(({ line: l }) => plain(`${l.text}: sent to the cart but not confirmed, check it`)),
      ...of('error').map(({ line: l, ref }) => ({ text: `${l.text}: ${l.error ?? 'not added'}`, ...(l.key ? link(ref, 'Choose') : {}) })),
      ...of('unreadable', 'would-add').map(({ line: l }) => plain(`${l.text}: ${l.error ?? 'not added'}`)),
    ],
  );
  return out;
}

function subject(report: RunReport): string {
  const added = report.lines.filter((l) => l.result === 'added').length;
  const needYou = report.lines.filter((l) => !l.marked).length;
  switch (report.status) {
    case 'filled':
      return `Shufersal cart ready: ${added} added, ${needYou} need you`;
    case 'empty':
      return 'Shufersal cart: the list is empty';
    case 'skipped':
      return 'Shufersal cart: skipped this week';
    case 'login-expired':
      return 'Shufersal cart: log in again';
    case 'blocked':
      return 'Shufersal cart: Shufersal refused the connection';
    case 'error':
      return report.network ? 'Shufersal cart: the laptop lost the internet connection' : 'Shufersal cart: something went wrong';
  }
}

const RUN_NAME: Record<RunReport['mode'], string> = {
  scheduled: `The ${SCHEDULE.day} fill`,
  manual: 'The manual fill',
  rehearsal: `The rehearsal of the ${SCHEDULE.day} fill`,
};

function intro(report: RunReport): string[] {
  const name = RUN_NAME[report.mode];
  switch (report.status) {
    case 'filled':
      return [`${name} ran at ${report.clock}.`];
    case 'empty':
      return [`${name} ran at ${report.clock}, but the Buy Me a Pie list has nothing left to buy. The cart was not touched.`];
    case 'skipped':
      return [report.message ?? 'The fill was skipped.', 'The cart was not touched. Order by hand this week.'];
    case 'login-expired':
      return [
        'The Shufersal login on the laptop has expired, and the background re-login did not work. The cart was not touched.',
        'To fill the cart now, open Terminal on the laptop and run these two commands, one after the other. The first opens Chrome for you to log in:',
        `cd ${PROJECT} && npm run -s login`,
        `cd ${PROJECT} && npm run -s fill -- --manual`,
      ];
    case 'blocked':
      return [
        `Shufersal refused the connection: ${report.message ?? ''}`,
        'Do not run the fill again. Tell Claude, and decide together what to do. Order by hand this week.',
      ];
    case 'error': {
      if (!report.network) return [`The fill did not finish: ${report.message ?? 'unknown error'}`, 'Check the cart before you order.'];
      const next = report.mode === 'scheduled' ? nextSlot(new Date(report.finishedAt ?? report.startedAt)) : null;
      return [
        `${name} started at ${report.clock} and stopped because the internet connection dropped (${report.message ?? 'no answer'}). The laptop most likely went back to sleep in the middle of the run.`,
        next
          ? `It tries again by itself at ${next}, and every half hour after that until ${lastSlot()}, whenever the laptop is awake. You do not have to do anything.`
          : 'It does not try again by itself.',
        next ? 'To fill the cart now instead, open the laptop, keep the lid open, open Terminal and run:' : 'To fill the cart, open the laptop, keep the lid open, open Terminal and run:',
        `cd ${PROJECT} && npm run -s fill -- --manual`,
        'Wait until it says "Done." Products that already reached the cart are not added twice.',
      ];
    }
  }
}

function footer(report: RunReport): string[] {
  const lines: string[] = [];
  if (report.status === 'filled' || report.lines.length) {
    lines.push(`Cart total: ${report.total === null ? 'could not be read, see the cart' : `₪${report.total.toFixed(2)}`} (as Shufersal shows it)`);
    lines.push(`Cart: ${CART_URL}`);
  }
  if (report.leftOut > 0) lines.push(`The list had more than 100 items. ${report.leftOut} were left for next time.`);
  for (const e of report.errors) lines.push(`Note: ${e}`);
  lines.push(NOTHING_ORDERED);
  return lines;
}

export function buildMail(report: RunReport, links: Links = linksFromEnv()): Mail {
  const parts = sections(report, links);
  const chooseNote = parts.some((s) => s.lines.some((l) => l.link?.label === 'Choose'))
    ? ['A product you choose is remembered: from next week it goes into the cart by itself. This week, add it in the Shufersal app. If the right product is not offered, enter its מק"ט on the Choose page.', '']
    : [];
  const text = [
    ...intro(report),
    '',
    ...parts.flatMap((s) => [s.title, ...s.lines.map((l) => `- ${l.text}${l.link ? `\n  ${l.link.label}: ${l.link.url}` : ''}`), '']),
    ...chooseNote,
    ...footer(report),
  ].join('\n');

  const p = (s: string) => `<p>${escapeHtml(s)}</p>`;
  const html = [
    '<!doctype html><html dir="rtl" lang="he"><meta charset="utf-8"><body style="font-family:Arial,sans-serif">',
    ...intro(report).map((s) => (s.startsWith('cd ') ? `<pre dir="ltr">${escapeHtml(s)}</pre>` : p(s))),
    ...parts.map(
      (s) =>
        `<h3>${escapeHtml(s.title)}</h3><ul>${s.lines
          .map((l) => `<li>${escapeHtml(l.text)}${l.link ? ` <a href="${escapeHtml(l.link.url)}">${escapeHtml(l.link.label)}</a>` : ''}</li>`)
          .join('')}</ul>`,
    ),
    ...chooseNote.filter(Boolean).map(p),
    ...footer(report).map((s) => (s.startsWith('Cart: ') ? `<p><a href="${CART_URL}">Open the Shufersal cart</a></p>` : p(s))),
    '</body></html>',
  ].join('\n');

  return { subject: subject(report), text, html };
}
