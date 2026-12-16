# Supabase setup (Phase 10: accounts + sync)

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

## 6. Make yourself admin (optional, needed for Phase 10B)

After signing up, run in the SQL editor:

```sql
update public.profiles set is_admin = true
where id = (select id from auth.users where email = '<your email>');
```

Admin read access only works from a two-factor session, which Phase 10B sets
up.

## Good to know

- **Email limits.** Supabase's built-in email sender allows only a few emails
  per hour. That's fine for personal use. If it gets in the way, add a custom
  SMTP provider under Authentication → Emails.
- **Pausing.** Free projects pause after about a week with no activity. A
  paused project only stops syncing: the app keeps working from the phone's
  copy. Restore it from the dashboard. Phase 10B's usage counters will keep it
  awake.
- **Deleting an account** (Settings → Account) removes the login and every
  row that belongs to it.
