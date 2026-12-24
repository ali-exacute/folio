import type { GenerationSettings, Usage } from '../../types';
import { ProviderError, emptyResponseError, httpErrorFrom, isAbortError, networkErrorFrom } from './errors';
import type { ProviderRequest, ProviderAdapter, ChatInput, StreamHandlers, StreamResult, StreamState } from './types';
import { SSEParser } from './sse';
import { resolveUrls, authHeaders } from './url';

export function createStreamState(handlers: StreamHandlers): StreamState {
  return { text: '', reasoning: '', sawData: false, handlers, toolCalls: [], toolCallIndex: {} };
}

/** Accumulate one provider's streamed function call. Keys are per-round; IDs come from the provider. */
export function appendToolCallDelta(
  state: StreamState,
  key: string,
  delta: { id?: string; name?: string; arguments?: string; signature?: string },
): void {
  let index = state.toolCallIndex[key];
  if (index === undefined) {
    index = state.toolCalls.length;
    state.toolCallIndex[key] = index;
    state.toolCalls.push({ id: delta.id || 'call_' + Date.now() + '_' + index, name: '', arguments: '' });
  }
  const call = state.toolCalls[index];
  if (delta.id) call.id = delta.id;
  if (delta.name) call.name += delta.name;
  if (delta.arguments) call.arguments += delta.arguments;
  if (delta.signature) call.signature = delta.signature;
}

export function addFullToolCall(
  state: StreamState,
  key: string,
  call: { id?: string; name?: string; arguments?: unknown; signature?: string },
): void {
  const args = typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {});
  appendToolCallDelta(state, key, { id: call.id, name: call.name || 'unknown', arguments: args, signature: call.signature });
}

export function appendText(state: StreamState, delta: unknown): void {
  if (typeof delta !== 'string' || !delta) return;
  state.text += delta;
  state.handlers.onText?.(delta);
}

export function appendReasoning(state: StreamState, delta: unknown): void {
  if (typeof delta !== 'string' || !delta) return;
  state.reasoning += delta;
  state.handlers.onReasoning?.(delta);
}

export function mergeUsage(previous: Usage | undefined, next: Usage | undefined): Usage | undefined {
  if (!next) return previous;
  const merged: Usage = { ...(previous || {}) };
  for (const key of ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens'] as const) {
    const value = next[key];
    if (typeof value === 'number' && Number.isFinite(value)) merged[key] = value;
  }
  if (next.estimated) merged.estimated = true;
  if (merged.totalTokens === undefined && (merged.inputTokens !== undefined || merged.outputTokens !== undefined)) {
    merged.totalTokens = (merged.inputTokens || 0) + (merged.outputTokens || 0);
  }
  return merged;
}

export function setUsage(state: StreamState, next: Usage | undefined): void {
  if (!next) return;
  state.usage = mergeUsage(state.usage, next);
  if (state.usage) state.handlers.onUsage?.(state.usage);
}

export function setFinish(state: StreamState, reason: string | null | undefined): void {
  if (!reason) return;
  state.finishReason = reason;
  state.handlers.onFinish?.(reason);
}

export function resultFromState(state: StreamState, label: string): StreamResult {
  if (!state.sawData && !state.text && !state.reasoning && !state.toolCalls.length) throw emptyResponseError(label);
  const toolCalls = state.toolCalls.filter((call) => call.name);
  return {
    text: state.text, reasoning: state.reasoning, usage: state.usage, finishReason: state.finishReason,
    ...(toolCalls.length ? { toolCalls } : {}),
  };
}

export function baseHeaders(connection: ChatInput['connection'], secret: ChatInput['secret']): Record<string, string> {
  return { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json', ...authHeaders(connection, secret) };
}

export async function fetchWithErrorHandling(url: string, init: RequestInit, label: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, referrerPolicy: 'no-referrer' });
  } catch (error) {
    if (isAbortError(error)) throw new ProviderError('aborted', 'Request stopped.');
    throw networkErrorFrom(error, label, url);
  }
  if (!response.ok) {
    let body = '';
    try { body = await response.text(); } catch { /* empty */ }
    throw httpErrorFrom(response.status, body, label, response.headers.get('retry-after'));
  }
  return response;
}

