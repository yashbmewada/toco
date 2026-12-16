/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Family sharing relay, for example https://toco-relay.example.workers.dev. Empty turns live sharing off. */
  readonly VITE_RELAY_URL?: string
}
