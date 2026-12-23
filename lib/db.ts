import postgres from 'postgres';

/**
 * Supabase Postgres (DESIGN.md D5). This app has its own schema, grocery, and logs in as grocery_app, which can use that schema and
 * nothing else (db/grocery-schema.sql).
 */
let client: postgres.Sql | undefined;
let queue: Promise<unknown> = Promise.resolve();

function sql(): postgres.Sql {
  if (client) return client;
  const raw = process.env['GROCERY_DATABASE_URL'];
  if (!raw) throw new Error('GROCERY_DATABASE_URL is not set in secrets.env.');
  // The connection string Supabase shows can carry extra settings Postgres rejects. Keep sslmode only.
  const url = new URL(raw);
  for (const name of [...url.searchParams.keys()]) if (name !== 'sslmode') url.searchParams.delete(name);
  // Supabase refuses unencrypted logins; the transaction pooler does not support prepared statements.
  const ssl = url.searchParams.has('sslmode') ? {} : { ssl: 'require' as const };
  client = postgres(url.toString(), { ...ssl, prepare: false, max: 1, connect_timeout: 10, idle_timeout: 20 });
  return client;
}

/** One query at a time: the transaction pooler can mix up the results of queries sent together. */
function query<T extends object>(text: string, params: string[]): Promise<T[]> {
  const run = queue.then(() => sql().unsafe<T[]>(text, params));
  queue = run.catch(() => {});
  return run;
}

/** One small read, so Supabase sees activity (api/awake.ts). */
export async function pingDb(): Promise<void> {
  await query('select count(*) from grocery.kv', []);
}

export async function closeDb(): Promise<void> {
  await queue;
  await client?.end({ timeout: 5 });
  client = undefined;
}

/** Postgres jsonb refuses \u0000 and lone surrogates, which scraped text can contain. */
const UNSTORABLE = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
export function storableJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => (typeof v === 'string' ? v.replace(UNSTORABLE, '') : v));
}

export type RunStatus = 'filled' | 'empty' | 'skipped' | 'login-expired' | 'blocked' | 'error';

export async function saveRun(id: string, report: { week: string; status: RunStatus } & Record<string, unknown>): Promise<void> {
  // The parameter is sent as text and turned into jsonb by Postgres. Typed as jsonb, the driver
  // would encode the already-encoded text a second time and store one long string.
  await query(
    'insert into grocery.runs (id, report) values ($1, ($2::text)::jsonb) on conflict (id) do update set report = excluded.report',
    [id, storableJson(report)],
  );
}

/**
 * Statuses of this week's scheduled runs, oldest first. Manual runs do not count, so a manual
 * fill earlier on the fill day does not stop the weekly run.
 */
/** A scheduled run this week. network: it stopped because the internet connection dropped. */
export type EarlierRun = { status: RunStatus; network: boolean };

export async function runsForWeek(week: string): Promise<EarlierRun[]> {
  const rows = await query<{ status: RunStatus; network: boolean | null }>(
    "select report->>'status' as status, (report->>'network')::boolean as network from grocery.runs where report->>'week' = $1 and report->>'mode' = 'scheduled' order by started_at",
    [week],
  );
  return rows.map((r) => ({ status: r.status, network: r.network === true }));
}

/** One statement: insert the lock, or take over one whose time has run out. True when taken. */
export async function takeLock(name: string, minutes: number): Promise<boolean> {
  const rows = await query<{ name: string }>(
    `insert into grocery.locks (name, expires_at) values ($1, now() + make_interval(mins => $2::int))
     on conflict (name) do update set expires_at = excluded.expires_at where grocery.locks.expires_at < now()
     returning name`,
    [name, String(minutes)],
  );
  return rows.length === 1;
}

export async function releaseLock(name: string): Promise<void> {
  await query('delete from grocery.locks where name = $1', [name]);
}

/**
 * Remembered choices (Phase 2): "when the list says X, I mean this product". One row per line in
 * grocery.kv, key "choice:<words of the line, sorted>" (the library's choiceKey). One row each, so
 * a pick on the choose page and the weekly fill never overwrite each other's choices.
 */
export type StoredChoice = {
  /** Product code, e.g. "P_4131074". */
  code: string;
  /** מקט, used for the exact lookup. */
  sku: string;
  name: string;
  /** The list line as written when it was chosen. */
  query: string;
  savedAt: string;
  /**
   * picked: chosen on the choose page. sku: its מק"ט was entered there.
   * past-orders: the only option bought before.
   */
  source: 'picked' | 'sku' | 'past-orders';
  /** Set for an entered מק"ט until a fill finds the product and saves its real name. */
  unconfirmed?: true;
};

const CHOICE = 'choice:';

export async function loadChoices(): Promise<Record<string, StoredChoice>> {
  const rows = await query<{ key: string; value: string }>("select key, value from grocery.kv where key like 'choice:%'", []);
  const out: Record<string, StoredChoice> = {};
  for (const row of rows) {
    try {
      out[row.key.slice(CHOICE.length)] = JSON.parse(row.value) as StoredChoice;
    } catch {
      // An unreadable row is the same as no choice: the line is asked again.
    }
  }
  return out;
}

export async function getChoice(key: string): Promise<StoredChoice | null> {
  const rows = await query<{ value: string }>('select value from grocery.kv where key = $1', [CHOICE + key]);
  try {
    return rows[0] ? (JSON.parse(rows[0].value) as StoredChoice) : null;
  } catch {
    return null;
  }
}

export async function saveChoice(key: string, choice: StoredChoice): Promise<void> {
  if (!key) throw new Error('Cannot remember a choice for an empty line.');
  await query(
    'insert into grocery.kv (key, value, updated_at) values ($1, $2, now()) on conflict (key) do update set value = excluded.value, updated_at = now()',
    [CHOICE + key, storableJson(choice)],
  );
}

export async function forgetChoice(key: string): Promise<void> {
  await query('delete from grocery.kv where key = $1', [CHOICE + key]);
}

/** One saved run report, for the choose page. */
export async function getRun(id: string): Promise<Record<string, unknown> | null> {
  const rows = await query<{ report: Record<string, unknown> }>('select report from grocery.runs where id = $1', [id]);
  return rows[0]?.report ?? null;
}
