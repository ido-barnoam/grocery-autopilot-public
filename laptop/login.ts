import path from 'node:path';

import { assertStoreAnswers } from '../lib/shufersal.js';
import { loadConfig, loadDotEnv } from '../vendor/shufersal-cart/src/config.js';
import { browserLogin } from '../vendor/shufersal-cart/src/shufersal/connect.js';
import { BlockedError } from '../vendor/shufersal-cart/src/shufersal/transport.js';

/**
 * npm run -s login: opens Chrome (the project's own profile, not your everyday Chrome) so you can
 * log in to Shufersal yourself, including the SMS code. If the profile is still signed in, no
 * window opens. The session is saved in sessions/ on this laptop only (DESIGN.md 4.3).
 */
process.chdir(path.resolve(import.meta.dirname, '..'));
loadDotEnv('secrets.env');

const config = loadConfig();
try {
  const http = await browserLogin(config, (m) => console.log(`  ${m}`));
  await assertStoreAnswers(http);
  await http.close();
  console.log('\nPASS: signed in. The weekly fill can use this login.');
} catch (error) {
  if (!(error instanceof BlockedError)) throw error;
  console.log(`Shufersal refused: ${error.message}`);
  console.log('\nSTOP. Do not run this again. Tell Claude.');
  process.exitCode = 1;
}
