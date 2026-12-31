/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base address of the Decoy API, including /api/v1. */
  readonly VITE_API_URL?: string;
  /** Development only: run the in-browser mock API. */
  readonly VITE_USE_MOCKS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
