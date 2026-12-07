import { createBrowserClient } from '@supabase/ssr';

/**
 * Optional browser client for a future cloud-sync layer.
 * CuePilot's playback and cue pads do not require Supabase credentials.
 */
export function createCuePilotSupabaseClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) return null;
  return createBrowserClient(url, anonKey);
}
