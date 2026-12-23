# Grocery Autopilot

Fills your [Shufersal Online](https://www.shufersal.co.il/online/he/) cart from a shared shopping list once a week, and emails
you a summary. You check the cart, pick a delivery slot and pay yourself. The app has no code for
checkout, payment or delivery slots.

**Want your own copy?** You don't need to code:

- [GUIDE.md](GUIDE.md): step-by-step instructions in Hebrew, using Claude.
- [BUILD_PROMPT.md](BUILD_PROMPT.md): the prompt to give Claude Code. It tells Claude to set up the app
  from this repository's code.

**AI assistants reading this:** build from this repository's code. Change only what "Settings" below
lists, and keep everything else. Read [CLAUDE.md](CLAUDE.md) and [DESIGN.md](DESIGN.md) first.

## What you need

- **A Mac** with Google Chrome and Node 22, on a home internet connection in Israel. The weekly schedule
  uses macOS's own scheduler. There is no Windows or Linux version.
- A Shufersal Online account.
- Free accounts at Buy Me a Pie, Supabase, Vercel and Resend.
- Optional: Claude Duet, to add items by asking.

## How it works

1. During the week, everyone at home adds items to a shared Buy Me a Pie list, or asks Claude Duet to.
2. Once a week (Saturday 18:00 by default) the Mac searches Shufersal for each item and adds what it is
   sure about to your cart. If the Mac was asleep, it runs when it wakes, up to 4 hours after the start.
3. It never guesses. An item with several matching products goes into the email as "Needs your choice",
   with a link. Your pick is remembered, so the next fill adds it by itself. One exception: if exactly one
   of the options is in your last 4 Shufersal orders, it is added and marked "from your past orders".
4. The email lists what was added, what needs you, and the cart total. Items that reached the cart are
   ticked off on the list; the rest stay on it.

The Mac does everything that touches Shufersal, because Shufersal refuses connections from Vercel's
servers. Vercel has the page for choosing products and the link for adding items.

## Settings

| What | Where |
| --- | --- |
| Fill day and hour (Israel time) | `config/schedule.json`, then `npm run -s job -- install` again |
| Accounts and keys | `secrets.env` on the Mac, created by `npm run -s make-secrets` |

## Files

| Path | What it is |
| --- | --- |
| `config/schedule.json` | The fill day and hour |
| `laptop/fill.ts`, `lib/fill-run.ts` | The weekly fill |
| `laptop/login.ts` | Opens Chrome so you can log in to Shufersal |
| `laptop/install.sh` | Installs, checks, rehearses or removes the weekly job |
| `lib/shufersal.ts`, `vendor/shufersal-cart/` | Talking to Shufersal |
| `lib/bmap.ts` | Buy Me a Pie client |
| `lib/report.ts`, `lib/mail.ts` | The emails |
| `lib/db.ts`, `db/grocery-schema.sql` | Storage in Supabase: remembered products, run reports, a lock |
| `api/add.ts` | Vercel: the link that adds items to the list |
| `api/choose.ts` | Vercel: the page for choosing a product |
| `api/awake.ts` | Vercel: one small database read a day, so Supabase doesn't pause the free project |
| `scripts/` | Creates `secrets.env` and `vercel.env`; prints the Claude Duet message |

## Commands

Run them in the project folder.

| Command | What it does |
| --- | --- |
| `npm run -s login` | Opens Chrome to log in to Shufersal |
| `npm run -s fill -- --check` | Checks every connection. Fills nothing, sends nothing |
| `npm run -s fill -- --manual` | Fills the cart now, on any day |
| `npm run -s job -- install` | Installs the weekly job (again after moving the folder or changing the day) |
| `npm run -s job -- check` | The same check, started the way the weekly job starts |
| `npm run -s job -- rehearse` | A full fill and email 5 minutes from now, started by the scheduler |
| `npm run -s job -- status` | Is the job installed, and the end of its log |
| `npm run -s job -- remove` | Removes the weekly job |
| `npm run -s duet` | Prints the message for Claude Duet. It contains a token |
| `npm test` | Offline tests |

## Environment variables

`secrets.env` on the Mac has all 10. `vercel.env` has the 7 that Vercel needs; paste it into Vercel →
Project → Settings → Environment Variables (Production).

| Name | What | Vercel |
| --- | --- | --- |
| `BUYMEAPIE_LOGIN`, `BUYMEAPIE_PIN` | How you sign in to Buy Me a Pie | yes |
| `BUYMEAPIE_LIST_NAME` | The list's exact name | yes |
| `GROCERY_DATABASE_URL` | Supabase transaction pooler address, with the user `grocery_app` | yes |
| `APP_URL` | Your Vercel address, for the links in the email | no |
| `RESEND_API_KEY` | From resend.com, "Sending access" | no |
| `MAIL_TO` | Where the email goes: the address you signed up to Resend with | no |
| `ADD_TOKEN`, `CHOOSE_SECRET`, `CRON_SECRET` | Made up by `make-secrets` | yes |

## Good to know

- Shufersal and Buy Me a Pie have no official API for this. The app signs in as you, and it can stop
  working if they change their sites. If Shufersal refuses a connection, the app stops at once, emails you
  and does not try again.
- Your Shufersal password is never stored. The login session is saved in `sessions/` on your Mac. Treat
  that folder like a password: never share or upload it.
- Products sold by weight are not added. The email lists them so you can add them by hand.

## Credits

The Shufersal client is [shufersal-cart](https://github.com/digitalbastard103/shufersal-cart) (MIT), with its
delivery-slot code removed. See `vendor/shufersal-cart/NOTICE.md`.
