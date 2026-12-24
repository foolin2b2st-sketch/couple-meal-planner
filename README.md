# ふたりごはんプランナー

りんこさんと彼が、それぞれの iPhone で同じ URL を開いて
献立と買い物リストを共有・同期できる Web アプリです。

- 本番 URL: https://couple-meal-planner-lemon.vercel.app
  （`couple-meal-planner.vercel.app` は別物なので送らないこと）
- 構成: Next.js 15 / React 19 / Tailwind CSS / Supabase Auth・Postgres・Realtime
- GitHub: foolin2b2st-sketch/couple-meal-planner
- Vercel プロジェクト: couple-meal-planner（GitHub 連携済み）
- Supabase Project URL: https://hukbkzafokjqegburywz.supabase.co

## できること

- **献立候補**: 予算・日数（1〜7日・2人分）・冷蔵庫の食材・ジャンル・調理時間・
  お気に入りで絞り込み。候補カードに材料費概算（材料内訳つき）、
  「これにする」「この日だけ入れ替え」「シャッフル」。
- **材料費概算**: 選択中のスーパーの価格で計算。店舗価格が未登録の食材は
  平均価格で補完し「概算」と表示。価格の最終更新日も表示。
- **近くのスーパー**: iPhone の位置情報 + OpenStreetMap（Overpass API）で
  近くの店を最大6件表示してその場で選択。価格は店ごとに登録。
- **ふたり共通のお気に入り**: ハートで保存、一覧から献立へ。候補でも優先表示。
- **リンクからレシピ追加**: URL を貼るとカード化して元のページへ遷移できる。
  schema.org Recipe（JSON-LD）があるサイトは材料・人数・時間を自動取り込み。
  Instagram リール等の SNS はリンクカード＋料理名・材料の手入力
  （公式仕組みでは材料やキャプションを取得できないため）。
  材料未入力のものは予算候補に入らず「作りたいリスト」に入る。
- **買い物リスト**: カテゴリ整理、一括チェック／解除、LINE 共有用コピー。
  献立・買い物チェック・お気に入りは Realtime で双方向同期。
- **基本レシピ33品**（日本家庭料理、2人分）と、TheMealDB から
  週次で最大8品追加する GitHub Actions（重複除外、分量が読めるものだけ）。
- **iPhone ホーム画面追加**用のマニフェストとアイコン同梱。
- 献立からクックパッドの料理名検索、または登録済み掲載元レシピへ移動。

### 価格について（正直な前提）

実店舗価格の自動配信元はありません。スーパーの価格は公開 API がないことが
多いため、**店頭で価格をタップして直す**運用が前提です。
未登録の食材は平均価格で概算し、その旨と価格の更新日を表示します。

## セットアップ手順（本番反映）

### 1. Supabase に SQL を適用する

Supabase ダッシュボード → SQL Editor で、次の順に実行します。
すべて冪等で、再実行しても既存データは消えません。

1. `supabase/setup.sql`
2. `supabase/002_supermarkets.sql`
3. `supabase/003_expand_recipes.sql`
4. `supabase/004_search_recipes.sql`

### 2. 共有メンバー2人を登録する ★2人のメールをここに入れる★

`setup.sql` 実行後、SQL Editor で2人のログイン用メールアドレスを登録します。
この2アカウントだけが共有データにアクセスできます（RLS）。

```sql
insert into public.household_members (email, display_name) values
  ('りんこさんのメール', 'りんこ'),
  ('彼のメール', '彼')
on conflict (email) do nothing;
```

### 3. アカウントを作る

アプリのログイン画面で、2人がそれぞれ「新規登録」から
上記メールアドレス＋パスワードで登録します。
登録後は、Supabase ダッシュボード → Authentication → Settings で
**新規登録（Allow new users to sign up）をオフ**にするのがおすすめです
（登録外アカウントは RLS でも拒否されます）。

### 4. Vercel の環境変数

Vercel プロジェクト `couple-meal-planner` の Production に設定済みです。
未設定の場合は Project Settings → Environment Variables に追加します。

| 変数 | 値 |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://hukbkzafokjqegburywz.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase の anon（公開）キー |

秘密鍵（service_role）はクライアントや Vercel の公開環境変数に入れないこと。

### 5. デプロイと同期確認

GitHub の `main` に反映されると Vercel が自動デプロイします。
2台の iPhone で本番 URL を開き、それぞれログインして、
片方で献立作成・買い物チェック → もう片方にすぐ反映されるか確認してください。

### iPhone ホーム画面への追加

1. Safari で本番 URL を開く
2. 共有ボタン（□に↑）をタップ
3. 「ホーム画面に追加」を選ぶ

## 週次レシピ取り込み（GitHub Actions）

`.github/workflows/weekly-recipes.yml` が毎週月曜 09:00 JST に
`scripts/import-themealdb.mjs` を実行し、TheMealDB から最大8品を追加します。

GitHub リポジトリ → Settings → Secrets and variables → Actions に
次の2つを登録してください（サーバー側シークレット）。

| Secret | 値 |
|---|---|
| `SUPABASE_URL` | `https://hukbkzafokjqegburywz.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase の service_role キー（秘密鍵） |

## ローカル開発

```bash
npm install
cp .env.example .env.local   # anon キーを入れる。空のままだとデモモード
npm run dev
npm run build
```

環境変数が未設定の場合は**デモモード**になり、この端末の localStorage に
保存されます（共有・同期はされません）。画面確認用です。

## 未実装・次のステップ

- 実店舗価格の自動更新（配信元が未設定。レシート／チラシ写真からの取り込みは将来案）
- Instagram リールの材料自動抽出（キャプション貼り付け解析は将来案）
- 店舗間の価格比較表示（データ構造は店舗別価格を持っているので追加可能）
- 献立のカレンダー表示、作った履歴・評価による候補の学習
- 彼も Muse を使う場合の Muse 同士の連携（改良リクエスト共有など）
