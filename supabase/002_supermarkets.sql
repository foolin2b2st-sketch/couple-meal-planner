-- ============================================================
-- 002_supermarkets.sql（2/4）: スーパーと店舗ごとの価格
-- 価格は店頭で手入力して更新する前提です（実店舗価格の自動配信元はありません）。
-- updated_at で「いつの価格か」が分かります。
-- ============================================================

create table if not exists public.supermarkets (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text,
  lat double precision,
  lon double precision,
  osm_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.supermarkets add column if not exists address text;
alter table public.supermarkets add column if not exists lat double precision;
alter table public.supermarkets add column if not exists lon double precision;
alter table public.supermarkets add column if not exists osm_id text;
-- よく使うお店とチラシリンク（詳細は 005_favorite_stores.sql）
alter table public.supermarkets add column if not exists is_favorite boolean not null default false;
alter table public.supermarkets add column if not exists flyer_url text;
create unique index if not exists supermarkets_osm_id_key
  on public.supermarkets (osm_id) where osm_id is not null;

create table if not exists public.ingredient_prices (
  id uuid primary key default gen_random_uuid(),
  supermarket_id uuid not null references public.supermarkets (id) on delete cascade,
  name text not null,
  category text not null default 'その他',
  unit text not null default '1個',
  normal_price int not null default 0,
  sale_price int,
  is_on_sale boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (supermarket_id, name)
);
create index if not exists ingredient_prices_store_idx
  on public.ingredient_prices (supermarket_id);

-- app_settings.selected_supermarket_id の外部キー（未設定なら追加）
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'app_settings_selected_supermarket_fk'
  ) then
    alter table public.app_settings
      add constraint app_settings_selected_supermarket_fk
      foreign key (selected_supermarket_id)
      references public.supermarkets (id) on delete set null;
  end if;
end $$;

do $$
declare
  t text;
begin
  foreach t in array array['supermarkets', 'ingredient_prices']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_member_all', t);
    execute format(
      'create policy %I on public.%I for all to authenticated '
      || 'using (public.is_household_member()) '
      || 'with check (public.is_household_member())',
      t || '_member_all', t
    );
  end loop;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'ingredient_prices'
  ) then
    alter publication supabase_realtime add table public.ingredient_prices;
  end if;
end $$;
