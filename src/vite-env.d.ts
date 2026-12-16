/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the realtime proxy Worker (Phase 3), e.g. http://localhost:8787 */
  readonly VITE_RT_BASE_URL?: string;
  /** Supabase (Phase 10). Anon/publishable key only, never the service-role key. */
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
}

/** package.json version, injected by vite.config.ts `define`. */
declare const __APP_VERSION__: string;

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
