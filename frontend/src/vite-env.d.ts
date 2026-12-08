/// <reference types="vite/client" />


interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  /** Public website origin (e.g. https://rawescape.in) for canonical and OpenGraph URLs. */
  readonly VITE_PUBLIC_SITE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
