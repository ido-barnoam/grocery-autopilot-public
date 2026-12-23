import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * secrets.env: everything the laptop needs. Created once; never overwritten; values never printed.
 * vercel.env: only what Vercel needs (DESIGN.md 5). Rewritten from secrets.env on every run, so
 * after editing secrets.env, run this again and paste vercel.env into Vercel.
 */
process.chdir(path.resolve(import.meta.dirname, '..'));
const SECRETS = 'secrets.env';
const VERCEL = 'vercel.env';
const VERCEL_NAMES = ['ADD_TOKEN', 'BUYMEAPIE_LOGIN', 'BUYMEAPIE_PIN', 'BUYMEAPIE_LIST_NAME', 'CHOOSE_SECRET', 'CRON_SECRET', 'GROCERY_DATABASE_URL'];
/** Random values this script makes up. Created in an existing secrets.env if they are missing. */
const GENERATED: Record<string, () => string> = {
  ADD_TOKEN: () => randomBytes(24).toString('hex'),
  CHOOSE_SECRET: () => randomBytes(32).toString('hex'),
  CRON_SECRET: () => randomBytes(32).toString('hex'),
};
/** Values you fill in yourself. */
const YOURS = ['BUYMEAPIE_LOGIN', 'BUYMEAPIE_PIN', 'BUYMEAPIE_LIST_NAME', 'GROCERY_DATABASE_URL', 'APP_URL', 'RESEND_API_KEY', 'MAIL_TO'];

function read(file: string): Map<string, string> {
  const values = new Map<string, string>();
  if (!fs.existsSync(file)) return values;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const eq = line.indexOf('=');
    if (eq > 0 && !line.trimStart().startsWith('#')) values.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
  }
  return values;
}

if (fs.existsSync(SECRETS)) {
  const have = read(SECRETS);
  const missing = Object.keys(GENERATED).filter((n) => !have.get(n));
  if (missing.length) {
    const text = fs.readFileSync(SECRETS, 'utf8').split(/\r?\n/).filter((l) => !missing.some((n) => l.startsWith(`${n}=`)));
    while (text.length && text[text.length - 1] === '') text.pop();
    fs.writeFileSync(SECRETS, [...text, ...missing.map((n) => `${n}=${GENERATED[n]!()}`), ''].join('\n'), { mode: 0o600 });
    console.log(`${SECRETS} already exists. Added ${missing.join(', ')}; nothing else changed.`);
  } else {
    console.log(`${SECRETS} already exists. Left unchanged.`);
  }
} else {
  const lines = [
    '# Grocery Autopilot secrets for this laptop. Never paste these into a chat.',
    '# Fill in after each "=", with no spaces or quotes.',
    ...YOURS.map((n) => `${n}=`),
    '# Made up for you. Leave these as they are.',
    ...Object.entries(GENERATED).map(([n, make]) => `${n}=${make()}`),
    '',
  ];
  fs.writeFileSync(SECRETS, lines.join('\n'), { mode: 0o600 });
  console.log(`Created ${SECRETS}.`);
}

const secrets = read(SECRETS);
fs.writeFileSync(VERCEL, VERCEL_NAMES.map((n) => `${n}=${secrets.get(n) ?? ''}`).join('\n') + '\n', { mode: 0o600 });
const empty = [...secrets].filter(([, v]) => v === '').map(([n]) => n);
console.log(`Wrote ${VERCEL} (${VERCEL_NAMES.length} names, for Vercel).`);
console.log(empty.length ? `Still empty in ${SECRETS}: ${empty.join(', ')}` : `Every name in ${SECRETS} is filled in.`);
