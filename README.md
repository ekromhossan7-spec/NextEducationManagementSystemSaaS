# EduManage SaaS — Next.js & Cloudflare Edition

Multi-tenant Education Management System SaaS built with **Next.js (App Router)**, **React 19**, **Tailwind CSS v4**, and **libSQL / Turso**.

## Architecture

- **Frontend (`src/app/`, `src/views/`, `src/components/`, `src/context/`)**: Next.js App Router single-entry client application preserving the centralized Sign-In / First-Run Super Admin setup flow and all role-based portals (`SuperAdminDashboard`, `OrgAdminDashboard`, `TeacherDashboard`, `GuardianDashboard`, `StudentDashboard`, `ProfilePage`).
- **Backend API (`src/app/api/[[...route]]/route.ts`, `src/server/`)**: Native Next.js App Router Route Handler dispatching all `/api/*` endpoints through `NextApiRouter`, including session/Bearer auth, CSRF checks, AES-256-GCM secret encryption, academic management, attendance, examinations & online tests, student fee billing & general ledger, income/expense accounting, bulk CSV import, platform announcements, login-page customization, and UI theming.
- **Database (`src/server/db.ts`)**: `@libsql/client` supporting remote **Turso** (`TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`) for Cloudflare Workers / serverless production and local SQLite (`data/edumanage.db`) for local Node.js development.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. On first launch without `SUPER_ADMIN_PASSWORD` configured, use the built-in Super Admin setup screen to claim the platform administrator account.

## Deploying to Cloudflare Workers

1. Configure your Turso database (`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`) and `SESSION_SECRET` as Cloudflare Workers secrets:
   ```bash
   npx wrangler secret put TURSO_DATABASE_URL
   npx wrangler secret put TURSO_AUTH_TOKEN
   npx wrangler secret put SESSION_SECRET
   ```
2. In **Cloudflare Workers Builds** (Git integration), configure:
   - **Build command**: `npx @opennextjs/cloudflare build`
   - **Deploy command**: `npx @opennextjs/cloudflare deploy`
   Or run manually:
   ```bash
   npm run cf:deploy
   ```
   (`open-next.config.ts` and `wrangler.jsonc` are configured with `@opennextjs/cloudflare` and `nodejs_compat`.)
