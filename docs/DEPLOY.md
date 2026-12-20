# Hosting AgencyOS

AgencyOS needs two things online:

- **Supabase:** the database, sign-in and file storage.
- **A Next.js host:** these steps use Vercel.

Both have free plans. Allow about 30 minutes.

> **Not yet verified.** These steps have not been run against a live Supabase project or a live Vercel deployment. The migrations and the app were tested against a local Postgres set up the same way. Go through the checks in step 6 before you invite anyone.

## 1. Create the Supabase project

1. Sign in at [supabase.com](https://supabase.com) and create a new project.
   - Choose a region near your team; Frankfurt (`eu-central-1`) is the closest to Cairo.
   - Save the database password somewhere safe.
2. Open **Project Settings → API** and copy three values for step 3:
   - the Project URL;
   - the `anon` public key;
   - the `service_role` key. **Keep this one secret.** It bypasses all access rules.

## 2. Create the database

The migrations in `supabase/migrations/` create every table, security rule, function and storage bucket. Apply them in filename order. On your own computer, in the project folder:

```bash
npx supabase login
```

```bash
npx supabase init
```

`init` only creates `supabase/config.toml`; it keeps the existing migrations. If it asks about editor settings, either answer is fine.

```bash
npx supabase link --project-ref <your-project-ref>
```

The project ref is the part of the Project URL before `.supabase.co`.

```bash
npx supabase db push
```

It lists the ten migrations and asks for confirmation. If one fails, nothing after it is applied. Copy the error and fix it before going on.

## 3. Deploy to Vercel

1. Sign in at [vercel.com](https://vercel.com) with GitHub.
2. Choose **Add New → Project** and import `omartarek2006ot-hue/agencyos`. Vercel detects Next.js; keep the default build settings.
3. Before the first deploy, open **Environment Variables** and add:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Project URL from step 1 |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `anon` key from step 1 |
| `SUPABASE_SERVICE_ROLE_KEY` | `service_role` key from step 1 |
| `NEXT_PUBLIC_APP_URL` | Your Vercel address, e.g. `https://agencyos.vercel.app`. Fill it in after the first deploy if you don't know it yet, then redeploy. |
| `ALLOW_PUBLIC_SIGNUP` | `true` for now. You'll turn it off in step 5. |
| `INTEGRATIONS_ENCRYPTION_KEY` | 32 random bytes, base64. Generate with `openssl rand -base64 32`. |
| `CRON_SECRET` | A random string of at least 16 characters. Generate with `openssl rand -hex 24`. |
| `ANTHROPIC_API_KEY` | Optional. A Claude API key from [console.anthropic.com](https://console.anthropic.com) turns on the AI assistant. |

Leave all of these out:

- `ANTHROPIC_BASE_URL`, `INTEGRATIONS_TEST_API_BASE` and `INTEGRATIONS_ALLOW_TEST_API`. They are for the test suite only and would send traffic to a local simulator.
- `DEMO_USER_PASSWORD`. It's only used by the demo seed script.

The Meta, Google Ads and TikTok variables can be added later, when you register those apps (see the README).

4. Click **Deploy**. When it finishes, Vercel shows your public address.

## 4. Connect sign-in to your address

In Supabase, open **Authentication → URL Configuration** and set:

- **Site URL:** your Vercel address.
- **Redirect URLs:** add `https://<your-address>/auth/callback`.

For password-reset emails in production, also set up SMTP under **Authentication → Emails**. Supabase's built-in sender is rate-limited and meant for testing.

## 5. Create the owner account and lock sign-ups

1. Open your address, choose **Sign up**, and create your account.
2. On the onboarding screen, create the MUSE organization. You become its owner.
3. In Vercel, set `ALLOW_PUBLIC_SIGNUP` to `false` and redeploy.
4. In Supabase, open **Authentication → Sign In / Providers** and turn off **Allow new users to sign up**. The app setting only hides the page; this one closes the API.
5. Add everyone else from **Settings → Users & Permissions** in the app.

Don't run `npm run seed:demo` against this project unless it is a throwaway demo. The seed creates sign-in accounts for every role with the password you give it.

## 6. Check it works

- Sign in, create a client, a project and a task, and check they appear on the dashboard.
- Upload a client logo and a file attachment, to check Storage and its policies.
- Record a test revenue entry, then void it.
- Sign in as a second user with a restricted role (e.g. Designer) and check that the finance pages say you don't have access.
- If you set `ANTHROPIC_API_KEY`: ask the AI assistant a question whose answer you already know.
  - The page header shows the model.
  - It must **not** show "Custom API endpoint".
- Open `https://<your-address>/api/cron/automations` in a browser. It should answer `Unauthorized`, which shows the scheduler is protected.

## 7. Scheduler

The scheduler runs ad-platform syncs and retries, alert checks and scheduled notifications. It works best hourly.

- **Vercel cron:** `vercel.json` registers a daily call at 03:17 UTC. Vercel sends `CRON_SECRET` automatically. The free plan allows daily cron jobs only; on the paid plan, change the schedule to `17 * * * *` for hourly.
- **GitHub Actions (free, hourly):** `.github/workflows/scheduler.yml` calls the same endpoint every hour. To turn it on, open the repository's **Settings → Secrets and variables → Actions** and add two repository secrets:
  - `APP_URL`: your Vercel address;
  - `CRON_SECRET`: the same value as in Vercel.

  Until both exist, the workflow does nothing.

## Updating

Each push to `main` redeploys on Vercel. When a commit adds a file to `supabase/migrations/`, run `npx supabase db push` **before** the new code goes live.
