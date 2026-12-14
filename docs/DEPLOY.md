# Deploying Let Me Cook (Vercel + Neon)

Free for development and beta (PLAN.md section 10). About $25-50 a month at public launch.

## 1. Database (Neon)
1. Create a Neon project and copy the **pooled** connection string.
2. Run migrations from your machine (or CI):
   ```
   cd apps/web
   DATABASE_URL="postgres://..." pnpm db:migrate
   ```
3. Optional demo data (never on production with real users):
   ```
   DATABASE_URL="postgres://..." pnpm db:seed
   ```
4. Make yourself a moderator after you sign up:
   `update users set is_moderator = true where email = 'you@example.com';`

Chef tiers need no setup: they come from `DEFAULT_TIERS` in `packages/core/src/points/config.ts`, and a user's tier is worked out from their points.

## 2. App (Vercel)
1. Import the GitHub repo. Set **Root Directory** to `apps/web` and enable "Include source files outside of the Root Directory" (the app uses the workspace packages).
2. Framework: Next.js. Install command: `pnpm install`. Build command: `pnpm build`.
3. Environment variables (see `apps/web/.env.example`):

| Variable | Needed for |
|---|---|
| `DATABASE_URL` | everything |
| `AUTH_SECRET` | sessions (`openssl rand -base64 32`) |
| `APP_URL` | links in sign-in emails, e.g. `https://letmecook.app` |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | Google sign-in (callback URL: `https://YOUR-DOMAIN/api/auth/callback/google`) |
| `RESEND_API_KEY`, `EMAIL_FROM` | magic-link emails (verify your sending domain in Resend) |
| `TURNSTILE_SECRET` | bot check at sign-up |
| `ANTHROPIC_API_KEY`, `LLM_MODEL` | import fallback and step rewriting |
| `CONTACT_EMAIL` | shown on the privacy and terms pages |
| `LOG_LEVEL` | `debug`, `info` (default), `warn`, `error` |
| `JOBS_MODE`, `CRON_SECRET` | background jobs, see below |

## 3. Background jobs
Score recompute runs in the request by default (`JOBS_MODE` unset), which is fine for beta.

For launch, set `JOBS_MODE=queue` and a random `CRON_SECRET`. Rating changes then queue a debounced recompute, and `vercel.json` calls `/api/internal/jobs` every minute (Vercel sends the secret automatically). Note: Vercel Hobby only allows daily cron jobs, so per-minute needs Vercel Pro. Alternatives: call the endpoint every minute from any scheduler with `Authorization: Bearer $CRON_SECRET`.

## 4. Monitoring
- `GET /api/health` returns 200 when the database is reachable. Point an uptime monitor (for example UptimeRobot) at it.
- Logs are one JSON line each (Vercel log drains work). Emails, tokens and keys are redacted.
- Every error response includes a request id (`x-request-id` header and in the message); search logs for it.
- To add Sentry: install `@sentry/nextjs`, and in `apps/web/src/instrumentation.ts` call `setErrorReporter((e, ctx) => Sentry.captureException(e, { extra: ctx }))`.

## 5. Before going public
- Have a lawyer review `/privacy` and `/terms` (they are drafts).
- Set `AUTH_SECRET`, turn on Turnstile, verify your email domain.
- Confirm the Neon plan can handle your traffic (free tier sleeps when idle).
- Run `pnpm test` and `pnpm typecheck` (CI does this on every PR).
