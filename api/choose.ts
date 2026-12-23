import { errorText, notFound } from '../lib/auth.js';
import { forgetChoice, getChoice, getRun, saveChoice, type StoredChoice } from '../lib/db.js';
import { escapeHtml, productFromSku } from '../lib/parse.js';
import { chooseSigOk } from '../lib/sign.js';

/**
 * /api/choose?run=<runId>&ref=<line>&sig=<signature> (DESIGN.md 4.4, Phase 2).
 * Opened from the summary email. GET shows the item and its options and changes nothing (mail
 * apps open links to preview them). POST remembers the pick, a מק"ט you entered, or forgets the
 * remembered one.
 * Vercel never contacts Shufersal (D9): this week, you add the pick in the Shufersal app; from
 * next week the weekly fill adds it by itself. An entered מק"ט is saved as a number only; the
 * next fill finds the product and saves its name.
 */

/** The parts of a saved run report this page reads (lib/fill-run.ts writes them). */
type Candidate = { code: string; sku: string | null; name: string; unit: string | null; price: string | null; byWeight?: true };
type Line = { text: string; query?: string; key?: string; candidates?: Candidate[] };

type Target = { run: string; ref: number; sig: string; line: Line & { key: string } };

async function target(params: URLSearchParams): Promise<Target | null> {
  const run = params.get('run') ?? '';
  const ref = Number(params.get('ref'));
  const sig = params.get('sig') ?? '';
  if (!run || !Number.isInteger(ref) || ref < 0) return null;
  if (!chooseSigOk(process.env['CHOOSE_SECRET'], run, ref, sig)) return null;
  const report = await getRun(run);
  const lines = Array.isArray(report?.['lines']) ? (report['lines'] as Line[]) : [];
  const line = lines[ref];
  if (!line?.key) return null;
  return { run, ref, sig, line: { ...line, key: line.key } };
}

export async function GET(request: Request): Promise<Response> {
  try {
    const t = await target(new URL(request.url).searchParams);
    if (!t) return notFound();
    return page(t, await getChoice(t.line.key));
  } catch (error) {
    console.error('[choose] GET failed', errorText(error));
    return message(['Could not open this item right now. Try again in a minute.'], 502);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const form = new URLSearchParams(await request.text());
    const t = await target(form);
    if (!t) return notFound();
    const base = { query: t.line.query ?? t.line.text, savedAt: new Date().toISOString() };

    if (form.get('action') === 'forget') {
      await forgetChoice(t.line.key);
      console.log('[choose]', JSON.stringify({ forgot: true }));
      return message([`Forgotten. Next time "${t.line.text}" is on the list, the email asks you again.`]);
    }

    if (form.has('sku')) {
      const product = productFromSku(form.get('sku') ?? '');
      if (!product) return message(['That is not a מק"ט. It is a number only, for example 7296073746362.', HOW], 400);
      const choice: StoredChoice = { ...product, name: `מק"ט ${product.sku}`, ...base, source: 'sku', unconfirmed: true };
      await saveChoice(t.line.key, choice);
      console.log('[choose]', JSON.stringify({ saved: true, sku: true }));
      return message([
        `Saved: "${t.line.text}" means מק"ט ${product.sku}.`,
        "This page can't reach Shufersal, so the next fill looks up the product and writes its name in the email.",
        'This week: add it in the Shufersal app yourself.',
        'From next week, the weekly fill puts it in the cart by itself.',
      ]);
    }

    const pick = t.line.candidates?.[Number(form.get('pick'))];
    if (!pick?.sku || pick.byWeight) return message(['That option is not on this page any more. Go back and choose again.'], 400);
    const choice: StoredChoice = { code: pick.code, sku: pick.sku, name: pick.name, ...base, source: 'picked' };
    await saveChoice(t.line.key, choice);
    console.log('[choose]', JSON.stringify({ saved: true }));
    return message([
      `Saved: "${t.line.text}" means ${pick.name}.`,
      'This week: add it in the Shufersal app yourself.',
      'From next week, the weekly fill puts it in the cart by itself.',
    ]);
  } catch (error) {
    console.error('[choose] POST failed', errorText(error));
    return message(['Could not save this right now. Try again in a minute.'], 502);
  }
}

