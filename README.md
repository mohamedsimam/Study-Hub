# STUDY HUB — Personal Academic Management System

Personal academic planner, daily tracker, timetable, six-term chapter syllabus, full-screen study timer, examination analytics, notifications, and multi-profile student accounts (`Asia/Colombo`).

## Stack

- **Framework**: Next.js 16 (App Router) + React 19 + TypeScript + Tailwind CSS v4
- **Database**: Supabase PostgreSQL (with local JSON fallback for offline/local desktop dev only)
- **Charts & UI**: Recharts + Lucide React + Light/Dark theme switcher
- **Installable PWA**: Service worker (`/sw.js`), Web App Manifest (`/manifest.webmanifest`), and Web Push notifications

## Local Development

```bash
npm install
cp .env.local.example .env.local
npm run dev
```

Generate the combined Supabase SQL setup script if needed:

```bash
node scripts/write-supabase-setup.mjs
```

Run `data/supabase-setup.sql` (or, in order: `supabase/migrations/001_initial_schema.sql`, `002_profiles_and_auth.sql`, `003_units_subchapters_347_maths_split.sql`, `004_task_start_date.sql`) in your Supabase SQL Editor. All migrations are idempotent (safe to re-run).

## Deploying from GitHub to Netlify

> **Note:** GitHub Pages only hosts static HTML/CSS/JS and cannot run Next.js API routes (`/api/**`), PostgreSQL sessions, or authentication. Connect this GitHub repository to **Netlify** (free tier works cleanly with SSR + API routes via `netlify.toml`).

1. Push your repository to GitHub:
   ```bash
   git push -u origin main
   ```
2. In **Netlify**, click **Add new site → Import an existing project → GitHub** and select `mohamedsimam/Study-Hub`.
3. Netlify reads [`netlify.toml`](./netlify.toml) automatically (`npm run build`, `.next`, Node 20).
4. **Before deploying (or right after importing)**, go to **Site configuration → Environment variables** and add:
   - `NEXT_PUBLIC_SUPABASE_URL` — your Supabase project URL
   - `SUPABASE_SERVICE_ROLE_KEY` (or both `SUPABASE_PUBLISHABLE_KEY` + `STUDY_HUB_DB_GATE` matching `.env.local` / `data/supabase-setup.sql`)
   - `STUDY_HUB_SESSION_SECRET` — any random 32+ character string for signing login cookies
   - Optional Web Push keys: `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`
5. Click **Trigger deploy → Clear cache and deploy site**.

Without the Supabase environment variables in Netlify, the serverless `/var/task` filesystem cannot store local JSON files, so sign up/sign in will prompt you to add those environment variables.
