import type { Connection, ModelInfo, SecretRecord, Usage } from '../../types';
import type { ChatInput, ProviderAdapter, ProviderRequest, StreamHandlers, StreamState, StreamResult } from './types';
import { authHeaders, resolveUrls } from './url';
import { addFullToolCall, appendReasoning, appendText, appendToolCallDelta, baseHeaders, fetchModelJson, inferModelHints, sendViaAdapter, setFinish, setUsage } from './shared';
import { ProviderError, inStreamError } from './errors';

function usageFrom(raw: Record<string, unknown> | undefined): Usage | undefined {
  if (!raw) return undefined;
  const input = typeof raw.input_tokens === 'number' ? raw.input_tokens : undefined;
  const output = typeof raw.output_tokens === 'number' ? raw.output_tokens : undefined;
  const cacheRead = typeof raw.cache_read_input_tokens === 'number' ? raw.cache_read_input_tokens : undefined;
  const cacheWrite = typeof raw.cache_creation_input_tokens === 'number' ? raw.cache_creation_input_tokens : undefined;
  return { inputTokens: input, outputTokens: output, cacheReadTokens: cacheRead, cacheWriteTokens: cacheWrite };
}

function handleEvent(event: { event: string; data: string }, state: StreamState): void {
  if (!event.data.trim()) return;
  let json: Record<string, unknown>;
  try { json = JSON.parse(event.data) as Record<string, unknown>; } catch {
    if (event.event === 'error') throw new ProviderError('server', 'Anthropic sent an unreadable error event.');
    return;
  }
  const type = typeof json.type === 'string' ? json.type : event.event;
  if (type === 'error') throw inStreamError(json, 'Anthropic');
  if (type === 'message_start') {
    const message = (json.message || {}) as Record<string, unknown>;
    setUsage(state, usageFrom(message.usage as Record<string, unknown> | undefined));
    return;
  }
  if (type === 'content_block_start') {
    const block = (json.content_block || {}) as Record<string, unknown>;
    if (block.type === 'text' && typeof block.text === 'string') appendText(state, block.text);
    if (block.type === 'thinking' && typeof block.thinking === 'string') appendReasoning(state, block.thinking);
    if (block.type === 'tool_use') {
      const index = typeof json.index === 'number' ? json.index : 0;
      appendToolCallDelta(state, 'block:' + index, {
        id: typeof block.id === 'string' ? block.id : undefined,
        name: typeof block.name === 'string' ? block.name : undefined,
      });
    }
    return;
  }
  if (type === 'content_block_delta') {
    const delta = (json.delta || {}) as Record<string, unknown>;
    if (delta.type === 'text_delta') appendText(state, delta.text);
    else if (delta.type === 'thinking_delta') appendReasoning(state, delta.thinking);
    else if (delta.type === 'input_json_delta') {
      const index = typeof json.index === 'number' ? json.index : 0;
      appendToolCallDelta(state, 'block:' + index, { arguments: typeof delta.partial_json === 'string' ? delta.partial_json : undefined });
    }
    return;
  }
  if (type === 'message_delta') {
    const delta = (json.delta || {}) as Record<string, unknown>;
    if (typeof delta.stop_reason === 'string') setFinish(state, delta.stop_reason);
    setUsage(state, usageFrom(json.usage as Record<string, unknown> | undefined));
  }
}

function handleFull(json: unknown, state: StreamState): void {
  const obj = json as Record<string, unknown>;
  if (obj.type === 'error' || obj.error) throw inStreamError(obj, 'Anthropic');
  const content = Array.isArray(obj.content) ? obj.content as Array<Record<string, unknown>> : [];
  for (const block of content) {
    if (block.type === 'text' && typeof block.text === 'string') appendText(state, block.text);
    else if (block.type === 'thinking' && typeof block.thinking === 'string') appendReasoning(state, block.thinking);
    else if (block.type === 'tool_use') {
      addFullToolCall(state, 'full:' + (typeof block.id === 'string' ? block.id : String(state.toolCalls.length)), {
        id: typeof block.id === 'string' ? block.id : undefined,
        name: typeof block.name === 'string' ? block.name : undefined,
        arguments: block.input,
      });
    }
  }
  if (typeof obj.stop_reason === 'string') setFinish(state, obj.stop_reason);
  setUsage(state, usageFrom(obj.usage as Record<string, unknown> | undefined));
}

