# enGroceryMaster

A shared household shopping app for iPhone, Android, and the web. Built as an installable React + TypeScript PWA; no app store release required.

## First working version

- Add items with quantities and exactly one user-defined category.
- Search and filter the list; separate pending and bought items.
- Require a store when marking an item bought; total price is optional. Unknown prices are recorded as null and excluded from spending totals.
- Track purchase history and monthly spending using integer cents.
- Set staples to return 1–365 days after purchase, with a day picker for each item. Due items return when the app opens or while it remains open.
- Save device lists in IndexedDB and cache the application shell for offline use.
- Export a JSON backup.
- Install through Safari's Add to Home Screen or an Android browser.

The app runs immediately in **device-only mode**, with no account or credentials. This is explicitly labeled in the interface.

## Optional connected household

Supabase integration is implemented but needs a project and deployment before it works between phones:

- Separate email/password accounts and a two-person household.
- Single-use partner invitation codes, expiring after 24 hours.
- Row Level Security and transactional, validated write functions.
- Realtime updates, persistent offline outbox, optimistic version checks, and operation deduplication.
- Gemini receipt extraction through an authenticated Edge Function, with an editable review screen, manual list matching, and atomic purchase saving.
- Gemini keys stay on the server. Receipt photos are sent for processing and are **not retained** by this version of the app. Provider data retention is governed by the Gemini service/account terms.

**Not implemented yet:** background push reminders, original receipt storage, account/password recovery UI, and importing backups. Recurring items currently return when the app opens, not as a notification while closed. Cloud and Gemini functionality have not been tested against a live project yet.

## Run locally

Requires Node.js 22.12 or newer in the Node 22 series, or a supported newer LTS version.

```sh
npm ci
npm run dev
```

```sh
npm test
npm run build
npm run preview
```

Development and preview bind to this computer's loopback address. A localhost URL on your computer will not open the app on your wife's phone; use an HTTPS deployment for installation.

## Connect and deploy

Follow [the setup guide](docs/SETUP.md) for Supabase, Gemini, HTTPS hosting, and iPhone installation. The only frontend configuration is:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
```

Copy `.env.example` to `.env.local` for local configuration. Publishable keys are intended for client apps; database policies enforce household access. Never place service-role keys or Gemini secrets in a `VITE_` variable.

## Structure

| Location | Purpose |
| --- | --- |
| `src/App.tsx` | Mobile interface, purchase forms, household access and receipt review |
| `src/model.ts` | Deterministic shopping rules, recurrence, integer money |
| `src/store.ts` | IndexedDB persistence and conflict-aware household sync |
| `supabase/migrations/` | Database tables, RLS, invitations and transactional RPCs |
| `supabase/functions/scan-receipt/` | Authenticated server-side Gemini receipt extraction |
| `src/*.test.ts` | Domain, offline/concurrent sync, and PostgreSQL isolation tests |
| `.github/workflows/check.yml` | Build and test checks on pushes and pull requests |

Database tests run PostgreSQL via PGlite, with stand-ins for Supabase Auth and pgcrypto. They cover household isolation, write restrictions, invitation use, validation, optimistic concurrency, idempotency, and scan limits; hosted Auth, Realtime, actual crypto, Edge Functions, and Gemini still need live smoke tests.

## Working agreements

Use the repository owner's configured Git identity for commits. Do not add assistant author or co-author attribution. Keep household data, receipt photos and secret keys out of this public repository.
