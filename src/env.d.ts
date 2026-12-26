/// <reference types="vite/client" />
/// <reference types="@dcloudio/types" />
/// <reference lib="es2022.intl" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  export default component
}

declare module '*.scss'

declare const __NOTE_VERSION__: string
declare const __NOTE_EXPORT_FONT__: string

declare module '*.svg' {
  const url: string
  export default url
}

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string
  readonly VITE_SUPABASE_MP_URL?: string
  readonly VITE_SUPABASE_KEY: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

interface Window {
  NoteHarmony?: {
    hasLocationPermission(): boolean
    setDark(dark: boolean): void
    exitApp(): void
    savePng(dataUrl: string, filename: string): Promise<'file' | 'cancel' | 'failed'>
    beginBackup(filename: string): Promise<'file' | 'cancel' | 'failed'>
    appendBackup(data: string): Promise<boolean>
    closeBackup(): Promise<boolean>
  }
}
