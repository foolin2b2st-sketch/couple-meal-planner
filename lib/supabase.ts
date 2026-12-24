import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/**
 * 環境変数が未設定の場合は null を返し、アプリはデモモード
 * （この端末のlocalStorage保存）で動く。秘密鍵（service role）は
 * クライアントに入れないこと。
 */
export const supabase: SupabaseClient | null =
  supabaseUrl && supabaseAnonKey ? createClient(supabaseUrl, supabaseAnonKey) : null;

export const isDemoMode = supabase === null;
