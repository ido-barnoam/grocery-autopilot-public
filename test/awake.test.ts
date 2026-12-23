import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ pings: 0, fails: false }));
vi.mock('../lib/db.js', () => ({
  pingDb: async () => {
    db.pings++;
    if (db.fails) throw new Error('no database');
  },
}));

const { GET } = await import('../api/awake.js');
const call = (secret?: string) => GET(new Request('https://x/api/awake', secret ? { headers: { authorization: `Bearer ${secret}` } } : {}));

beforeEach(() => {
  db.pings = 0;
  db.fails = false;
  vi.stubEnv('CRON_SECRET', 'cron');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('/api/awake', () => {
  it('needs the cron secret, and refuses everyone when it is not set', async () => {
    expect((await call()).status).toBe(404);
    expect((await call('wrong')).status).toBe(404);
    vi.stubEnv('CRON_SECRET', '');
    expect((await call('cron')).status).toBe(404);
    expect(db.pings).toBe(0);
  });
  it('reads the database once, and says when that fails', async () => {
    expect((await call('cron')).status).toBe(200);
    expect(db.pings).toBe(1);
    db.fails = true;
    expect((await call('cron')).status).toBe(502);
  });
});
