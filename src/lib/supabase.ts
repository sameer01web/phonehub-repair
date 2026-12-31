import { createClient } from "@supabase/supabase-js";

const env = typeof import.meta !== "undefined" && (import.meta as any).env
  ? (import.meta as any).env
  : ((typeof globalThis !== "undefined" && (globalThis as any).process?.env) || {});

const url = (
  env.VITE_SUPABASE_URL ||
  env.NEXT_PUBLIC_SUPABASE_URL
) as string | undefined;

const key = (
  env.VITE_SUPABASE_ANON_KEY ||
  env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  env.NEXT_PUBLIC_SUPABASE_ANON_KEY
) as string | undefined;

export const isSupabaseConfigured = Boolean(
  url && key && !url.includes("YOUR-PROJECT")
);

// Remove any legacy localStorage auth tokens so closing browser/tab requires re-login
if (typeof window !== "undefined") {
  try {
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith("sb-") && k.endsWith("-auth-token")) {
        window.localStorage.removeItem(k);
      }
    }
  } catch {
    // ignore storage errors
  }
}

export const supabase = isSupabaseConfigured
  ? createClient(url!, key!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        storage: typeof window !== "undefined" ? window.sessionStorage : undefined,
      },
    })
  : null;

