-- ============================================================
-- 005_favorite_stores.sql: よく使うお店（ふたり共通）とチラシリンク
-- supermarkets に is_favorite / flyer_url を追加します。
-- 価格の自動取得はしません。チラシ（公式/トクバイ）を見ながら
-- ingredient_prices へ手入力した実価格だけを特売として扱います。
-- ============================================================

alter table public.supermarkets
  add column if not exists is_favorite boolean not null default false;
alter table public.supermarkets
  add column if not exists flyer_url text;

-- よく使うお店の変更もふたりの画面へ即時反映する
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'supermarkets'
  ) then
    alter publication supabase_realtime add table public.supermarkets;
  end if;
end $$;
