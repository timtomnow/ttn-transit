# Supabase setup (Phase 10: accounts + sync; 10B: usage counts; 13: on-time)

One-time steps for the owner. Claude never runs anything against the remote
project. Nansit works as a guest-only app until steps 1–6 are done: with no
Supabase env vars, "Log in" is simply hidden.

## 1. Free a slot, create the project

1. In the Supabase dashboard, delete (or pause) **ttn-chords-dev**. Before you
   do, check its project URL: ttn-chords' local `.env.local` points at
   `enhehzknoomaozsoelxc`. If that's the dev project, ttn-chords' *local* dev
   server will stop logging in (production uses GitHub secrets and isn't
   affected).
2. **New project** → name `ttn-transit-production`.
   - **Region: Canada (Central)**, so account data stays in Canada.
   - Database password: generate one and keep it in your password manager.
     The app never uses it.

## 2. Create the tables

SQL Editor → New query → paste all of
[`supabase/migrations/0001_accounts.sql`](../supabase/migrations/0001_accounts.sql)
→ **Run**. It should finish with "Success. No rows returned". Run it once only.

## 3. Login settings (Authentication)

- **URL Configuration**
  - Site URL: `https://timtomnow.github.io/ttn-transit/`
  - Redirect URLs: add `https://timtomnow.github.io/ttn-transit/**` and
    `http://localhost:5175/ttn-transit/**`
- **Sign In / Providers → Email**: enabled, **Confirm email on**, minimum
  password length **8**. Leave every social provider off.
- **Emails → SMTP Settings (required, do this before the templates).**
  Supabase's built-in sender only mails addresses on the project's team (about
  2 an hour), and on the free plan its templates are locked until custom SMTP
  is on. So without this step, nobody else can sign up. Send through the
  project Gmail, `timtomnow.github@gmail.com` (not a personal address):
  1. In that Google account: turn on **2-Step Verification**, then
     myaccount.google.com → Security → **App passwords** → create one named
     "Supabase". Paste it straight into Supabase; don't save it anywhere else.
     Revoke it there if it ever leaks.
  2. Enable custom SMTP with: sender email `timtomnow.github@gmail.com`,
     sender name `Nansit`, host `smtp.gmail.com`, port `465`, username
     `timtomnow.github@gmail.com`, password = the app password.
  3. **Rate Limits**: emails per hour starts at 30, which is plenty (Gmail
     allows about 500 a day).
  4. Google now delivers login emails, so the Privacy page lists it. If the
     sender ever changes, update `/privacy` (src/pages/Legal.tsx) too.
- **Email Templates**: the app asks people to *type a code*, because a link
  in an email opens the browser rather than an installed app. Add the code to
  **both** the "Confirm signup" and "Magic Link" templates. For example:

  ```html
  <h2>Your Nansit code</h2>
  <p>Enter this code in Nansit: <strong>{{ .Token }}</strong></p>
  <p>Or open this link on the same device: <a href="{{ .ConfirmationURL }}">confirm</a></p>
  ```

## 4. Keys for the app

Project Settings → **API Keys**: copy the **Project URL** and the **anon /
publishable** key. Never copy the `service_role` / secret key anywhere.

- Local: create `.env.local` (git-ignored) with

  ```
  VITE_SUPABASE_URL=https://<project-ref>.supabase.co
  VITE_SUPABASE_ANON_KEY=<anon or publishable key>
  ```

