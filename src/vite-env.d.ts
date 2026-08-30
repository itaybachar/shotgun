/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Google Maps key baked in at deploy time so visitors don't need one.
   * Browser-visible by necessity; protect it with HTTP-referrer restrictions
   * and daily quota caps, not secrecy.
   */
  readonly VITE_GMAPS_KEY?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
