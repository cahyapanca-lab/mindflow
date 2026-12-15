create table if not exists public.mindflow_maps (
  owner_id uuid not null references auth.users(id) on delete cascade,
  map_id text not null,
  payload jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (owner_id, map_id)
);

alter table public.mindflow_maps enable row level security;

drop policy if exists "Users can read their own MindFlow maps" on public.mindflow_maps;
create policy "Users can read their own MindFlow maps"
  on public.mindflow_maps for select
  to authenticated
  using ((select auth.uid()) = owner_id);

drop policy if exists "Users can insert their own MindFlow maps" on public.mindflow_maps;
create policy "Users can insert their own MindFlow maps"
  on public.mindflow_maps for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

drop policy if exists "Users can update their own MindFlow maps" on public.mindflow_maps;
create policy "Users can update their own MindFlow maps"
  on public.mindflow_maps for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "Users can delete their own MindFlow maps" on public.mindflow_maps;
create policy "Users can delete their own MindFlow maps"
  on public.mindflow_maps for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.mindflow_maps to authenticated;
