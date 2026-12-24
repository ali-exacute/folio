import type { WebSearchSnapshot, WebSource } from '../../types';

export const MWMBL_SEARCH_URL = 'https://api.mwmbl.org/search';
export const MAX_WEB_QUERY_CHARS = 500;
export const MAX_WEB_RESULTS = 5;
const MAX_TITLE_CHARS = 180;
const MAX_SNIPPET_CHARS = 1200;
const MAX_SOURCE_CHARS = 80;
const REQUEST_TIMEOUT_MS = 12000;

export class WebSearchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebSearchError';
  }
}

export function normalizeWebQuery(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_WEB_QUERY_CHARS);
}

function clip(value: string, max: number): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + '…' : clean;
}

function mwmblText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value.map((part) => part && typeof part === 'object' && typeof (part as { value?: unknown }).value === 'string' ? (part as { value: string }).value : '').join('');
}

function webUrl(value: unknown): URL | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch { return null; }
}

export function normalizeMwmblResults(input: unknown): WebSource[] {
  if (!Array.isArray(input)) throw new WebSearchError('Mwmbl returned an unreadable search response.');
  const seen = new Set<string>();
  const results: WebSource[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const url = webUrl(row.url);
    if (!url) continue;
    url.username = '';
    url.password = '';
    url.hash = '';
    if (url.href.length > 2048) continue;
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    const title = clip(mwmblText(row.title), MAX_TITLE_CHARS) || url.hostname;
    const snippet = clip(mwmblText(row.extract), MAX_SNIPPET_CHARS);
    const source = clip(mwmblText(row.source), MAX_SOURCE_CHARS);
    results.push({ title, url: url.href, snippet, ...(source ? { source } : {}) });
    if (results.length >= MAX_WEB_RESULTS) break;
  }
  return results;
}

export function failedWebSearch(query: string, message: string): WebSearchSnapshot {
  return { status: 'failed', query, searchedAt: Date.now(), sources: [], error: message };
}

export async function searchWeb(query: string, signal?: AbortSignal): Promise<WebSearchSnapshot> {
  const clean = normalizeWebQuery(query);
  if (!clean) return { status: 'empty', query: '', searchedAt: Date.now(), sources: [] };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  try {
    const url = new URL(MWMBL_SEARCH_URL);
    url.searchParams.set('s', clean);
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) {
      if (response.status === 429) throw new WebSearchError('Mwmbl is rate limiting web search right now.');
      if (response.status >= 500) throw new WebSearchError('Mwmbl is having trouble right now.');
      throw new WebSearchError('Mwmbl returned an error (' + response.status + ').');
    }
    let json: unknown;
    try { json = await response.json(); } catch { throw new WebSearchError('Mwmbl returned an unreadable search response.'); }
    const sources = normalizeMwmblResults(json);
    return { status: sources.length ? 'used' : 'empty', query: clean, searchedAt: Date.now(), sources };
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof WebSearchError) throw error;
    if (controller.signal.aborted) throw new WebSearchError('Mwmbl took too long to respond.');
    throw new WebSearchError('Could not reach Mwmbl. Check your connection.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
