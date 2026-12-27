// Differences between the web app and the installed native shells, all in one place.
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { toast } from '../ui/feedback.tsx';

const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const isMobile = Capacitor.isNativePlatform();
export const isNative = isTauri || isMobile;
export const API_BASE: string = isNative ? (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '') : '';

/** Native shells cannot use cookies across origins, so the session token lives in the system keychain. */
let token: string | null = null;
/** Where links sent to other people should open. Inside an app, `location` is the app itself. */
export const WEB_ORIGIN = API_BASE || location.origin;

const tauri = async () => (await import('@tauri-apps/api/core')).invoke;
const EXPORTS = 'exports';

export async function loadToken(): Promise<void> {
  if (isTauri) token = await (await tauri())<string | null>('token_get').catch(() => null);
  else if (isMobile) token = await (await import('@aparajita/capacitor-secure-storage')).SecureStorage.getItem('session').catch(() => null);
}
export async function saveToken(value: string | null): Promise<void> {
  token = value;
  try {
    if (isTauri) await (await tauri())('token_set', { value });
    else if (isMobile) { const { SecureStorage } = await import('@aparajita/capacitor-secure-storage'); value ? await SecureStorage.setItem('session', value) : await SecureStorage.removeItem('session'); }
  } catch { if (value) toast('This device would not store your sign-in safely, so you will need to sign in again next time.', 'bad'); }
  if (!value) await clearExports();
}
export const authHeaders = (): Record<string, string> => (isNative ? { 'x-evx-client': 'native', ...(token ? { authorization: `Bearer ${token}` } : {}) } : {});

/** Copies handed to the share sheet stay readable in the app's cache until removed. They may be report cards, so they go at the next start and at sign-out. */
async function clearExports(): Promise<void> {
  if (!isMobile) return;
  const { Directory, Filesystem } = await import('@capacitor/filesystem');
  await Filesystem.rmdir({ path: EXPORTS, directory: Directory.Cache, recursive: true }).catch(() => {});
}
export async function startNative(): Promise<void> {
  if (!isMobile) return;
  void clearExports();
  // The page runs behind the clock and battery. A dark strip there (styles.css) keeps their white text readable over any school colour.
  document.documentElement.classList.add('mobile');
  void SystemBars.setStyle({ style: SystemBarsStyle.Dark }).catch(() => {});
  const { App } = await import('@capacitor/app');
  // Android's back button. Without this it does nothing on the first page, and the app cannot be left.
  await App.addListener('backButton', ({ canGoBack }) => { if (canGoBack) history.back(); else void App.minimizeApp(); });
}

export const safeName = (n: string) => n.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[.\s]+/, '').slice(-120) || 'file';
const base64 = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = () => no(r.error); r.readAsDataURL(b); });

/** Hand a file to the person: a download in browsers, a save window on desktop, the share sheet on phones. */
export async function saveBlob(blob: Blob, name: string): Promise<void> {
  if (isTauri) { await (await tauri())('save_file', new Uint8Array(await blob.arrayBuffer()), { headers: { 'x-name': encodeURIComponent(safeName(name)) } }); return; }
  if (isMobile) {
    const [{ Directory, Filesystem }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
    const { uri } = await Filesystem.writeFile({ path: `${EXPORTS}/${Date.now()}/${safeName(name)}`, directory: Directory.Cache, data: await base64(blob), recursive: true });
    // Closing the share sheet without choosing anything is reported as an error, but nothing went wrong.
    await Share.share({ title: name, files: [uri] }).catch((e: any) => { if (!/cancel/i.test(String(e?.message ?? e))) throw e; });
    return;
  }
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** App webviews on phones have no print dialog, so the same page opens in the phone's browser, which has one. */
export function printPage(): void {
  if (isMobile) window.open(WEB_ORIGIN + location.pathname + location.search, '_blank');
  else print();
}
export const PRINT_LABEL = isMobile ? 'Open in browser to print' : 'Print';
export const CAMERA_SETTINGS = isMobile ? 'your phone’s settings, under Apps, ELIMUVEX, Permissions' : 'your browser settings';
