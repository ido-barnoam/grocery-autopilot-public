import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Choose links (DESIGN.md 4.4): /api/choose?run=<runId>&ref=<line>&sig=<signature>. The laptop signs
 * them when it writes the email, and the choose page on Vercel checks them, both with
 * CHOOSE_SECRET. Only links from a real email work, and a link cannot be edited to another line.
 */

export function signChoose(secret: string, run: string, ref: number): string {
  return createHmac('sha256', secret).update(`choose:${run}:${ref}`).digest('hex').slice(0, 32);
}

export function chooseSigOk(secret: string | undefined, run: string, ref: number, sig: string | null): boolean {
  if (!secret || !sig || !/^[0-9a-f]{32}$/.test(sig)) return false;
  const want = Buffer.from(signChoose(secret, run, ref));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

export function chooseUrl(appUrl: string, secret: string, run: string, ref: number): string {
  const url = new URL('/api/choose', appUrl);
  url.searchParams.set('run', run);
  url.searchParams.set('ref', String(ref));
  url.searchParams.set('sig', signChoose(secret, run, ref));
  return url.toString();
}
