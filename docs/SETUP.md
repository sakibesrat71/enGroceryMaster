# Connect both phones

The device-only version needs no setup. These steps enable the connected household and receipt scanning.

## 1. Create a Supabase project

1. Create a project at [Supabase](https://supabase.com/dashboard). Keep its database password private.
2. In the project's SQL Editor, run the SQL files in `supabase/migrations/` in filename order, once each. Existing projects should run only migrations they have not applied yet. Alternatively, link the Supabase CLI and run `supabase db push`.
3. Under Authentication, keep email/password authentication and email confirmation enabled. Configure the Site URL and redirect allowlist for the final HTTPS app URL. For local testing, also allow `http://localhost:5173` and `http://127.0.0.1:5173`.
4. Confirm that `households` is enabled for Realtime; the migration adds it to the `supabase_realtime` publication.
5. Copy the Project URL and **publishable key** from the project connection/API settings.

Do not share the database password, service-role/secret key, or personal access token in chat or GitHub.

## 2. Configure the frontend

Copy `.env.example` to `.env.local` and enter:

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
```

These values are compiled into the client bundle. Rebuild after changing them. The publishable key is not a replacement for RLS; run the migration before connecting.

## 3. Deploy over HTTPS

The app is a standard Vite static build:

- Build command: `npm ci && npm run build`
- Output directory: `dist`
- Configure both `VITE_SUPABASE_*` values in the hosting provider's build environment.
- Serve at the domain root. The manifest, icons and service worker currently use root paths; a GitHub Pages repository subpath requires a base-path adjustment first.
- Use HTTPS. Do not use `vite preview` as a production server.

Keep the same domain over time: device-only storage and installed PWAs belong to an origin. Data saved at localhost does not transfer to a deployed domain automatically. Export a backup before changing origins; import is planned. The first connected household can be created from the device list on that same origin.

## 4. Create your household

1. Open the deployed app and choose **Connect your household**.
2. Create your own account. Confirm the email, then sign in.
3. Choose **Create our household**. This copies the current device list to the new household.
4. Generate a partner invitation code.
5. Your wife opens the same app URL, creates and confirms her own account, signs in, and enters that code under **Join household**.

The code is single use and expires after 24 hours. Each account can belong to one household; each household has up to two members. Joining keeps the prior device-only list separate rather than automatically merging it.

## 5. Enable Gemini receipt scanning

Deploy `supabase/functions/scan-receipt/index.ts` using the Supabase Edge Functions dashboard or CLI. Use the project's function configuration (`verify_jwt = false`); the handler explicitly validates the bearer token with Supabase Auth before any Gemini call. Never remove that in-function authentication check.

Set these **function secrets**, not frontend build variables:

| Secret | Value |
| --- | --- |
| `GEMINI_API_KEY` | Your Gemini API key |
| `GEMINI_MODEL` | An available image-capable model supporting JSON structured output in your Google project |
| `APP_ORIGINS` | Exact allowed origins separated by commas, e.g. `https://YOUR_APP_DOMAIN,http://127.0.0.1:5173` |

Use the Supabase dashboard secret fields to avoid exposing keys in shell history. Do not prefix Gemini secrets with `VITE_`. `SUPABASE_URL` and `SUPABASE_ANON_KEY` are provided to Edge Functions by Supabase.

The function validates sessions and household membership, caps image size, and allows 20 scan attempts per user per hour. Gemini free-tier quota and model availability depend on your Google project. Failed provider calls can consume a scan attempt.

Supported photo formats: JPEG, PNG, WebP, up to 6 MiB. HEIC must be converted or captured as a compatible format. A clear, straight photo works best. Photos are sent to Gemini for extraction; original images are not saved by the app. Review names, total line prices, store, currency, and list matches before saving. Ambiguous matches are left for you to choose.

## 6. Install on the phones

**iPhone:** open the HTTPS URL in Safari, tap Share, choose Add to Home Screen, enable Open as Web App if shown, and tap Add.

**Android:** open the HTTPS URL in Chrome and choose Install app / Add to Home screen from its menu.

The first online visit caches the application and local fonts. Lists remain usable offline; household edits wait in the device outbox and synchronize after reconnecting. Receipt recognition needs a connection. Server push reminders are not implemented in this first version.

## 7. Smoke test with real accounts

Before relying on the shared version:

1. Add an item on one phone and confirm it appears on the other.
2. Add different items on both phones at once; confirm both remain.
3. Go offline, add an item, close/reopen the app, reconnect and confirm sync.
4. Confirm an unrelated account cannot read the household or join without a valid invitation.
5. Mark an item bought; verify a blank store cannot be submitted and a blank price saves as “Not recorded”.
6. Scan a receipt; review the prices/matches and confirm the selected purchases save once.
7. Reload from the Home Screen and verify history and the next due date for your chosen repeat interval.

The local test suite covers domain rules, queued sync and PostgreSQL policies. Actual email delivery, Realtime, function deployment, camera behavior on physical iOS/Android devices, Gemini extraction, and Safari offline behavior require these hosted checks.

## Next milestones

- Server-scheduled Web Push reminders (iOS requires Home Screen installation, permission and iOS 16.4+).
- Private original-receipt storage and viewing.
- Backup import, item editing and account recovery.