export async function readEvents(
  response: Response,
  onEvent: (event: { event: string; data: string }) => void,
): Promise<{ fullJson?: unknown; raw?: string }> {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (response.body && contentType.includes('text/event-stream')) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const parser = new SSEParser();
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        for (const event of parser.feed(text)) onEvent(event);
      }
      const tail = decoder.decode();
      for (const event of parser.feed(tail)) onEvent(event);
      for (const event of parser.end()) onEvent(event);
    } finally {
      try { reader.releaseLock(); } catch { /* ignore */ }
    }
    return { raw: 'stream' };
  }

  const raw = await response.text();
  const trimmed = raw.trim();
  if (!trimmed) return { raw: '' };
  if (/^(?:data|event|id|retry):/m.test(trimmed) && !trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    const parser = new SSEParser();
    for (const event of parser.feed(trimmed + '\n\n')) onEvent(event);
    for (const event of parser.end()) onEvent(event);
    return { raw: 'stream' };
  }
  try {
    return { fullJson: JSON.parse(trimmed), raw: trimmed };
  } catch {
    throw new ProviderError('unknown', 'The endpoint returned a response that was not JSON or server-sent events. Check that this is the API root, not a web page.');
  }
}

export async function sendViaAdapter(
  adapter: ProviderAdapter,
  input: ChatInput,
  request: ProviderRequest,
  signal: AbortSignal,
  handlers: StreamHandlers,
  parseEvent: (event: { event: string; data: string }, state: StreamState) => void,
  parseFull: (json: unknown, state: StreamState) => void,
): Promise<StreamResult> {
  const state = createStreamState(handlers);
  const response = await fetchWithErrorHandling(request.url, {
    method: 'POST',
    headers: request.headers,
    body: JSON.stringify(request.body),
    signal,
  }, adapter.label);

  if (input.settings.stream) {
    const consumed = await readEvents(response, (event) => {
      state.sawData = true;
      parseEvent(event, state);
    });
    if (consumed.fullJson !== undefined) {
      state.sawData = true;
      parseFull(consumed.fullJson, state);
    }
    return resultFromState(state, adapter.label);
  }

  let json: unknown;
  try { json = await response.json(); } catch { throw new ProviderError('unknown', adapter.label + ' returned a response that was not valid JSON.'); }
  state.sawData = true;
  parseFull(json, state);
  return resultFromState(state, adapter.label);
}

export async function fetchModelJson(url: string, headers: Record<string, string>, label: string, signal?: AbortSignal): Promise<unknown> {
  const timeout = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; timeout.abort(); }, 20000);
  const onAbort = () => timeout.abort();
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
  try {
    const response = await fetchWithErrorHandling(url, { method: 'GET', headers, signal: timeout.signal }, label);
    try { return await response.json(); } catch { throw new ProviderError('unknown', label + ' returned a model list that was not valid JSON.'); }
  } catch (error) {
    if (timedOut) throw new ProviderError('timeout', label + ' took too long to respond. Check the endpoint and try again.');
    throw error;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

export function resolveFor(connection: ChatInput['connection'], modelId: string, stream: boolean) {
  return resolveUrls(connection, modelId, stream);
}

export function coalesceMessages(messages: ChatInput['messages']): ChatInput['messages'] {
  const out: ChatInput['messages'] = [];
  for (const message of messages) {
    const last = out[out.length - 1];
    const structured = message.role === 'tool' || message.toolCalls?.length || last?.role === 'tool' || last?.toolCalls?.length;
    if (last && !structured && last.role === message.role) {
      last.text = [last.text, message.text].filter((part) => part && part.trim()).join('\n\n');
      if (message.images?.length) last.images = [...(last.images || []), ...message.images];
    } else {
      out.push({
        role: message.role, text: message.text, images: message.images ? [...message.images] : undefined,
        ...(message.toolCalls ? { toolCalls: message.toolCalls.map((call) => ({ ...call })) } : {}),
        ...(message.toolCallId ? { toolCallId: message.toolCallId } : {}),
        ...(message.toolName ? { toolName: message.toolName } : {}),
        ...(message.isError ? { isError: true } : {}),
        ...(message.reasoning ? { reasoning: message.reasoning } : {}),
      });
    }
  }
  return out;
}

export function inferModelHints(id: string): { vision?: boolean; reasoning?: boolean } {
  const lower = id.toLowerCase();
  const vision = /(vision|gpt-4o|gpt-4\.1|gpt-5|claude-3|claude-4|claude-sonnet|claude-opus|claude-haiku|gemini|pixtral|llava|qwen.*vl|vl-|multimodal|omni)/i.test(lower);
  const reasoning = /(^o[134]\b|reason|r1\b|thinking|gpt-5|deepseek-r1|qwq|magistral)/i.test(lower);
  return { vision: vision || undefined, reasoning: reasoning || undefined };
}

export function extractOpenAIContent(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object') {
        const obj = part as { text?: unknown; type?: unknown };
        if (typeof obj.text === 'string') return obj.text;
      }
      return '';
    }).join('');
  }
  return '';
}

export type { GenerationSettings };
