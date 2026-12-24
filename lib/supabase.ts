import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/**
 * 環境変数が未設定の場合は null を返し、アプリはデモモード
 * （この端末のlocalStorage保存）で動く。秘密鍵（service role）は
 * クライアントに入れないこと。
 *
 * auth設定は既定値でも同じだが、「一度ログインしたら次回以降は
 * ログイン画面を挟まない」ことを保証するため明示する:
 * - persistSession: セッション（リフレッシュトークン）をlocalStorageに
 *   保存し、アプリを開き直してもログイン状態を保つ
 * - autoRefreshToken: アクセストークンの期限切れ前に自動で更新する
 * - detectSessionInUrl: 確認メールのリンクから戻ったときに
 *   URL内のセッションを取り込む
 * storageKeyは既定のままにする（変えると保存済みセッションが
 * 読めなくなり、全員が一度ログインし直しになるため）。
 */
export const supabase: SupabaseClient | null =
  supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : null;

export const isDemoMode = supabase === null;
