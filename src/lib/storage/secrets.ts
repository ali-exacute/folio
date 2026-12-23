import { SESSION_SECRET_KEY } from '../constants';
import type { Connection, SecretRecord } from '../../types';
import { db } from './db';

let memorySession: Record<string, SecretRecord> = {};

function readSessionMap(): Record<string, SecretRecord> {
  try {
    const raw = sessionStorage.getItem(SESSION_SECRET_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, SecretRecord>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return { ...memorySession };
  }
}

function writeSessionMap(map: Record<string, SecretRecord>): void {
  memorySession = map;
  try { sessionStorage.setItem(SESSION_SECRET_KEY, JSON.stringify(map)); } catch { /* memory fallback */ }
}

export function getSessionSecret(connectionId: string): SecretRecord | undefined {
  return readSessionMap()[connectionId];
}

export function setSessionSecret(connectionId: string, secret: SecretRecord | null): void {
  const map = readSessionMap();
  if (secret) map[connectionId] = secret;
  else delete map[connectionId];
  writeSessionMap(map);
}

export async function getPersistentSecret(connectionId: string): Promise<SecretRecord | undefined> {
  try {
    const row = await db.secrets.get(connectionId);
    if (!row) return undefined;
    return { apiKey: row.apiKey || '', headers: row.headers || {} };
  } catch {
    return undefined;
  }
}

export async function loadSecretForConnection(connection: Connection): Promise<SecretRecord> {
  if (connection.rememberKey) {
    const persisted = await getPersistentSecret(connection.id);
    if (persisted) return persisted;
  }
  return getSessionSecret(connection.id) || { apiKey: '', headers: {} };
}

export async function loadAllSecrets(connections: Connection[]): Promise<Record<string, SecretRecord>> {
  const result: Record<string, SecretRecord> = {};
  const session = readSessionMap();
  for (const connection of connections) {
    if (connection.rememberKey) {
      const persisted = await getPersistentSecret(connection.id);
      if (persisted) {
        result[connection.id] = persisted;
        continue;
      }
    }
    if (session[connection.id]) result[connection.id] = session[connection.id];
  }
  return result;
}

export async function saveSecret(connectionId: string, secret: SecretRecord, remember: boolean): Promise<boolean> {
  const clean: SecretRecord = { apiKey: secret.apiKey || '', headers: secret.headers || {} };
  if (remember) {
    setSessionSecret(connectionId, null);
    try {
      await db.secrets.put({ id: connectionId, ...clean });
      return true;
    } catch {
      setSessionSecret(connectionId, clean);
      return false;
    }
  }
  setSessionSecret(connectionId, clean);
  try { await db.secrets.delete(connectionId); } catch { /* session copy is enough */ }
  return true;
}

export async function removeSecret(connectionId: string): Promise<void> {
  setSessionSecret(connectionId, null);
  try { await db.secrets.delete(connectionId); } catch { /* ignore */ }
}

export function clearSessionSecrets(): void {
  memorySession = {};
  try { sessionStorage.removeItem(SESSION_SECRET_KEY); } catch { /* ignore */ }
}

export function secretIsEmpty(secret: SecretRecord | undefined): boolean {
  return !secret || (!secret.apiKey && Object.keys(secret.headers || {}).length === 0);
}
