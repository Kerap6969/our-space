# OUR SPACE — Foundation

A React + TypeScript + Vite starter for a private two-person space.

## Run locally
1. Install Node.js (LTS).
2. Extract this folder.
3. Open a terminal in this folder and run:
   ```bash
   npm install
   ```
4. Copy `.env.example` to `.env.local`.
5. Add your Supabase Project URL and anon/publishable key.
6. Run the SQL in `supabase/schema.sql` in Supabase SQL Editor.
7. Create the two users manually in Supabase Dashboard > Authentication > Users.
8. Create a row in `spaces`, then add both user IDs to `space_members` (one admin, one member), and create their `profiles` rows.
9. Start:
   ```bash
   npm run dev
   ```

## Deploy to Render
- Push this folder's contents to a GitHub repository.
- Render > New > Static Site > connect the repository.
- Build Command: `npm install && npm run build`
- Publish Directory: `dist`
- Add environment variables:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY`

## Current scope
- Working responsive dashboard and navigation for all 14 sections.
- Supabase email/password login.
- Supabase schema starter for profiles, a single shared space, shared diary, and shared cat state.
- The 14 feature pages are scaffolds, not yet full implementations.
- Second account is created manually in Supabase Dashboard. Do not put service-role credentials in frontend code.

## Important
This starter does not yet enforce the two-member limit by itself. Provision only two users and add both to `space_members`; use a trusted server/Edge Function for any future admin invitation workflow.
