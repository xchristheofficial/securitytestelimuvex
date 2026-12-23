// Differences between the web app and the installed native shells, all in one place.
import { Capacitor } from '@capacitor/core';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const isMobile = Capacitor.isNativePlatform();
export const isNative = isTauri || isMobile;
export const API_BASE: string = isNative ? (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '') : '';

/** Native shells cannot use cookies across origins, so the session token lives in the system keychain. */
let token: string | null = null;
/** Where links sent to other people should open. Inside an app, `location` is the app itself. */
export const WEB_ORIGIN = API_BASE || location.origin;

export async function loadToken(): Promise<void> {
  if (isTauri) token = await (await import('@tauri-apps/api/core')).invoke<string | null>('token_get').catch(() => null);
  else if (isMobile) token = await (await import('@aparajita/capacitor-secure-storage')).SecureStorage.getItem('session').catch(() => null);
}
export async function saveToken(value: string | null): Promise<void> {
  token = value;
  if (isTauri) await (await import('@tauri-apps/api/core')).invoke('token_set', { value });
  else if (isMobile) { const { SecureStorage } = await import('@aparajita/capacitor-secure-storage'); value ? await SecureStorage.setItem('session', value) : await SecureStorage.removeItem('session'); }
}
export const authHeaders = (): Record<string, string> => (isNative ? { 'x-evx-client': 'native', ...(token ? { authorization: `Bearer ${token}` } : {}) } : {});

/** Hand a file to the person. Browsers and desktop shells download it. */
export async function saveBlob(blob: Blob, name: string): Promise<void> {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
