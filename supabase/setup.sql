-- ============================================================
-- ふたりごはんプランナー setup.sql（1/4）
-- Supabase ダッシュボード > SQL Editor で、この順に実行してください:
--   setup.sql → 002_supermarkets.sql → 003_expand_recipes.sql → 004_search_recipes.sql
-- すべて冪等です。再実行しても既存データは消えません（DROPしません）。
-- ============================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------
-- 共有メンバー（許可する2アカウント）
-- ★ ここに2人のログイン用メールアドレスを入れて実行してください ★
-- 例:
--   insert into public.household_members (email, display_name) values
--     ('rinko@example.com', 'りんこ'),
--     ('partner@example.com', '彼')
--   on conflict (email) do nothing;
-- ------------------------------------------------------------
create table if not exists public.household_members (
  email text primary key,
  display_name text,
  created_at timestamptz not null default now()
);

-- ログインユーザーが共有メンバーかどうか（RLSポリシーから使う）
create or replace function public.is_household_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.household_members
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ------------------------------------------------------------
-- 基本テーブル（旧版テーブルがある場合は列を足すだけ）
-- ------------------------------------------------------------
create table if not exists public.app_settings (
  id int primary key check (id = 1),
  supermarket_name text not null default 'いつものスーパー',
  selected_supermarket_id uuid,
  updated_at timestamptz not null default now()
);
alter table public.app_settings add column if not exists supermarket_name text not null default 'いつものスーパー';
alter table public.app_settings add column if not exists selected_supermarket_id uuid;
alter table public.app_settings add column if not exists updated_at timestamptz not null default now();
insert into public.app_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.ingredients (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  category text not null default 'その他',
  unit text not null default '1個',
  normal_price int not null default 0,
  sale_price int,
  is_on_sale boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.ingredients add column if not exists category text not null default 'その他';
alter table public.ingredients add column if not exists unit text not null default '1個';
alter table public.ingredients add column if not exists normal_price int not null default 0;
alter table public.ingredients add column if not exists sale_price int;
alter table public.ingredients add column if not exists is_on_sale boolean not null default false;
alter table public.ingredients add column if not exists updated_at timestamptz not null default now();
create unique index if not exists ingredients_name_key on public.ingredients (name);

create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  title text not null unique,
  category text not null default 'その他',
  cook_time int not null default 20,
  items jsonb not null default '[]'::jsonb,
  steps jsonb not null default '[]'::jsonb,
  emoji text default '🍽️',
  servings int not null default 2,
  source_url text,
  source_name text,
  image_url text,
  external_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.recipes add column if not exists category text not null default 'その他';
alter table public.recipes add column if not exists cook_time int not null default 20;
alter table public.recipes add column if not exists items jsonb not null default '[]'::jsonb;
alter table public.recipes add column if not exists steps jsonb not null default '[]'::jsonb;
alter table public.recipes add column if not exists emoji text default '🍽️';
alter table public.recipes add column if not exists servings int not null default 2;
alter table public.recipes add column if not exists source_url text;
alter table public.recipes add column if not exists source_name text;
alter table public.recipes add column if not exists image_url text;
alter table public.recipes add column if not exists external_id text;
alter table public.recipes add column if not exists created_at timestamptz not null default now();
alter table public.recipes add column if not exists updated_at timestamptz not null default now();
create unique index if not exists recipes_title_key on public.recipes (title);
create unique index if not exists recipes_external_id_key
  on public.recipes (external_id) where external_id is not null;

create table if not exists public.meal_plans (
  id uuid primary key default gen_random_uuid(),
  day_label text not null,
  recipe_id uuid references public.recipes (id) on delete cascade,
  assignee text not null default 'ふたりで',
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.meal_plans add column if not exists sort_order int not null default 0;
alter table public.meal_plans add column if not exists created_at timestamptz not null default now();

create table if not exists public.shopping_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null default 'その他',
  amount_text text not null default '',
  estimated_price int not null default 0,
  checked boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.shopping_items add column if not exists category text not null default 'その他';
alter table public.shopping_items add column if not exists amount_text text not null default '';
alter table public.shopping_items add column if not exists estimated_price int not null default 0;
alter table public.shopping_items add column if not exists checked boolean not null default false;
alter table public.shopping_items add column if not exists created_at timestamptz not null default now();

-- ------------------------------------------------------------
-- RLS: 共有メンバー2人だけが読み書きできる
-- ------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'household_members', 'app_settings', 'ingredients',
    'recipes', 'meal_plans', 'shopping_items'
  ]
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

-- Realtime（献立・買い物チェックの双方向同期）
do $$
declare
  t text;
begin
  foreach t in array array['meal_plans', 'shopping_items', 'recipes', 'app_settings']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
