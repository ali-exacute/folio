import type { Connection, SecretRecord } from '../../types';
import type { ResolvedUrls } from './types';
import { ProviderError } from './errors';

export function isSensitiveQueryKey(key: string): boolean {
  const tokens = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return tokens.some((token) => ['key', 'apikey', 'token', 'accesstoken', 'refreshtoken', 'authtoken', 'secret', 'clientsecret', 'secretkey', 'password', 'passwd', 'pwd', 'signature', 'sig', 'auth', 'authorization'].includes(token));
}

export function stripSensitiveQueryParams(raw: string): string {
  try {
    const target = new URL(raw);
    for (const key of Array.from(target.searchParams.keys())) {
      if (isSensitiveQueryKey(key)) target.searchParams.delete(key);
    }
    return target.toString();
  } catch { return raw; }
}

function rejectCredentialParams(target: URL): void {
  for (const key of target.searchParams.keys()) {
    if (isSensitiveQueryKey(key)) {
      throw new ProviderError('bad-request', 'The API URL appears to contain a credential in its query string. Remove it and put the key in the key field.');
    }
  }
}

export function parseEndpoint(raw: string): URL {
  const value = (raw || '').trim();
  if (!value) throw new ProviderError('bad-request', 'Enter an API URL.');
  let target: URL;
  try { target = new URL(value); } catch { throw new ProviderError('bad-request', 'That API URL is not a valid URL.'); }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') throw new ProviderError('bad-request', 'Only http and https API URLs are supported.');
  if (target.username || target.password) throw new ProviderError('bad-request', 'Remove the username and password from the API URL. Put credentials in the key field.');
  if (target.hash) target.hash = '';
  rejectCredentialParams(target);
  return target;
}

function applyQuery(target: URL, extra: Record<string, string> | undefined): URL {
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (key) target.searchParams.set(key, String(value));
    }
  }
  return target;
}

function withRoot(base: URL, root: string): URL {
  const next = new URL(base.toString());
  next.pathname = root || '/';
  return next;
}

function cleanRoot(pathname: string, fallback: string): string {
  const clean = pathname.replace(/\/+$/, '');
  if (!clean || clean === '/') return fallback;
  return clean;
}

function modelsUrlFor(base: URL, root: string, modelsPath: string, extra: Record<string, string> | undefined): string {
  let target: URL;
  if (modelsPath.trim()) {
    const value = modelsPath.trim();
    if (/^https?:\/\//i.test(value)) target = parseEndpoint(value);
    else if (value.startsWith('/')) target = new URL(value, base.origin);
    else target = withRoot(base, root.replace(/\/+$/, '') + '/' + value.replace(/^\/+/, ''));
  } else {
    target = withRoot(base, root.replace(/\/+$/, '') + '/models');
  }
  return applyQuery(target, extra).toString();
}

export function resolveUrls(connection: Connection, modelId: string, stream: boolean): ResolvedUrls {
  const base = parseEndpoint(connection.baseUrl);
  const extra = connection.extraQuery || {};
  const basePath = base.pathname.replace(/\/+$/, '');
  const fallback = connection.protocol === 'gemini' ? '/v1beta' : '/v1';

  if (connection.protocol === 'openai') {
    let root: string;
    if (basePath.endsWith('/chat/completions')) root = basePath.slice(0, -'/chat/completions'.length);
    else if (basePath.endsWith('/models')) root = basePath.slice(0, -'/models'.length);
    else root = cleanRoot(basePath, fallback);
    const chatUrl = applyQuery(withRoot(base, root + '/chat/completions'), extra).toString();
    return { chatUrl: () => chatUrl, modelsUrl: modelsUrlFor(base, root, connection.modelsPath, extra) };
  }

  if (connection.protocol === 'anthropic') {
    let root: string;
    if (basePath.endsWith('/messages')) root = basePath.slice(0, -'/messages'.length);
    else if (basePath.endsWith('/models')) root = basePath.slice(0, -'/models'.length);
    else root = cleanRoot(basePath, fallback);
    const chatUrl = applyQuery(withRoot(base, root + '/messages'), extra).toString();
    return { chatUrl: () => chatUrl, modelsUrl: modelsUrlFor(base, root, connection.modelsPath, extra) };
  }

  // Gemini builds a model-specific URL. Accept either an API root or a pasted model URL.
  let root: string;
  const modelMarker = basePath.indexOf('/models/');
  if (modelMarker >= 0) root = basePath.slice(0, modelMarker);
  else if (basePath.endsWith('/models')) root = basePath.slice(0, -'/models'.length);
  else root = cleanRoot(basePath, fallback);
  const cleanModel = modelId.replace(/^models\//, '');
  return {
    chatUrl: (wantStream: boolean) => {
      const target = withRoot(base, root + '/models/' + encodeURIComponent(cleanModel) + ':' + (wantStream ? 'streamGenerateContent' : 'generateContent'));
      if (wantStream) target.searchParams.set('alt', 'sse');
      return applyQuery(target, extra).toString();
    },
    modelsUrl: modelsUrlFor(base, root, connection.modelsPath, extra),
  };
}

export function authHeaders(connection: Connection, secret: SecretRecord): Record<string, string> {
  const headers: Record<string, string> = {};
  if (connection.protocol === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  }
  const key = secret.apiKey || '';
  if (connection.auth === 'bearer' && key) headers.Authorization = 'Bearer ' + key;
  else if (connection.auth === 'x-api-key' && key) headers['x-api-key'] = key;
  else if (connection.auth === 'x-goog-api-key' && key) headers['x-goog-api-key'] = key;
  else if (connection.auth === 'api-key' && key) headers['api-key'] = key;
  else if (connection.auth === 'custom' && key) headers[connection.authHeaderName || 'Authorization'] = key;
  if (secret.headers) {
    for (const [name, value] of Object.entries(secret.headers)) {
      if (name.trim()) headers[name.trim()] = value;
    }
  }
  return headers;
}

export function describeEndpoint(connection: Connection, modelId: string, stream: boolean): { chatUrl: string; modelsUrl: string } {
  const resolved = resolveUrls(connection, modelId, stream);
  return { chatUrl: resolved.chatUrl(stream), modelsUrl: resolved.modelsUrl };
}

export function redactHeaders(headers: Record<string, string>, extraSensitiveNames: string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  const extra = new Set(extraSensitiveNames.map((name) => name.toLowerCase()));
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (extra.has(lower) || ['authorization', 'x-api-key', 'x-goog-api-key', 'api-key', 'cookie'].includes(lower)) out[key] = '••••••••';
    else if (lower.includes('token') || lower.includes('secret') || lower.includes('key')) out[key] = '••••••••';
    else out[key] = value;
  }
  return out;
}
