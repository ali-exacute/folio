import type { Connection, ModelInfo, SecretRecord, Usage } from '../../types';
import type { ChatInput, ProviderAdapter, ProviderRequest, StreamHandlers, StreamState, StreamResult } from './types';
import { authHeaders, resolveUrls } from './url';
import { addFullToolCall, appendReasoning, appendText, appendToolCallDelta, baseHeaders, coalesceMessages, extractOpenAIContent, fetchModelJson, inferModelHints, sendViaAdapter, setFinish, setUsage } from './shared';
import { ProviderError, inStreamError } from './errors';
import { resolvedReasoningEffort } from '../constants';

function usageFrom(json: { usage?: Record<string, unknown> }): Usage | undefined {
  const u = json.usage;
  if (!u) return undefined;
  const input = typeof u.prompt_tokens === 'number' ? u.prompt_tokens : undefined;
  const output = typeof u.completion_tokens === 'number' ? u.completion_tokens : undefined;
  const total = typeof u.total_tokens === 'number' ? u.total_tokens : undefined;
  const details = (u.prompt_tokens_details || {}) as Record<string, unknown>;
  return {
    inputTokens: input, outputTokens: output, totalTokens: total,
    cacheReadTokens: typeof details.cached_tokens === 'number' ? details.cached_tokens : undefined,
  };
}

function extractReasoning(source: Record<string, unknown> | undefined): string {
  if (!source) return '';
  const value = source.reasoning_content ?? source.reasoning;
  return typeof value === 'string' ? value : '';
}

function handleEvent(event: { event: string; data: string }, state: StreamState): void {
  const raw = event.data.trim();
  if (!raw) return;
  if (raw === '[DONE]') return;
  let json: Record<string, unknown>;
  try { json = JSON.parse(raw) as Record<string, unknown>; } catch {
    if (event.event === 'error') throw new ProviderError('server', 'OpenAI-compatible endpoint sent an unreadable error event.');
    return;
  }
  if (json.error) throw inStreamError(json, 'OpenAI-compatible endpoint');
  const choices = Array.isArray(json.choices) ? json.choices as Array<Record<string, unknown>> : [];
  const choice = choices[0];
  if (choice) {
    const delta = (choice.delta || choice.message || {}) as Record<string, unknown>;
    appendReasoning(state, extractReasoning(delta));
    appendText(state, extractOpenAIContent(delta.content));
    const toolCalls = Array.isArray(delta.tool_calls) ? delta.tool_calls as Array<Record<string, unknown>> : [];
    for (const toolCall of toolCalls) {
      const fn = (toolCall.function || {}) as Record<string, unknown>;
      const index = typeof toolCall.index === 'number' ? toolCall.index : 0;
      appendToolCallDelta(state, String(index), {
        id: typeof toolCall.id === 'string' ? toolCall.id : undefined,
        name: typeof fn.name === 'string' ? fn.name : undefined,
        arguments: typeof fn.arguments === 'string' ? fn.arguments : undefined,
      });
    }
    if (typeof choice.finish_reason === 'string') setFinish(state, choice.finish_reason);
  }
  setUsage(state, usageFrom(json));
}

function handleFull(json: unknown, state: StreamState): void {
  const obj = json as Record<string, unknown>;
  if (obj.error) throw inStreamError(obj, 'OpenAI-compatible endpoint');
  const choices = Array.isArray(obj.choices) ? obj.choices as Array<Record<string, unknown>> : [];
  const choice = choices[0] || {};
  const message = (choice.message || {}) as Record<string, unknown>;
  appendReasoning(state, extractReasoning(message));
  appendText(state, extractOpenAIContent(message.content));
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls as Array<Record<string, unknown>> : [];
  toolCalls.forEach((toolCall, index) => {
    const fn = (toolCall.function || {}) as Record<string, unknown>;
    addFullToolCall(state, 'full:' + index, {
      id: typeof toolCall.id === 'string' ? toolCall.id : undefined,
      name: typeof fn.name === 'string' ? fn.name : undefined,
      arguments: fn.arguments,
    });
  });
  if (typeof choice.finish_reason === 'string') setFinish(state, choice.finish_reason);
  setUsage(state, usageFrom(obj));
}

function shouldSkipModel(id: string, item: Record<string, unknown>): boolean {
  if (/(embed|whisper|tts|dall-e|moderation|transcribe|realtime|audio|sora|gpt-image)/i.test(id)) return true;
  const architecture = item.architecture as { output_modalities?: string[]; input_modalities?: string[] } | undefined;
  const outputModalities = Array.isArray(item.output_modalities) ? item.output_modalities as string[] : architecture?.output_modalities;
  if (outputModalities && !outputModalities.includes('text')) return true;
  const type = typeof item.type === 'string' ? item.type : '';
  if (type && /(embedding|audio|image)/i.test(type) && !/chat|language/i.test(type)) return true;
  return false;
}

