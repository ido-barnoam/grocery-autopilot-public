# Grocery Autopilot: design

Why the app is built this way. Comments in the code refer to these section and decision numbers.

## 1. Goal

People at home add items to one shared list during the week. Once a week the Mac fills the Shufersal cart
from the list and emails a summary. The owner checks the cart, picks the delivery slot and pays.

The system never checks out and never pays. Running cost: $0 a month.

## 2. Decisions

| # | Decision | Reason |
|---|----------|--------|
| D1 | Buy Me a Pie is the single shopping list. | Every way of adding items writes into it, so there is one list to read. |
| D2 | Everything that talks to Shufersal runs on the Mac. Adding items and choosing products run on Vercel. | Shufersal answers Vercel's Frankfurt servers with a small page that is not the store. A home connection in Israel gets the real store. |
| D4 | The Shufersal part reuses `shufersal-cart` (MIT), with its delivery-slot code removed. | It does search, cart, remembered products and order history. If you take a newer copy, remove the delivery-slot code again. |
| D5 | The Shufersal session stays in `sessions/` on the Mac. Remembered products, run reports and the lock are in Supabase Postgres, schema `grocery`, role `grocery_app`. | The session is only needed on the Mac. The rest is used by both the Mac and the choose page. |
| D6 | Claude Duet adds items by opening a link. Optional. | Without it, people add items in Buy Me a Pie. |
| D7 | macOS's scheduler (launchd) starts the fill. Asleep: it runs on wake. Shut down: that week is skipped. | It uses the Mac's own clock and does not need any app open. |
| D8 | Ambiguous items are never guessed. Exception: if exactly one option is in the last 4 Shufersal orders, it is added, remembered and marked in the email. | A wrong product is worse than a missing one. |
| D9 | Vercel functions run in Frankfurt (`fra1`) and never contact Shufersal. | See D2. |
| D10 | A fill is retried only when it lost the internet connection: every half hour, until 30 minutes before the cutoff. | A laptop can wake for a moment, start, and sleep again in the middle. |
| D11 | You log in to Shufersal yourself in Chrome. Each run refreshes the saved session. If it expired, the run tries the app's own Chrome profile once, hidden, then stops and emails you. | No Shufersal password is stored. |
| D12 | Emails go through Resend, from `onboarding@resend.dev`. | A Resend key can only send email. This sender delivers only to the address you signed up with. |
| D13 | Vercel Cron calls `/api/awake` once a day, which reads one number from the database. | Supabase pauses free projects after about a week without activity, and this app is used about once a week. |

## 3. Architecture

```
  Household ──► Buy Me a Pie list ◄── /api/add (Vercel) ◄── Claude Duet (optional)
                      │
                      ▼
              Mac, once a week ──► Shufersal cart ──► you review, pick a slot and pay
                 │         │
                 ▼         └──► email (Resend) ──► "Choose" link ──► /api/choose (Vercel)
              Supabase ◄───────────────────────────────────────────────┘
```

## 4. Components

### 4.1 Vercel project

Plain functions in `api/` (Node 22, TypeScript), Hobby plan, one region. One daily cron job (D13).

### 4.3 Shufersal

- Library functions from `vendor/shufersal-cart`, used through `lib/shufersal.ts`.
- No retry after a 403/429, a challenge page or a failed login. A pause between searches
  (`SHUFERSAL_REQUEST_DELAY_MS`, default 1200).
- A page without the store's `_csrf` tag counts as a refusal.
- `npm run -s login` uses its own Chrome profile in `sessions/shufersal`, separate from your everyday Chrome.

### 4.4 The fill and the endpoints

**The weekly fill** (`lib/fill-run.ts`)

0. Scheduled runs only: stop if this week already ran. After the cutoff (4 hours after the start), email "skipped" and stop.
1. Take the lock, so two fills never run together.
2. Check the Shufersal session (D11).
3. Read the items still to buy. Empty list: email and stop.
4. Turn each item into a cart line. A whole-number amount is the quantity; anything else becomes a note.
5. Fill. A remembered product is looked up by its מק"ט; anything else is searched.
   5a. Use past orders for items with several options (D8).
6. Tick off in Buy Me a Pie only what is in the cart.
7. Read the cart total, save the report, send the email.

At most 100 lines per run. Products sold by weight are never added.

**`/api/add?t=ADD_TOKEN&items=...`**: up to 30 items, separated by commas. Skips items already on the list.

**`/api/choose?run=&ref=&sig=`**: opened from the email. The signature means only links from a real email
work. Opening it changes nothing. A button saves the pick, or a מק"ט can be typed in. Vercel can't reach
Shufersal, so this week you add the product yourself.

**`/api/awake`**: see D13.

### 4.5 Email

Every subject starts with `Shufersal cart`, which Claude Duet looks for. Order: added, already in the cart,
needs your choice, add by hand, total, link to the cart.

### 4.6 Claude Duet (optional)

`npm run -s duet` prints a message with two standing instructions: open the add link when asked to add
groceries, and check Gmail twice on the fill day for the summary email. `ADD_TOKEN` in that link can only
add items to the list. If it leaks, delete its line in `secrets.env`, run `npm run -s make-secrets`, update
it in Vercel, redeploy, and send Duet the new message.

## 5. Secrets

See README.md. `secrets.env`, `vercel.env` and `sessions/` are in `.gitignore` and `.vercelignore`.

## 6. Cost

Vercel Hobby, Supabase Free, Resend Free and Buy Me a Pie: $0. Vercel Hobby is for personal,
non-commercial use.

## 9. When something breaks

| What happens | What to do |
|------|----------|
| The Mac was shut down on the fill day | Fill by hand: `npm run -s fill -- --manual` |
| "log in again" email | `npm run -s login`, then the manual fill |
| Shufersal refused the connection | Don't run it again. Order by hand that week, and look for a fix in `shufersal-cart` |
| Shufersal or Buy Me a Pie changed their site | The email shows the error. Order by hand that week |
| The project folder moved | `npm run -s job -- install` again |
