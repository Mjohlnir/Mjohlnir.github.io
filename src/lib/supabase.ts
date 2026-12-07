import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface AtlasPublicConfig {
  siteUrl: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
}

const DEFAULT_CONFIG: AtlasPublicConfig = {
  siteUrl: 'https://mjohlnir.github.io/',
  supabaseUrl: 'https://wxvbhgjjhxvunhagwliy.supabase.co',
  supabaseAnonKey: 'sb_publishable_lLvE0ZcqAyyC7ttc0p4eLw_uT1PHIB7',
};

export function getAtlasConfig(): AtlasPublicConfig {
  return {
    siteUrl: import.meta.env.VITE_SITE_URL || DEFAULT_CONFIG.siteUrl,
    supabaseUrl: import.meta.env.VITE_SUPABASE_URL || DEFAULT_CONFIG.supabaseUrl,
    supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY || DEFAULT_CONFIG.supabaseAnonKey,
  };
}

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!client) {
    const cfg = getAtlasConfig();
    client = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return client;
}