export const anthropicAdapter: ProviderAdapter = {
  protocol: 'anthropic',
  label: 'Anthropic endpoint',

  buildRequest(input: ChatInput): ProviderRequest {
    const urls = resolveUrls(input.connection, input.modelId, input.settings.stream);
    const messages: Array<{ role: 'user' | 'assistant'; content: Array<Record<string, unknown>> }> = [];
    const pushBlocks = (role: 'user' | 'assistant', blocks: Array<Record<string, unknown>>) => {
      if (!blocks.length) return;
      const last = messages[messages.length - 1];
      if (last && last.role === role) last.content.push(...blocks);
      else messages.push({ role, content: blocks });
    };
    const parseObject = (value: string): Record<string, unknown> => {
      try {
        const parsed = JSON.parse(value || '{}');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
      } catch { return {}; }
    };
    for (const message of input.messages) {
      if (message.role === 'assistant') {
        const blocks: Array<Record<string, unknown>> = [];
        if (message.text.trim()) blocks.push({ type: 'text', text: message.text });
        for (const call of message.toolCalls || []) {
          blocks.push({ type: 'tool_use', id: call.id, name: call.name, input: parseObject(call.arguments) });
        }
        pushBlocks('assistant', blocks);
        continue;
      }
      if (message.role === 'tool') {
        pushBlocks('user', [{
          type: 'tool_result', tool_use_id: message.toolCallId, content: message.text,
          ...(message.isError ? { is_error: true } : {}),
        }]);
        continue;
      }
      const blocks: Array<Record<string, unknown>> = [];
      for (const image of message.images || []) {
        blocks.push({ type: 'image', source: { type: 'base64', media_type: image.mime, data: image.base64 } });
      }
      if (message.text.trim()) blocks.push({ type: 'text', text: message.text });
      pushBlocks('user', blocks.length ? blocks : [{ type: 'text', text: ' ' }]);
    }
    const body: Record<string, unknown> = {
      model: input.modelId,
      max_tokens: input.settings.maxTokens ?? input.profile?.maxOutput ?? 4096,
      messages,
    };
    if (input.systemPrompt.trim()) body.system = input.systemPrompt;
    if (Number.isFinite(input.settings.temperature)) body.temperature = input.settings.temperature;
    if (Number.isFinite(input.settings.topP) && input.settings.topP !== 1) body.top_p = input.settings.topP;
    if (input.settings.stream) body.stream = true;
    if (input.tools?.length) {
      body.tools = input.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters }));
    }
    return {
      url: urls.chatUrl(input.settings.stream),
      method: 'POST',
      headers: baseHeaders(input.connection, input.secret),
      body,
    };
  },

  async listModels(connection: Connection, secret: SecretRecord): Promise<ModelInfo[]> {
    const urls = resolveUrls(connection, '', false);
    const json = await fetchModelJson(urls.modelsUrl, { Accept: 'application/json', ...authHeaders(connection, secret) }, 'Anthropic endpoint');
    const obj = json as Record<string, unknown>;
    const rows = Array.isArray(obj.data) ? obj.data as Array<Record<string, unknown>> : [];
    const models: ModelInfo[] = [];
    for (const item of rows) {
      if (typeof item.id !== 'string') continue;
      const hints = inferModelHints(item.id);
      const context = item.max_input_tokens ?? item.context_window ?? item.context_length;
      const maxOutput = item.max_tokens ?? item.max_output_tokens;
      models.push({
        id: item.id,
        name: typeof item.display_name === 'string' ? item.display_name : undefined,
        contextWindow: typeof context === 'number' ? context : undefined,
        maxOutput: typeof maxOutput === 'number' ? maxOutput : undefined,
        vision: hints.vision ?? true,
        reasoning: hints.reasoning,
        tools: true,
      });
    }
    models.sort((a, b) => a.id.localeCompare(b.id));
    return models;
  },

  send(input: ChatInput, signal: AbortSignal, handlers: StreamHandlers): Promise<StreamResult> {
    return sendViaAdapter(this, input, this.buildRequest(input), signal, handlers, handleEvent, handleFull);
  },
};