export const openaiAdapter: ProviderAdapter = {
  protocol: 'openai',
  label: 'OpenAI-compatible endpoint',

  buildRequest(input: ChatInput): ProviderRequest {
    const urls = resolveUrls(input.connection, input.modelId, input.settings.stream);
    const messages: Array<Record<string, unknown>> = [];
    if (input.systemPrompt.trim()) messages.push({ role: 'system', content: input.systemPrompt });
    for (const message of coalesceMessages(input.messages)) {
      if (message.role === 'assistant') {
        if (message.toolCalls?.length) {
          messages.push({
            role: 'assistant', content: message.text.trim() ? message.text : null,
            ...(message.reasoning ? { reasoning_content: message.reasoning } : {}),
            tool_calls: message.toolCalls.map((call) => ({
              id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments || '{}' },
            })),
          });
        } else if (message.text.trim()) messages.push({ role: 'assistant', content: message.text });
        continue;
      }
      if (message.role === 'tool') {
        messages.push({ role: 'tool', tool_call_id: message.toolCallId, content: message.text });
        continue;
      }
      if (message.images?.length) {
        const content: Array<Record<string, unknown>> = [];
        if (message.text.trim()) content.push({ type: 'text', text: message.text });
        for (const image of message.images) {
          content.push({ type: 'image_url', image_url: { url: 'data:' + image.mime + ';base64,' + image.base64 } });
        }
        messages.push({ role: 'user', content });
      } else {
        messages.push({ role: 'user', content: message.text });
      }
    }
    const body: Record<string, unknown> = {
      model: input.modelId,
      messages,
      stream: input.settings.stream,
    };
    if (input.settings.stream) body.stream_options = { include_usage: true };
    if (Number.isFinite(input.settings.temperature)) body.temperature = input.settings.temperature;
    if (Number.isFinite(input.settings.topP)) body.top_p = input.settings.topP;
    const maxTokens = input.settings.maxTokens ?? input.profile?.maxOutput;
    if (maxTokens && maxTokens > 0) body.max_tokens = maxTokens;
    if (input.profile?.reasoning === true) {
      body.reasoning_effort = resolvedReasoningEffort(input.settings.reasoningEffort);
    }
    if (input.tools?.length) {
      body.tools = input.tools.map((tool) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      }));
      body.tool_choice = 'auto';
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
    const json = await fetchModelJson(urls.modelsUrl, { Accept: 'application/json', ...authHeaders(connection, secret) }, 'OpenAI-compatible endpoint');
    const obj = json as Record<string, unknown>;
    const rows = Array.isArray(obj.data) ? obj.data as Array<Record<string, unknown>> : Array.isArray(json) ? json as Array<Record<string, unknown>> : [];
    const models: ModelInfo[] = [];
    for (const item of rows) {
      if (typeof item.id !== 'string') continue;
      const id = item.id;
      if (shouldSkipModel(id, item)) continue;
      const hints = inferModelHints(id);
      const architecture = item.architecture as { input_modalities?: string[] } | undefined;
      const top = item.top_provider as { context_length?: number; max_completion_tokens?: number } | undefined;
      const pricing = item.pricing as { prompt?: string; completion?: string } | undefined;
      const inputModalities = Array.isArray(item.input_modalities) ? item.input_modalities as string[] : architecture?.input_modalities;
      const context = item.context_length ?? item.context_window ?? item.contextWindow ?? item.max_context_tokens ?? item.max_input_tokens ?? top?.context_length;
      const maxOutput = item.max_completion_tokens ?? item.max_output_tokens ?? item.max_tokens ?? top?.max_completion_tokens ?? item.max_output_tokens;
      const vision = typeof item.supports_vision === 'boolean' ? item.supports_vision : inputModalities ? inputModalities.includes('image') : hints.vision;
      const reasoning = typeof item.supports_reasoning === 'boolean' ? item.supports_reasoning : Array.isArray(item.supported_parameters) && item.supported_parameters.includes('reasoning') ? true : hints.reasoning;
      const supportedParameters = Array.isArray(item.supported_parameters) ? item.supported_parameters as string[] : [];
      const capabilities = item.capabilities as { function_calling?: unknown; tools?: unknown } | undefined;
      const tools = typeof item.supports_tools === 'boolean' ? item.supports_tools
        : typeof capabilities?.function_calling === 'boolean' ? capabilities.function_calling
          : typeof capabilities?.tools === 'boolean' ? capabilities.tools
            : supportedParameters.length ? supportedParameters.includes('tools') : undefined;
      models.push({
        id,
        name: typeof item.name === 'string' ? item.name : undefined,
        contextWindow: typeof context === 'number' ? context : undefined,
        maxOutput: typeof maxOutput === 'number' ? maxOutput : undefined,
        vision: typeof vision === 'boolean' ? vision : undefined,
        reasoning: typeof reasoning === 'boolean' ? reasoning : undefined,
        tools,
      });
    }
    models.sort((a, b) => a.id.localeCompare(b.id));
    return models;
  },

  send(input: ChatInput, signal: AbortSignal, handlers: StreamHandlers): Promise<StreamResult> {
    return sendViaAdapter(this, input, this.buildRequest(input), signal, handlers, handleEvent, handleFull);
  },
};
