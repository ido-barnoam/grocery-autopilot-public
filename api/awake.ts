import { bearerMatches, errorText, json, notFound } from '../lib/auth.js';
import { pingDb } from '../lib/db.js';

/**
 * GET /api/awake, once a day from Vercel Cron (vercel.json), with "Authorization: Bearer CRON_SECRET".
 * Supabase pauses a free project after about a week without activity, and this app uses its
 * database only about once a week. One small read a day keeps it running. Changes nothing.
 */
export async function GET(request: Request): Promise<Response> {
  if (!bearerMatches(request, process.env['CRON_SECRET'])) return notFound();
  try {
    await pingDb();
    return json({ ok: true });
  } catch (error) {
    console.error('[awake] failed', errorText(error));
    return json({ ok: false }, 502);
  }
}
