/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SPOTIFY_CLIENT_ID: string
  readonly VITE_REDIRECT_URI: string
  readonly VITE_API_BASE_URL?: string
  /** Set to "true" to mount the Nichebot chat widget; off by default. */
  readonly VITE_CHAT_ENABLED?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