const GREEN = '#0a7d32';
/** Where to find a מק"ט: a product opens in a pop-up, and the number is in its details. */
const HOW = 'Where to find it: on shufersal.co.il, click the product, scroll down to על המוצר, and copy the number next to מק"ט.';
const STYLE = `body{font-family:Arial,sans-serif;max-width:32rem;margin:1.5rem auto;padding:0 1rem;line-height:1.4}
button{display:block;width:100%;text-align:right;font-size:1rem;padding:.8rem;margin:.5rem 0;border:1px solid #888;border-radius:8px;background:#fff;color:#000;cursor:pointer;transition:background .1s,border-color .1s,box-shadow .1s}
button:hover,button:focus-visible{border-color:${GREEN};background:#eef8f1;box-shadow:0 0 0 2px ${GREEN}33;outline:none}
button:active{background:#d6efdf}
.opt{display:flex;justify-content:space-between;align-items:center;gap:.75rem}
.hint{color:${GREEN};font-weight:bold;font-size:.9rem;white-space:nowrap;visibility:hidden}
.opt:hover .hint,.opt:focus-visible .hint{visibility:visible}
@media (hover:none){.hint{visibility:visible}}
button.now{border:2px solid ${GREEN};background:#eef8f1}
button.now .hint{visibility:visible}
button.quiet{font-size:.9rem;color:#555;border-style:dashed}
button.save{text-align:center;background:${GREEN};color:#fff;border-color:${GREEN}}
button.save:hover,button.save:focus-visible{background:#086528}
input.sku{box-sizing:border-box;width:100%;font-size:1.1rem;padding:.7rem;border:1px solid #888;border-radius:8px;direction:ltr;letter-spacing:.03em}
input.sku:hover,input.sku:focus{border-color:${GREEN};outline:none;box-shadow:0 0 0 2px ${GREEN}33}
.how{background:#fff8d6;border:1px solid #e5cf6a;border-radius:8px;padding:.6rem .75rem;margin:.4rem 0 .6rem}
.box{margin-top:1.25rem}
.small{color:#555;font-size:.9rem}`;

function shell(body: string, status = 200): Response {
  const html = `<!doctype html><html dir="rtl" lang="he"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Choose a product</title><style>${STYLE}</style><body>${body}</body></html>`;
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

function message(lines: string[], status = 200): Response {
  return shell(lines.map((l) => `<p dir="auto">${escapeHtml(l)}</p>`).join(''), status);
}

const SOURCE: Record<StoredChoice['source'], string> = {
  picked: 'your choice',
  sku: 'מק"ט you entered',
  'past-orders': 'from your past orders',
};

function page(t: Target, current: StoredChoice | null): Response {
  const hidden = `<input type="hidden" name="run" value="${escapeHtml(t.run)}"><input type="hidden" name="ref" value="${t.ref}"><input type="hidden" name="sig" value="${escapeHtml(t.sig)}">`;
  // Indexes are positions in the report's list, so a POST can find the same option again.
  const all = (t.line.candidates ?? []).map((c, i) => ({ c, i }));
  const options = all.filter(({ c }) => c.sku && !c.byWeight);
  const weighed = all.filter(({ c }) => c.byWeight);
  const buttons = options
    .map(({ c, i }) => {
      const label = [c.name, c.unit, c.price].filter(Boolean).join(' · ');
      const isNow = current?.code === c.code;
      return `<form method="post">${hidden}<input type="hidden" name="pick" value="${i}"><button class="opt${isNow ? ' now' : ''}"><span>${escapeHtml(label)}</span><span class="hint">${isNow ? 'Chosen ✓' : 'Choose this ←'}</span></button></form>`;
    })
    .join('');
  const now = current
    ? `<p dir="auto">Remembered now: <b>${escapeHtml(current.name)}</b> <span class="small">(${SOURCE[current.source] ?? 'your choice'}${current.unconfirmed ? ', checked at the next fill' : ''})</span></p>`
    : '';
  const forget = current
    ? `<form method="post">${hidden}<input type="hidden" name="action" value="forget"><button class="quiet">None of these: forget it, ask me next time</button></form>`
    : '';
  // The how-to is always shown, and again as the box's tooltip on hover.
  const entry = `<form method="post" class="box">${hidden}<p dir="auto"><b>${options.length ? 'Not here? Enter' : 'Enter'} the product's מק"ט:</b></p><p dir="auto" class="how">${escapeHtml(HOW)}</p><input class="sku" type="text" inputmode="numeric" name="sku" required placeholder="e.g. 7296073746362" autocomplete="off" title="${escapeHtml(HOW)}"><button class="save">Save this product</button></form>`;
  return shell(
    [
      `<h2>${escapeHtml(t.line.text)}</h2>`,
      now,
      options.length ? '<p dir="auto">Which product do you mean? Tap one to choose it.</p>' : '',
      buttons,
      weighed.length
        ? `<p dir="auto" class="small">Sold by weight, so the app can't add these. Add them by hand: ${weighed
            .map(({ c }) => escapeHtml([c.name, c.price].filter(Boolean).join(' · ')))
            .join(' | ')}</p>`
        : '',
      entry,
      forget,
      '<p dir="auto" class="small">Your pick is remembered. This week, add it in the Shufersal app. From next week the weekly fill adds it by itself.</p>',
    ].join(''),
  );
}
