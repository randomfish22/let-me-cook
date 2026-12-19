# Deploying Let Me Cook: a step-by-step checklist

This takes about two hours the first time. You don't need to be a developer: every step says where to click or exactly what to paste. Tick each box as you go.

**What it costs.** Free while you test with friends (Vercel Hobby + Neon Free). Roughly $25-50 a month once it's public (Vercel Pro + a paid Neon plan). Plans and limits change; check the [Vercel pricing](https://vercel.com/pricing) and [Neon pricing](https://neon.com/pricing) pages before you pick.

**How the pieces fit.**

```
 Visitors ──> Vercel (runs the website, apps/web)
                 │
                 ├──> Neon (Postgres database: recipes, ratings, photos)
                 ├──> Google (sign in with Google)
                 ├──> Resend (sends the sign-in email links)
                 └──> Cloudflare Turnstile (bot check on sign-in)  ·  Anthropic (optional import helper)
```

---

## Part 1: Accounts to create

Use one email you'll keep (a shared "letmecook@" address is ideal). Turn on two-factor sign-in for every account.

- [ ] **Domain name**, e.g. `letmecook.app`, from any registrar (Cloudflare, Namecheap, Porkbun). You need it for email links and Google sign-in.
- [ ] **Vercel** ([vercel.com/signup](https://vercel.com/signup)). Sign up with your GitHub account (randomfish22) so it can see the repo.
- [ ] **Neon** ([neon.com](https://neon.com)). The database.
- [ ] **Google Cloud** ([console.cloud.google.com](https://console.cloud.google.com)). Only for "Sign in with Google".
- [ ] **Resend** ([resend.com](https://resend.com)). Sends the magic-link sign-in emails.
- [ ] **Cloudflare** for Turnstile (free bot check on the sign-in page). Needed before public launch.
- [ ] Optional: **Anthropic Console** for an API key (helps import recipe pages that have no structured data).
- [ ] Optional but recommended: **UptimeRobot** or **Better Stack** (free uptime monitor).

Keep a note (in a password manager, never in the repo or a chat) of every key you create below.

---

## Part 2: Database (Neon)

1. [ ] In Neon, **Create project**. Name: `let-me-cook`. Postgres version: the newest offered. **Region: US East (N. Virginia)** so it sits next to Vercel's default region.
2. [ ] On the project dashboard click **Connect**. You'll copy two connection strings:
   - **Pooled** (the host name contains `-pooler`). This is `DATABASE_URL` for Vercel.
   - **Direct** (turn the "Connection pooling" toggle off). Use this one for migrations and backups from your Mac.
3. [ ] On your Mac, open Terminal in the project folder and create the tables (paste your **direct** string between the quotes):
   ```
   cd apps/web
   DATABASE_URL="postgres://...direct..." pnpm db:migrate
   DATABASE_URL="postgres://...direct..." pnpm db:autotag
   ```
   `db:migrate` prints each migration as it runs. `db:autotag` tags any recipes already in the database (it's safe to run again).
4. [ ] Don't load demo data into the production database. (`pnpm db:seed` is for local testing; if you ever do seed, `pnpm db:clear-placeholders` removes it.)
5. [ ] After you've signed up on the live site (Part 6), make yourself a moderator. In Neon, open **SQL Editor** and run:
   ```sql
   update users set is_moderator = true where email = 'you@example.com';
   ```
   Moderators should sign in with Google and have 2-Step Verification turned on in their Google account.
6. [ ] **A separate, smaller database login for the website** (so a bug in the site can't drop or alter tables). In the Neon **SQL Editor**, run this once, with a long random password from `openssl rand -base64 24`:
   ```sql
   create role letmecook_app login password 'PASTE-PASSWORD';
   grant usage on schema public to letmecook_app;
   grant select, insert, update, delete on all tables in schema public to letmecook_app;
   grant usage, select on all sequences in schema public to letmecook_app;
   alter default privileges in schema public grant select, insert, update, delete on tables to letmecook_app;
   alter default privileges in schema public grant usage, select on sequences to letmecook_app;
   grant usage on schema drizzle to letmecook_app;                        -- lets /api/health read migration status
   grant select on drizzle.__drizzle_migrations to letmecook_app;
   ```
   New tables from later migrations are covered by the `default privileges` lines, as long as you run migrations with the owner login.
   Build the **pooled** connection string with this user and password and use it as `DATABASE_URL` in Vercel. Keep the owner login (Neon's default) only on your Mac for `pnpm db:migrate`, backups and the SQL Editor.
7. [ ] **Ban an account or sign someone out everywhere** (SQL Editor):
   ```sql
   update users set banned_at = now() where email = 'someone@example.com';                 -- ban: blocks sign-in, ends sessions at once
   update users set session_version = session_version + 1 where email = 'you@example.com';  -- sign out every device
   ```

## Part 3: Backups (do this before real users arrive)

Neon keeps a rolling history you can restore from (the "restore window"). How far back depends on the plan, so check your plan's restore window on the Neon pricing page; the free plan's is short.

- [ ] **Know how to restore.** Neon console > your project > **Backup & Restore** (or **Branches > Restore**). Pick a time before the problem and restore. Do one practice restore into a new branch now, so it isn't new to you in an emergency.
- [ ] **Snapshot before every migration.** Neon console > **Branches** > **Create branch** from `main`, named like `before-0011-2026-12-20`. It's instant and free-ish (it only stores changes). Delete old ones after a few weeks.
- [ ] **Weekly copy on your own computer** (protects against losing the Neon account itself). Install the Postgres tools once (`brew install postgresql@17`), then:
  ```
  pg_dump "postgres://...direct..." --format=custom --file="letmecook-$(date +%F).dump"
  ```
  Keep the last few in an encrypted folder or drive. To restore one into an empty database: `pg_restore --no-owner --dbname="postgres://...new database..." letmecook-2026-12-20.dump`.
- [ ] Photos are stored inside the database for now, so these backups include them. (Moving photos to Vercel Blob or Cloudflare R2 is on the launch list in docs/SITE_REVIEW.md; then that storage needs its own backup.)

## Part 4: Keys and secrets

- [ ] **AUTH_SECRET** (signs sign-in cookies). In Terminal: `openssl rand -base64 32`. Copy the output.
- [ ] **CRON_SECRET** (protects the background-jobs address). `openssl rand -hex 32`.
- [ ] **Google sign-in:**
  1. Google Cloud console > create a project "Let Me Cook".
  2. **APIs & Services > OAuth consent screen**: External, app name "Let Me Cook", your support email, your domain, links to `https://YOUR-DOMAIN/privacy` and `/terms`. Publish it when you're ready for everyone (while "Testing", only listed test users can sign in).
  3. **Credentials > Create credentials > OAuth client ID** > Web application.
     - Authorized JavaScript origin: `https://YOUR-DOMAIN`
     - Authorized redirect URI: `https://YOUR-DOMAIN/api/auth/callback/google`
     - (Add the same two with your `*.vercel.app` address if you want to test there before the domain is connected.)
  4. Copy the **Client ID** (`AUTH_GOOGLE_ID`) and **Client secret** (`AUTH_GOOGLE_SECRET`).
- [ ] **Resend (email):** Resend > **Domains > Add domain** > your domain. It shows DNS records; add them at your registrar and wait for "Verified". Then **API Keys > Create** (`RESEND_API_KEY`). Your from-address is e.g. `Let Me Cook <login@YOUR-DOMAIN>` (`EMAIL_FROM`).
- [ ] **Turnstile:** Cloudflare dashboard > Turnstile > Add site > your domain (widget mode "Managed"). Copy the **site key** (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`) and the **secret key** (`TURNSTILE_SECRET`). Set both or neither: the site key shows the check on the sign-in page and the secret verifies it.
- [ ] Optional **Anthropic:** Console > API keys > Create (`ANTHROPIC_API_KEY`). **Set a monthly spend limit there.** The site also stops calling the AI after `LLM_DAILY_CALLS` calls a day (default 400).

## Part 5: The website (Vercel)

1. [ ] Vercel > **Add New > Project** > import `randomfish22/let-me-cook`.
2. [ ] **Root Directory:** `apps/web`. Leave "Include files outside the root directory" **on** (the app uses the shared packages).
3. [ ] Framework: Next.js (auto-detected). Install command `pnpm install`, build command `pnpm build` (defaults are fine).
4. [ ] **Production branch.** Vercel deploys `main` as the live site. Today the newest work lives on feature branches; merge what you want live into `main` first (or point Vercel's production branch at another branch under Settings > Git).
5. [ ] **Environment Variables** (Settings > Environment Variables). Add each for **Production only**. Preview deployments run unreviewed branch code on a public address, so never give them the production database or keys; see step 8.

   | Variable | Required? | Value |
   |---|---|---|
   | `DATABASE_URL` | Yes | Neon **pooled** string for the `letmecook_app` login (Part 2 step 6) |
   | `AUTH_SECRET` | Yes | from Part 4 |
   | `APP_URL` | Yes | `https://YOUR-DOMAIN` (no trailing slash) |
   | `RESEND_API_KEY`, `EMAIL_FROM` | Yes, for email sign-in | from Part 4 |
   | `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | For Google sign-in | from Part 4 |
   | `CONTACT_EMAIL` | Yes | shown on Privacy and Terms |
   | `CRON_SECRET` | Yes | from Part 4 |
   | `TURNSTILE_SECRET`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Yes, before public launch | from Part 4 |
   | `ANTHROPIC_API_KEY`, `LLM_MODEL`, `LLM_DAILY_CALLS` | Optional | key; model defaults to `claude-haiku-5-5`; daily AI call cap defaults to 400 |
   | `JOBS_MODE` | Leave empty on Hobby | `queue` only on Pro (see Part 7) |
   | `LOG_LEVEL` | Optional | `info` |

   Never put these in the code or commit a `.env` file.
6. [ ] Click **Deploy**. When it's green, open the `*.vercel.app` address.
7. [ ] **Connect your domain:** Settings > Domains > add `YOUR-DOMAIN`, then add the DNS records Vercel shows at your registrar. HTTPS is automatic.
8. [ ] **Lock down preview links.** Settings > Deployment Protection > turn on **Vercel Authentication** for Preview deployments. If you want previews that work, create a Neon branch (Part 3) named `preview`, and add a `DATABASE_URL` for that branch, plus a different `AUTH_SECRET`, under the **Preview** environment only. `ALLOW_DEV_USER` must never be set on Vercel.

## Part 6: Check the live site

- [ ] Open `https://YOUR-DOMAIN/api/health`. You want `"ok": true, "database": "ok", "migrations": "up_to_date"`.
  - `"migrations": "behind"`: the database is missing a migration; run Part 2 step 3 again.
  - `503` / `"database": "down"`: check `DATABASE_URL` in Vercel and that the Neon project isn't paused.
- [ ] Sign in with email (the link should arrive within a minute) and with Google.
- [ ] Do the core loop once: Cook > write a recipe > publish > Rate it > it appears in Profile > Cooked > withdraw the rating.
- [ ] Make yourself a moderator (Part 2 step 5) and open `/admin`.
- [ ] Paste your domain into [securityheaders.com](https://securityheaders.com). It should grade A (the app sends CSP, HSTS, frame and referrer headers).
- [ ] Point your uptime monitor at `https://YOUR-DOMAIN/api/health` (every 5 minutes, alert by email).

## Part 7: Background jobs and the cron

Scores are recomputed during the request by default, which is fine for beta. `vercel.json` calls `/api/internal/jobs` **once a day** (09:00 UTC, 3 AM Central) to clear old rate-limit counters; Vercel's Hobby plan only allows daily cron jobs.

At public launch, on **Vercel Pro**:
1. [ ] Set `JOBS_MODE=queue` in Vercel.
2. [ ] Change the schedule in `apps/web/vercel.json` to `"* * * * *"` (every minute) and deploy. Rating changes are then recomputed in the background within about a minute.

(Alternative without Pro: any outside scheduler can call `https://YOUR-DOMAIN/api/internal/jobs` every minute with the header `Authorization: Bearer YOUR_CRON_SECRET`.)

## Part 8: Shipping updates later

1. [ ] If the update has a new file in `apps/web/drizzle/`, it needs a migration. Take a Neon snapshot branch (Part 3), then run `pnpm db:migrate` with the direct string **before** merging to `main`. Keep migrations additive (new tables and columns, no renames or drops) so the live code keeps working on the updated database until the deploy finishes.
2. [ ] Merge to `main`. Vercel builds and deploys automatically. If something's wrong, Vercel > Deployments > previous deployment > **Instant Rollback**.
3. [ ] Check `/api/health` again.

## Built-in protections (no setup needed)

- **Rate limits** on every signed-in write (rating, rerank, withdraw, recipes, imports, photos, lists, follows, profile, reports, domain claims, moderation), on sign-in emails per address, per IP and site-wide (`MAGIC_LINK_HOURLY`, default 300 an hour), and on AI calls site-wide (`LLM_DAILY_CALLS`). Each account can store 100 MB of photos; uploads that never reach a recipe or avatar are deleted after a day. Over the limit returns "Too many requests" (HTTP 429). Limits are stored in Postgres so they hold across Vercel instances; tune them in `apps/web/src/api/rateLimit.ts`.
- **Security headers** on every page (set in `apps/web/next.config.mjs`): Content-Security-Policy, Strict-Transport-Security, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy. API responses are never cached by shared caches.
- **Health check** at `/api/health` (GET or HEAD): database reachability, response time, migration status and the deployed commit.
- **Logs** are one JSON line each (Vercel > Logs, or a log drain). Emails, tokens and keys are redacted. Every error response carries a request id (`x-request-id`); search the logs for it.
- To add Sentry later: install `@sentry/nextjs`, and in `apps/web/src/instrumentation.ts` call `setErrorReporter((e, ctx) => Sentry.captureException(e, { extra: ctx }))`.

## Before going public

- [ ] Have a lawyer review `/privacy` and `/terms` (they are drafts).
- [ ] Turnstile on (both keys), email domain verified, Google consent screen published.
- [ ] Website uses the `letmecook_app` database login, previews are protected and don't use the production database, Anthropic spend limit set.
- [ ] Neon plan with a restore window you're comfortable with; practice restore done; weekly `pg_dump` habit.
- [ ] Vercel Pro if the site is commercial (Hobby is for personal, non-commercial use) or you want per-minute jobs.
- [ ] `pnpm typecheck` and `pnpm test` pass (CI runs both, plus the build, on every pull request).

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| "Something went wrong. Reference: …" | Search Vercel logs for the reference id. |
| "The database needs an update" | A migration wasn't run. Part 2 step 3. |
| Sign-in email never arrives | Resend domain not verified, or `EMAIL_FROM` isn't on that domain. |
| Google says "redirect_uri_mismatch" | The redirect URI in Google Cloud must match `https://YOUR-DOMAIN/api/auth/callback/google` exactly. |
| `UntrustedHost` in logs | Only when hosting somewhere other than Vercel: set `AUTH_TRUST_HOST=true`. |
| Deploy fails mentioning cron | Hobby plan with an every-minute schedule in `vercel.json`. Use the daily schedule (Part 7). |
