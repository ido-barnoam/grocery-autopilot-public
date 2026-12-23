import path from 'node:path';

import { BmapClient } from '../lib/bmap.js';
import { closeDb, loadChoices, releaseLock, runsForWeek, saveChoice, saveRun, takeLock } from '../lib/db.js';
import { fillRun, isNetworkError, type FillDeps, type Mode, type RunReport } from '../lib/fill-run.js';
import { sendMail } from '../lib/mail.js';
import { buildMail } from '../lib/report.js';
import { cartPort, connectQuietly, PAST_ORDERS, toListItems } from '../lib/shufersal.js';
import { israelClock, SCHEDULE, weekOf } from '../lib/time.js';
import { loadConfig, loadDotEnv } from '../vendor/shufersal-cart/src/config.js';

/**
 * The weekly fill, on the laptop (DESIGN.md 4.4).
 *   npm run -s fill                 what the weekly job runs: only in the window config/schedule.json sets, once a week
 *   npm run -s fill -- --manual     fill now, whatever the day (after a re-login, for example)
 *   npm run -s fill -- --rehearse   what the rehearsal job runs: the weekly fill on any day (npm run -s job -- rehearse)
 *   npm run -s fill -- --check      reads only: secrets, database, Buy Me a Pie, Shufersal login and past orders. Fills nothing, sends nothing.
 */
process.chdir(path.resolve(import.meta.dirname, '..'));
loadDotEnv('secrets.env');

const args = new Set(process.argv.slice(2));
const mode: Mode = args.has('--manual') ? 'manual' : args.has('--rehearse') ? 'rehearsal' : 'scheduled';
const title: Record<Mode, string> = { scheduled: `${SCHEDULE.day} fill`, manual: 'manual fill', rehearsal: `rehearsal of the ${SCHEDULE.day} fill` };
const log = (message: string) => console.log(`${new Date().toISOString()}  ${message}`);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const config = loadConfig();

async function waitForNetwork(): Promise<boolean> {
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      await fetch('https://app.buymeapie.com', { method: 'HEAD', signal: AbortSignal.timeout(8000) });
      return true;
    } catch {
      if (attempt === 0) log('Waiting for the internet connection (up to 2 minutes)...');
      await new Promise((r) => setTimeout(r, 10_000));
    }
  }
  return false;
}

async function check(): Promise<boolean> {
  let ok = true;
  const step = async (name: string, run: () => Promise<string>) => {
    try {
      log(`PASS  ${name}: ${await run()}`);
    } catch (error) {
      ok = false;
      log(`FAIL  ${name}: ${errorText(error)}`);
    }
  };
  await step('secrets.env', async () => {
    const missing = ['BUYMEAPIE_LOGIN', 'BUYMEAPIE_PIN', 'BUYMEAPIE_LIST_NAME', 'GROCERY_DATABASE_URL', 'RESEND_API_KEY', 'MAIL_TO', 'APP_URL', 'CHOOSE_SECRET'].filter(
      (n) => !process.env[n],
    );
    if (missing.length) throw new Error(`missing ${missing.join(', ')}`);
    return 'all names are filled in';
  });
  await step('internet', async () => {
    if (!(await waitForNetwork())) throw new Error('no connection');
    return 'connected';
  });
  await step('database', async () => {
    const runs = (await runsForWeek(weekOf(new Date()))).length;
    return `this week has ${runs} scheduled run(s) so far; ${Object.keys(await loadChoices()).length} remembered choice(s)`;
  });
  await step('Buy Me a Pie', async () => {
    const client = BmapClient.fromEnv();
    const list = await client.householdList();
    return `"${list.name}" has ${(await client.unpurchased(list.id)).length} item(s) to buy`;
  });
  type Session = NonNullable<Awaited<ReturnType<typeof connectQuietly>>>;
  const signedIn: Session[] = [];
  await step('Shufersal login', async () => {
    const http = await connectQuietly(config, log);
    if (!http) throw new Error('signed out. Run: npm run -s login');
    signedIn.push(http);
    return 'signed in, no window needed';
  });
  const session = signedIn[0];
  if (session) {
    await step('Shufersal past orders', async () => {
      const codes = await cartPort(session, config.requestDelayMs).pastProducts();
      return `${codes.size} different products in your last ${PAST_ORDERS} orders`;
    });
    await session.close();
  }
  return ok;
}

async function fill(mode: Mode): Promise<boolean> {
  const bmap = BmapClient.fromEnv();
  let listId: string | null = null;
  const householdList = async () => (listId ??= (await bmap.householdList()).id);

  const deps: FillDeps = {
    mode,
    now: () => new Date(),
    log,
    waitForNetwork,
    runsForWeek,
    saveRun: (report) => saveRun(report.id, report),
    takeLock: (minutes) => takeLock('fill', minutes),
    releaseLock: () => releaseLock('fill'),
    connectShufersal: async () => {
      const http = await connectQuietly(config, log);
      return http ? cartPort(http, config.requestDelayMs) : null;
    },
    unpurchased: async () => bmap.unpurchased(await householdList()),
    loadChoices,
    saveChoice,
    markPurchased: async (item) => {
      await bmap.markPurchased(await householdList(), item);
    },
    toListItems,
    sendMail,
  };
  const report = await fillRun(deps);
  return !report || report.status === 'filled' || report.status === 'empty' || report.status === 'skipped';
}

let ok = false;
try {
  log(`Grocery Autopilot ${args.has('--check') ? 'check' : title[mode]} started.`);
  ok = args.has('--check') ? await check() : await fill(mode);
} catch (error) {
  // Something failed before the run could report it itself (secrets, database). Try to email about it.
  // This report is not saved, so a later start time tries again.
  log(`Stopped: ${errorText(error)}`);
  const now = new Date();
  const report: RunReport = {
    id: 'crash',
    week: weekOf(now),
    mode,
    status: 'error',
    startedAt: now.toISOString(),
    clock: israelClock(now),
    message: errorText(error),
    ...(isNetworkError(error) ? { network: true as const } : {}),
    lines: [],
    leftOut: 0,
    total: null,
    errors: [],
  };
  if (!args.has('--check')) await sendMail(buildMail(report)).catch((e: unknown) => log(`Email not sent: ${errorText(e)}`));
} finally {
  await closeDb().catch(() => {});
  log(args.has('--check') ? `CHECK DONE: ${ok ? 'PASS' : 'FAIL'}` : 'Done.');
}
process.exitCode = ok ? 0 : 1;
