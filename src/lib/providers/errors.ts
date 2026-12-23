export type ProviderErrorCode =
  | 'auth' | 'forbidden' | 'not-found' | 'rate-limit' | 'bad-request' | 'server'
  | 'cors' | 'aborted' | 'empty' | 'timeout' | 'unknown';

export class ProviderError extends Error {
  code: ProviderErrorCode;
  status?: number;
  retryAfter?: string;
  detail?: string;

  constructor(code: ProviderErrorCode, message: string, options?: { status?: number; retryAfter?: string; detail?: string }) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.status = options?.status;
    this.retryAfter = options?.retryAfter;
    this.detail = options?.detail;
  }
}

export function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && ((error as { name?: string }).name === 'AbortError' || (error as { code?: string }).code === 'ABORT_ERR'));
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function extractProviderMessage(raw: string): string {
  const text = raw.trim();
  if (!text) return '';
  try {
    const json = JSON.parse(text) as { error?: unknown; message?: unknown };
    if (json.error) {
      if (typeof json.error === 'string') return json.error.slice(0, 500);
      const obj = json.error as { message?: string; type?: string; code?: string };
      return [obj.message, obj.type, obj.code].filter(Boolean).join(' · ').slice(0, 500);
    }
    if (typeof json.message === 'string') return json.message.slice(0, 500);
  } catch { /* not JSON */ }
  return text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 500);
}

export function httpErrorFrom(status: number, rawBody: string, label: string, retryAfter?: string | null): ProviderError {
  const detail = extractProviderMessage(rawBody);
  const suffix = detail ? ' ' + detail : '';
  if (status === 401) return new ProviderError('auth', label + ' rejected this key (401). Check the key and auth style.' + suffix, { status, detail });
  if (status === 403) return new ProviderError('forbidden', label + ' refused the request (403). The key may lack access to this model.' + suffix, { status, detail });
  if (status === 404) return new ProviderError('not-found', label + ' returned 404. Check the API URL, model ID, or models path.' + suffix, { status, detail });
  if (status === 429) return new ProviderError('rate-limit', label + ' is rate limiting requests (429).' + (retryAfter ? ' Retry after ' + retryAfter + ' seconds.' : ' Wait a moment before retrying.') + suffix, { status, detail, retryAfter: retryAfter || undefined });
  if (status === 400 || status === 422) return new ProviderError('bad-request', label + ' rejected the request (' + status + ').' + suffix, { status, detail });
  if (status >= 500) return new ProviderError('server', label + ' had a server error (' + status + ').' + suffix, { status, detail });
  return new ProviderError('unknown', label + ' returned HTTP ' + status + '.' + suffix, { status, detail });
}

export function networkErrorFrom(error: unknown, label: string, endpoint: string): ProviderError {
  if (isAbortError(error)) return new ProviderError('aborted', 'Request stopped.');
  const host = (() => { try { return new URL(endpoint).host; } catch { return 'the endpoint'; } })();
  return new ProviderError(
    'cors',
    'Could not reach ' + label + ' at ' + host + '. The browser may have blocked the cross-origin request, or the network is unavailable. The API or gateway must allow this page\'s origin and the auth headers it sends.',
  );
}

export function inStreamError(payload: unknown, label: string): ProviderError {
  const obj = payload as { error?: { message?: string; type?: string; code?: string } | string; message?: string };
  const detail = typeof obj?.error === 'string' ? obj.error : obj?.error?.message || obj?.message || '';
  return new ProviderError('server', label + ' reported an error while streaming.' + (detail ? ' ' + detail : ''), { detail });
}

export function emptyResponseError(label: string): ProviderError {
  return new ProviderError('empty', label + ' returned an empty response. Try a different model or turn off streaming in Generation.');
}
