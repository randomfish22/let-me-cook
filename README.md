# Let Me Cook

A recipe rating site with Beli-style relative ranking. Rate a recipe on Taste and Ease by comparing it with recipes you've already rated, pick a $ level for Cost, and see scores, friends' picks and chef tiers. See `PLAN.md` for the full design.

## Layout
- `packages/core` pure logic: ranking, scoring, blend, points, tiers, taste match
- `packages/importer` URL to structured recipe (JSON-LD), ingredient parsing, SSRF-safe fetch, dedupe
- `packages/contract` Zod schemas, the UI's source of truth
- `apps/web` Next.js route handlers, Drizzle schema and migrations, services, seed script
- `docs/API.md`, `docs/UI-HANDOFF.md` for the UI builder; `docs/DEPLOY.md` for Vercel and Neon

## Develop
```
pnpm install
pnpm test          # all tests (the web tests use an in-memory Postgres, no setup needed)
pnpm typecheck
cd apps/web
DATABASE_URL=postgres://... pnpm db:migrate
DATABASE_URL=postgres://... pnpm db:seed
DATABASE_URL=postgres://... pnpm dev
```
Copy `apps/web/.env.example` to `apps/web/.env.local` and fill in what you have. Google sign-in, Resend emails, the Turnstile bot check and the Anthropic-powered import fallback each switch on when their keys are set.

In development, send `x-dev-user: <user id>` to act as a user without signing in (this is disabled in production).
