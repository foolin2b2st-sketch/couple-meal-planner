-- ============================================================
-- 004_search_recipes.sql（4/4）: お気に入り・検索・リンクレシピ補助
-- ============================================================

-- ふたり共通のお気に入り
create table if not exists public.favorite_recipes (
  recipe_id uuid primary key references public.recipes (id) on delete cascade,
  created_by text,
  created_at timestamptz not null default now()
);

alter table public.favorite_recipes enable row level security;
drop policy if exists favorite_recipes_member_all on public.favorite_recipes;
create policy favorite_recipes_member_all on public.favorite_recipes
  for all to authenticated
  using (public.is_household_member())
  with check (public.is_household_member());

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'favorite_recipes'
  ) then
    alter publication supabase_realtime add table public.favorite_recipes;
  end if;
end $$;

-- 検索（タイトル・カテゴリの部分一致を速くする）
create extension if not exists pg_trgm;
create index if not exists recipes_title_trgm_idx
  on public.recipes using gin (title gin_trgm_ops);
create index if not exists recipes_category_idx on public.recipes (category);

create or replace function public.search_recipes(q text)
returns setof public.recipes
language sql
stable
as $$
  select *
  from public.recipes
  where public.is_household_member()
    and (q is null or q = '' or title ilike '%' || q || '%' or category ilike '%' || q || '%')
  order by created_at desc;
$$;