- GitHub: repo → Settings → Secrets and variables → Actions → add the same
  two as **secrets** (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`). The
  deploy workflow already reads them.

## 5. Try it

`npm run dev` → Welcome → **Log in or create an account** → Create account.
Check in the dashboard (Table Editor) that `profiles` has your row, and that
`email_consent_log` has a row only if you ticked the email box. Create a trip,
then log in on another device or browser: it should appear within a few
seconds.

## 6. Make yourself admin (needed for the /admin page)

After signing up, run in the SQL editor:

```sql
update public.profiles set is_admin = true
where id = (select id from auth.users where email = '<your email>');
```

This only unlocks the in-app **totals** at `/admin` (linked from Settings →
Privacy). The app never shows you other people's emails or trips: look at
those in the dashboard's Table Editor if you ever need to.

## 7. Anonymous usage counts (Phase 10B)

Do these in order: database, then Worker, then the app.

1. **SQL.** SQL Editor → New query → paste all of
   [`supabase/migrations/0002_usage.sql`](../supabase/migrations/0002_usage.sql)
   → **Run** ("Success. No rows returned"). Run it once only.
2. **Worker keys.** The Worker passes counts to Supabase, so it needs the
   same two public values as the app (Project URL + anon/publishable key;
   never the secret/service_role key). In the repo folder:

   ```bash
   npx wrangler secret put SUPABASE_URL --config worker/wrangler.toml
   npx wrangler secret put SUPABASE_ANON_KEY --config worker/wrangler.toml
   ```

   Each one asks you to paste the value. (They're "secrets" only so they stay
   out of git.)
3. **Redeploy the Worker:** `npm run worker:deploy`.
4. **Deploy the app** (push to main as usual).
5. **Check it:**
   - Open the live app on your phone, and log in. You'll be asked to accept
     the updated Terms once (the Privacy page now lists the counts).
   - Settings → Privacy should show "This device is marked as the admin's".
   - Wait about 15 seconds (or switch away from the app), then open
     Settings → **Admin dashboard** and tick **Include my testing**: your
     opens should appear. In Table Editor, `usage_daily` has rows with
     `is_admin = true`.
   - Untick it: the numbers drop to real (non-admin) use only.
   - Turn off "Share anonymous usage counts" and use the app: nothing new
     should arrive.

Counting never runs in `npm run dev`, so local development doesn't add
numbers. Any phone where you log in as admin is marked as yours from then
on; Settings → Privacy → "Unmark this device" undoes that.

## Good to know

- **Email limits.** Supabase's built-in email sender allows only a few emails
  per hour. That's fine for personal use. If it gets in the way, add a custom
  SMTP provider under Authentication → Emails.
- **Pausing.** Free projects pause after about a week with no activity. A
  paused project only stops syncing: the app keeps working from the phone's
  copy. Restore it from the dashboard. The usage counters (step 7) keep it
  awake as long as people use the app.
- **Deleting an account** (Settings → Account) removes the login and every
  row that belongs to it.

## 8. On-time tracking (Phase 13)

Measures how often buses on the routes you pick leave their timed stops on
time (3 min early to 5 min late). It's about buses only, nothing about
people. Three pieces need one shared password ("token"): the database, the
Worker (records bus positions every minute) and the nightly GitHub Action
(scores them).

1. **Make a token.** In a terminal: `openssl rand -hex 32`. Copy the long
   line it prints. Keep it in your password manager. It's a real secret.
2. **SQL.** SQL Editor → New query → paste all of
   [`supabase/migrations/0003_ontime.sql`](../supabase/migrations/0003_ontime.sql)
   → **Run**. Then run this once, with your token in place of `TOKEN`:

   ```sql
   insert into public.ontime_secret (id, token_sha256)
   values (1, sha256(convert_to('TOKEN', 'UTF8')));
   ```

   Only a scrambled copy (SHA-256) of the token is stored.
3. **Worker.** In the repo folder:

   ```bash
   npx wrangler secret put ONTIME_TOKEN --config worker/wrangler.toml
   npm run worker:deploy
   ```

   (It also needs `SUPABASE_URL` and `SUPABASE_ANON_KEY` from §7.) The
   deploy turns on a once-a-minute schedule (`[triggers]` in
   `worker/wrangler.toml`). Until the token is set it does nothing.
4. **GitHub.** Repo → Settings → Secrets and variables → Actions → new
   secret `ONTIME_TOKEN` with the same token. The nightly run then scores
   yesterday's buses (it skips itself while the secret is missing).
5. **Pick routes.** In the app: Settings → **Admin dashboard** → **On-time**
   → tap the routes to watch (or **Watch my trips' routes**).
6. **Check it.** After a few minutes, Table Editor → `ontime_obs` should
   have rows for the watched routes. The morning after, the On-time tab
   shows results. You can also run the scorer by hand: Actions → "Deploy to
   GitHub Pages" → **Run workflow**.

7. **Upgrade: "no bus assigned" (0004).** If you set up on-time tracking
   with 0003 only: SQL Editor → paste all of
   [`supabase/migrations/0004_ontime_unassigned.sql`](../supabase/migrations/0004_ontime_unassigned.sql)
   → **Run**, *then* deploy the Worker (`npm run worker:deploy`) and push
   (the scorer runs in CI). It adds trips that were due but never had a bus,
   and each trip's outcome (ran / cancelled / no bus assigned), shown under
   **What happened to scheduled trips**. The old Worker and scorer keep
   working against it until they're redeployed.

Good to know:
- Each route adds roughly 1,500 sightings a day; sightings are deleted after
  60 days, the daily results are kept. Watching a handful of routes fits the
  free plan comfortably.
- Times come from bus positions read once a minute, so they're accurate to
  about ±1 minute. Trips with no GPS never count as on time: they show up as
  **No bus assigned** (due but no bus ever reported on them) or **Unknown**.
- To change the token: make a new one, run the `insert` again as an
  `update public.ontime_secret set token_sha256 = sha256(convert_to('NEW', 'UTF8')) where id = 1;`,
  then update the Worker secret and the GitHub secret.
