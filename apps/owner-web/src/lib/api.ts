/**
 * API client for the ELIMUVEX Owner Control Centre.
 * All calls go through the shared backend at the configured API base URL.
 * The token is stored in sessionStorage — never in localStorage or cookies,
 * so it does not persist beyond the browser tab and is not shared with
 * other applications on the same device.
 */

const API_BASE = (import.meta as any).env?.VITE_API_URL ?? '';

const TOKEN_KEY = 'evx_owner_token';

export function getToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  sessionStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  sessionStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

async function request<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {
    'x-evx': '1',
    'x-evx-client': 'web',
  };
  const token = getToken();
  if (token) headers['authorization'] = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';

  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  const data = text ? JSON.parse(text) : null;

  if (!res.ok) {
    const err = data?.error;
    throw new ApiError(res.status, err?.code ?? 'error', err?.message ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  get: <T = unknown>(path: string) => request<T>('GET', path),
  post: <T = unknown>(path: string, body?: unknown) => request<T>('POST', path, body),
  patch: <T = unknown>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  delete: <T = unknown>(path: string) => request<T>('DELETE', path),

  // Auth
  login: (identifier: string, password: string) =>
    request<{ token: string; user: { id: string; email: string; full_name: string } }>('POST', '/api/v1/auth/login', {
      identifier,
      password,
    }),

  // Platform overview
  overview: () => request<PlatformOverview>('GET', '/api/v1/platform/overview'),

  // Schools
  schools: (q?: string) => request<Paged<SchoolRow>>('GET', `/api/v1/platform/schools${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  createSchool: (body: { name: string; slug: string; currency: string; timezone: string; locale: string; country: string }) =>
    request<SchoolRow>('POST', '/api/v1/platform/schools', body),

  // Users
  users: (q?: string) => request<Paged<UserRow>>('GET', `/api/v1/platform/users${q ? `?q=${encodeURIComponent(q)}` : ''}`),

  // Devices
  devices: (q?: string) => request<Paged<DeviceRow>>('GET', `/api/v1/platform/devices${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  revokeDevice: (id: string) => request('DELETE', `/api/v1/platform/devices/${id}`),

  // Owners
  owners: () => request<OwnerRow[]>('GET', '/api/v1/platform/owners'),
  grantOwner: (user_id: string, display_name: string) =>
    request('POST', '/api/v1/platform/owners', { user_id, display_name }),
  revokeOwner: (userId: string) => request('DELETE', `/api/v1/platform/owners/${userId}`),

  // Permissions
  permissions: () => request<string[]>('GET', '/api/v1/platform/permissions'),

  // Monitoring
  monitorServer: () => request<MonitorServer>('GET', '/api/v1/platform/monitor/server'),
  monitorSync: () => request<SyncMonitor>('GET', '/api/v1/platform/monitor/sync'),

  // Backups
  backups: () => request<Paged<BackupRunRow>>('GET', '/api/v1/platform/backups'),
  backupSchedule: () => request<BackupSchedule>('GET', '/api/v1/platform/backups/schedule'),
  updateBackupSchedule: (body: { enabled?: boolean; interval_minutes?: number }) =>
    request<BackupSchedule>('PATCH', '/api/v1/platform/backups/schedule', body),
  backupDestinations: () => request<BackupDestination[]>('GET', '/api/v1/platform/backups/destinations'),
  addBackupDestination: (body: { kind: string; path: string; enabled: boolean }) =>
    request('POST', '/api/v1/platform/backups/destinations', body),
  removeBackupDestination: (id: string) => request('DELETE', `/api/v1/platform/backups/destinations/${id}`),
  runBackup: () => request('POST', '/api/v1/platform/backups/run'),
  restoreTests: () => request<Paged<RestoreTestRow>>('GET', '/api/v1/platform/backups/restore-tests'),

  // Audit
  audit: (size = 50) => request<Paged<AuditRow>>('GET', `/api/v1/platform/audit?size=${size}`),

  // AI
  aiSettings: () => request<AISettings>('GET', '/api/v1/platform/ai'),
  updateAISettings: (body: Record<string, unknown>) => request<AISettings>('PATCH', '/api/v1/platform/ai', body),

  // Settings
  settings: () => request<PlatformSetting[]>('GET', '/api/v1/platform/settings'),
  updateSetting: (key: string, value: unknown) =>
    request('PATCH', '/api/v1/platform/settings', { [key]: value }),
};

// ── Types ──────────────────────────────────────────────────────────

export interface PlatformOverview {
  schools: number;
  users: number;
  active_devices: number;
  pending_sync: number;
  last_backup: { status: string; started_at: string } | null;
  failed_backups_30d: number;
  platform_owners: number;
  database_size: string | null;
  version: number;
}

export interface SchoolRow { id: string; name: string; slug: string; currency: string; timezone: string; locale: string; country: string; created_at?: string }
export interface UserRow { id: string; email: string; username: string; full_name?: string; status?: string; created_at?: string }
export interface DeviceRow { school_id?: string; user_id?: string; device_id?: string; kind?: string; name?: string; app_version?: string; last_seen?: string; revoked_at?: string | null }
export interface OwnerRow { user_id: string; display_name: string; granted_by?: string; created_at: string; revoked_at: string | null; email?: string; username?: string }
export interface MonitorServer { uptime_seconds?: number; version?: string; database?: string; pool?: { active: number; idle: number } }
export interface SyncMonitor { tables?: { table_name: string; mode: string; reason: string }[]; totals?: Record<string, number> }
export interface BackupRunRow { id: string; status: string; started_at: string; finished_at?: string; file_name?: string; size_bytes?: number }
export interface BackupSchedule { enabled: boolean; interval_minutes: number; keep_generations: number; updated_at?: string }
export interface BackupDestination { id: string; kind: string; path: string; enabled: boolean; created_at?: string }
export interface RestoreTestRow { id: string; status: string; ran_at: string; details?: string }
export interface AuditRow { id: string; at: string; actor_id: string; action: string; entity: string; entity_id: string | null; details?: string; request_id?: string }
export interface AISettings { model: string; provider: string; updated_at?: string }
export interface PlatformSetting { key: string; value: unknown; updated_at?: string; updated_by?: string }

export interface Paged<T> { items: T[]; total: number; page: number; size: number }
