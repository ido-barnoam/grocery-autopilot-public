import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (text: string) => createHash('sha256').update(text).digest();

/** False when the expected secret is not configured, so a missing setting never opens a door. */
export function tokenMatches(given: string | null | undefined, expected: string | undefined): boolean {
  if (!given || !expected) return false;
  return timingSafeEqual(digest(given), digest(expected));
}

/** "Authorization: Bearer <secret>", which Vercel Cron sends with CRON_SECRET. */
export function bearerMatches(request: Request, expected: string | undefined): boolean {
  const header = request.headers.get('authorization') ?? '';
  return tokenMatches(header.startsWith('Bearer ') ? header.slice(7) : null, expected);
}

/** Wrong token looks the same as no such page. */
export const notFound = () => new Response('Not found', { status: 404 });

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, null, 2), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
