# enGroceryMaster

A shared shopping list for a household, designed for iPhone and Android.

## Planned features

- Shared lists with live updates between household members.
- User-defined categories; every item belongs to exactly one category.
- Mark purchases complete only after recording the store and price.
- Photograph or upload receipts, extract items, prices and store with Gemini, and review matches before marking items bought.
- Per-item recurring purchase schedules, including weekly reminders.

## Proposed stack (pending final selection)

- React, TypeScript and Vite for an installable Progressive Web App (PWA).
- Supabase Auth, Postgres, Realtime and private Storage for household accounts, synchronization and receipts.
- Server-side functions for Gemini receipt extraction; API keys stay on the server.
- Service worker and IndexedDB for offline lists and queued edits.
- Scheduled server jobs and Web Push for reminders.

## Installation approach

Host over HTTPS. On iPhone, open the URL in Safari and choose Share > Add to Home Screen. On Android, install from a supporting browser. No public app-store release is required.

On iPhone, push notifications require iOS 16.4 or later, Home Screen installation and notification permission. Reminders use a server scheduler; the app does not rely on background browser timers. Receipt recognition needs connectivity.

## Project status

Planning only. No application, backend or deployment has been implemented.

## Data and secrets

The source repository is intended to be public. Shopping data, receipt images and API credentials must remain private. Enforce household membership with database and storage access policies. Never commit credentials or real receipts.
