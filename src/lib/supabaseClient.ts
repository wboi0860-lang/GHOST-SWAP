import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;
let configPromise: Promise<{ supabaseUrl: string; supabaseAnonKey: string }> | null = null;

async function fetchPublicSupabaseConfig(): Promise<{
  supabaseUrl: string;
  supabaseAnonKey: string;
}> {
  if (!configPromise) {
    configPromise = (async () => {
      const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
      const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';
      if (envUrl && envKey) {
        return { supabaseUrl: envUrl, supabaseAnonKey: envKey };
      }

      const res = await fetch('/api/auth/config');
      if (!res.ok) {
        throw new Error('Could not load Google sign-in configuration.');
      }
      const data = (await res.json()) as {
        supabaseUrl?: string;
        supabaseAnonKey?: string;
      };
      return {
        supabaseUrl: (data.supabaseUrl || '').trim(),
        supabaseAnonKey: (data.supabaseAnonKey || '').trim(),
      };
    })();
  }
  return configPromise;
}

export async function getBrowserSupabaseClient(): Promise<SupabaseClient> {
  if (cachedClient) return cachedClient;

  const { supabaseUrl, supabaseAnonKey } = await fetchPublicSupabaseConfig();
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error(
      'Google Sign-In requires SUPABASE_URL and SUPABASE_ANON_KEY in Settings -> Secrets.',
    );
  }

  cachedClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      flowType: 'pkce',
      detectSessionInUrl: true,
      persistSession: true,
      autoRefreshToken: true,
    },
  });
  return cachedClient;
}

export async function signOutSupabaseGoogle(): Promise<void> {
  try {
    if (!cachedClient) {
      const { supabaseUrl, supabaseAnonKey } = await fetchPublicSupabaseConfig();
      if (!supabaseUrl || !supabaseAnonKey) return;
      cachedClient = createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          flowType: 'pkce',
          detectSessionInUrl: false,
          persistSession: true,
          autoRefreshToken: true,
        },
      });
    }
    await cachedClient.auth.signOut();
  } catch {
    // Ignore client sign-out errors if Supabase is not configured
  }
}
