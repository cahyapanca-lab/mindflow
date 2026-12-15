# MindFlow

MindFlow is an offline-first mind-mapping workspace. The editor keeps working without an internet connection and stores the workspace in IndexedDB. Supabase cloud sync is optional.

## Local development

```bash
npm install
npm run dev
```

## Offline storage

- Workspace data is saved in IndexedDB in the browser.
- A localStorage copy is kept as a compatibility backup.
- Existing workspaces are migrated from localStorage to IndexedDB when the app starts.
- No account or network connection is required for local editing.

## Optional cloud sync

1. Create or select a dedicated Supabase project for MindFlow.
2. Run the SQL migration in `supabase/migrations/` in that project's SQL editor.
3. Add these Vercel Environment Variables for Preview and Production:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY` (publishable/anon key only; never use service_role in the browser)
4. Redeploy the Vercel project.
5. Use **Cloud Sync** in the app to sign in or create an account, then synchronize.

The migration enables Row Level Security and scopes each map row to its authenticated owner. Cloud sync currently uses timestamp-based last-write-wins reconciliation. Keep an export backup before testing sync across devices. Deletion tombstones and real-time collaboration are planned follow-up work.

## Build

```bash
npm run build
npm run preview
```


## MindFlow cloud project

- Supabase project: `MindFlow`
- Project reference: `srunulfufmdjswugsvyx`
- Region: Singapore (`ap-southeast-1`)
- Database migration: `supabase/migrations/20261216000100_create_mindflow_maps.sql`
- Vercel environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are configured for Preview, Production, and Development.
