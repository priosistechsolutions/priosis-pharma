# PRIOSIS PHARMA

Multi-tenant pharmacy website, custom domain, and FSDA compliance platform.

## Phase 1 Foundation

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui, Lucide Icons, React Router
- **Backend:** Supabase PostgreSQL (19 core normalized tables + `integration_tokens` + `rate_limit_buckets`), Row Level Security (RLS), Supabase Auth, Supabase Storage, Deno Edge Functions
- **Hosting & Multi-Tenant Routing:** Vercel (`api/resolve-tenant.ts`, `vercel.json`)

## Setup

1. Copy `.env.example` to `.env.local` and supply your Supabase project URL and anon key:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - Server-only secrets (`SUPABASE_SERVICE_ROLE_KEY`, `VERCEL_API_TOKEN`, `GOOGLE_CLIENT_SECRET`, etc.) belong in Vercel / Supabase Edge Function secrets only—never prefix secrets with `VITE_`.

2. Apply PostgreSQL migrations in order against your Supabase project (`npx supabase link` then `npx supabase db push`, or run in Supabase SQL Editor):
   - `supabase/migrations/0001_core_schema.sql`
   - `supabase/migrations/0002_rls_and_security.sql`
   - `supabase/migrations/0003_seed_subscription_plans.sql`

3. Bootstrap the first `super_admin` securely via Supabase SQL Editor after creating the user in Supabase Auth:
   ```sql
   UPDATE public.profiles
   SET role = 'super_admin', is_active = true
   WHERE lower(email) = lower('your-admin-email@example.com');
   ```

## Scripts

- `npm run dev` — Start local Vite development server
- `npm run typecheck` — Strict TypeScript check
- `npm run lint` — ESLint validation
- `npm run test:run` — Run Vitest security, RBAC, isolation, and UI guard suite
- `npm run build` — Production build validation
