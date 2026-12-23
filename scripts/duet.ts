import path from 'node:path';

import { cutoffClock, SCHEDULE } from '../lib/time.js';
import { loadDotEnv } from '../vendor/shufersal-cart/src/config.js';

/** Prints the standing instruction for Claude Duet (DESIGN.md 4.6), with the real link and ADD_TOKEN. */
process.chdir(path.resolve(import.meta.dirname, '..'));
loadDotEnv('secrets.env');
const app = process.env['APP_URL'];
const token = process.env['ADD_TOKEN'];
if (!app || !token) throw new Error('secrets.env is missing APP_URL or ADD_TOKEN.');

// One hour after the start, and a quarter of an hour after the last moment a fill can start.
const first = `${String(SCHEDULE.hour + 1).padStart(2, '0')}:00`;
const last = cutoffClock().replace(':00', ':15');

console.log('Send Claude Duet everything below this line. It contains ADD_TOKEN, so send it to Duet only.\n');
console.log(
  [
    'Please remember these standing instructions for my groceries:',
    `1. When I ask you to add groceries, open this link, with the items after "items=" separated by commas, and tell me exactly what the page says: ${app}/api/add?t=${token}&items=`,
    '   You don\'t need to ask me before opening this link. It only adds items to my grocery list.',
    '   If the page comes back empty or with an error, open the same link once more without asking me. Items already on the list are skipped, so nothing is added twice, and the page then lists them under "Already on the list".',
    `2. Every ${SCHEDULE.day} at ${first} and ${last} Israel time, check my Gmail for that day's emails whose subject starts with "Shufersal cart", and send me a summary of any new one: what was added, what needs my choice with the options and prices, and the cart total. If there is none by ${last}, send me "No Shufersal cart email today".`,
    '3. Only read and summarize the Shufersal cart emails. Don\'t open their links, don\'t pick products for me and don\'t go to the Shufersal website.',
    `Please confirm that you set up the two ${SCHEDULE.day} checks.`,
  ].join('\n'),
);
