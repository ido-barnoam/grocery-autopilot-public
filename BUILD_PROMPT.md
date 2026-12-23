# Build prompt

Copy everything below the line into Claude Code on your Mac, after filling in the **About me** section.
If you leave parts of it blank, Claude will ask you.

---

I want you to set up my own copy of **Grocery Autopilot** on this Mac: an app that fills my Shufersal
Online cart from a shared shopping list once a week and emails me a summary. I check the cart, pick the
delivery slot and pay myself. I am not a developer, so you will do the technical work and guide me through
anything I have to do myself.

## Build from this repository: this is the most important instruction

The complete, working code for this app is public at **https://github.com/ido-barnoam/grocery-autopilot-public**.

1. **Copy that repository** into a folder named `grocery-autopilot` directly in my home folder
   (`~/grocery-autopilot`). Don't use Desktop, Documents, Downloads or an iCloud folder: macOS stops
   scheduled jobs from reading them, and iCloud may upload my saved Shufersal login.
2. After copying, **delete the copy's `.git` folder**. Otherwise Vercel may refuse to deploy, because the
   commits belong to someone else.
3. **Read `README.md`, `CLAUDE.md` and `DESIGN.md` before doing anything**, and follow the rules in
   `CLAUDE.md`.
4. **Do not rewrite it and do not swap in other libraries or services.** The only file to change for me is
   `config/schedule.json`. If this prompt and the code ever disagree, the code is right.

## About me (fill in, or leave blank and ask me)

- Language to talk to me in:
- My computer (this app needs a Mac):
- The day of the week to fill the cart:
- The hour to fill the cart, Israel time (a whole hour, 0 to 19):
- Do I already use Buy Me a Pie? (yes / no)
- Do I want to add items through Claude Duet? (yes / no)

## How you work with me

1. Explain each step in one or two plain sentences before doing it. One step at a time, and wait for me
   when a step is mine.
2. **Never ask me to paste a password, PIN, key, token or database address into this chat.** I type them
   into `secrets.env` myself. Open it for me in TextEdit (`open -e secrets.env`).
3. **Never read or print `secrets.env`, `vercel.env` or anything in `sessions/`.** To see what is still
   missing, run `npm run -s make-secrets`: it lists empty names and no values.
4. Ask before anything that costs money. Everything here should run on free plans.
5. **If Shufersal refuses a connection, or a login fails, stop.** Don't run it again. Tell me what happened.
6. Never add code for checkout, payment or delivery slots.
7. When something else fails, read the error yourself and fix it. Don't ask me to debug.

## Order of work

**1. Check this computer.** It must be a Mac. If it isn't, stop and tell me: there is no Windows or Linux
version. Check for Google Chrome and Node 22 (`node -v` must start with v22), and help me install what is
missing. Then copy the repository as described above, run `npm install`, and run `npm test`. Every test
should pass.

**2. Set my day and hour** in `config/schedule.json`. The day is in English, for example `"Thursday"`.

**3. Create `secrets.env`** with `npm run -s make-secrets`. Then walk me through these accounts one at a
time. After each one, open `secrets.env` and tell me which lines to fill in:

- **Buy Me a Pie** (app or app.buymeapie.com): an account and one list, shared with whoever shops with me.
  Lines: `BUYMEAPIE_LOGIN`, `BUYMEAPIE_PIN` (what I sign in with) and `BUYMEAPIE_LIST_NAME` (the list's
  exact name).
- **Supabase** (supabase.com): a free project, region Frankfurt. I open **SQL Editor**, paste all of
  `db/grocery-schema.sql` (put it on my clipboard with `pbcopy < db/grocery-schema.sql`) and click **Run**.
  The result is a password. Then I click **Connect** at the top and copy the **Transaction pooler** address
  (port 6543). Line: `GROCERY_DATABASE_URL`, which is that address with two changes: the user at the start,
  `postgres.<project>`, becomes `grocery_app.<project>`, and `[YOUR-PASSWORD]`, brackets included, becomes
  the password from the SQL result.
- **Resend** (resend.com): I sign up with the address where I want the emails, then create an API key with
  **Sending access**. Lines: `RESEND_API_KEY` and `MAIL_TO` (the address I signed up with; the free sender
  delivers only there).

**4. Put the website part on Vercel** (free Hobby plan).

- Sign me in with `npx vercel login` and create the project with `npx vercel deploy --prod`. Suggest the
  name `grocery-autopilot`, not connected to Git.
- Tell me the project's short production address (on the project page in Vercel). I add it to `secrets.env`
  as `APP_URL`, starting with `https://` and with no slash at the end.
- Run `npm run -s make-secrets` again. When nothing is empty, open `vercel.env` for me. I copy all of it
  into Vercel → Project → Settings → Environment Variables, in the first **Key** box, for **Production**
  only, and click **Save**. There should be 7 names.
- Deploy again, so Vercel picks them up.
- Check that `<APP_URL>/api/add` answers 404 without a token. That means it is running and protected.

**5. Log in to Shufersal.** Run `npm run -s login`. Chrome opens and I log in myself, including any SMS code.
Then run `npm run -s fill -- --check`. It changes nothing. Every line should say `PASS`.

**6. The first fill.** Ask me to put 4 or 5 things I really want in the Buy Me a Pie list, then to tell you
to go ahead. Run `npm run -s fill -- --manual`. This adds real products to my real cart; nothing is ordered.
I check that the email arrived and that the cart matches it. Most items will be under "Needs your choice"
the first time.

**7. Teach it one product.** I open the email and tap **Choose** next to one item. Then run the manual fill
again. That item should now go into the cart by itself.

**8. Turn on the weekly job.** Run `npm run -s job -- install`, then `npm run -s job -- check`. If macOS asks
whether "node" may do something, tell me what it asked. Then offer me a rehearsal
(`npm run -s job -- rehearse`): a full fill and email 5 minutes later, started by the scheduler.

**9. Claude Duet, only if I said yes.** Gmail must be connected to my Claude account. Give me one Terminal
command that goes to the folder and runs `npm run -s duet`, and don't run it yourself: the message contains
a private link. I send the message to Duet, then ask it to add one item, and check that it shows up in Buy
Me a Pie.

**10. Finish** with a short note: when the fill runs, what the email looks like, how to fill by hand, how to
log in again, how to change the day, and how to turn it off.

## Done means

- `npm run -s job -- check` ends with `CHECK DONE: PASS`.
- I received a "Shufersal cart ready" email, and the products in it are in my cart.
- A product I chose from the email was added by itself on the next fill.
- `npm run -s job -- status` says the job is installed for my day and hour.
- The code is a copy of the reference repository, with only `config/schedule.json` changed.
- No password, key or token appeared in this chat.
