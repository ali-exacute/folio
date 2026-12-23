export function uid(prefix = ''): string {
  const value = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  return prefix ? prefix + '_' + value : value;
}

export function modelProfileKey(connectionId: string, modelId: string): string {
  return connectionId + '::' + modelId;
}

export function splitModelProfileKey(key: string): { connectionId: string; modelId: string } | null {
  const at = key.indexOf('::');
  if (at < 1) return null;
  return { connectionId: key.slice(0, at), modelId: key.slice(at + 2) };
}
