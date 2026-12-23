import type { Connection, ModelInfo, SecretRecord, Usage } from '../../types';
import type { ChatInput, ProviderAdapter, ProviderRequest, StreamHandlers, StreamState, StreamResult } from './types';
import { authHeaders, resolveUrls } from './url';
import { appendReasoning, appendText, baseHeaders, coalesceMessages, fetchModelJson, inferModelHints, sendViaAdapter, setFinish, setUsage } from './shared';
import { ProviderError, inStreamError } from './errors';
import { resolvedReasoningEffort } from '../constants';

function usageFrom(raw: Record<string, unknown> | undefined): Usage | undefined {
  if (!raw) return undefined;
  const input = typeof raw.promptTokenCount === 'number' ? raw.promptTokenCount : undefined;
  const output = typeof raw.candidatesTokenCount === 'number' ? raw.candidatesTokenCount : undefined;
  const total = typeof raw.totalTokenCount === 'number' ? raw.totalTokenCount : undefined;
  const cacheRead = typeof raw.cachedContentTokenCount === 'number' ? raw.cachedContentTokenCount : undefined;
  return { inputTokens: input, outputTokens: output, totalTokens: total, cacheReadTokens: cacheRead };
}

function handleParts(parts: Array<Record<string, unknown>> | undefined, state: StreamState): void {
  for (const part of parts || []) {
    if (part.thought === true) appendReasoning(state, part.text);
    else appendText(state, part.text);
  }
}

function handleChunk(json: Record<string, unknown>, state: StreamState): void {
  if (json.error) throw inStreamError(json, 'Google Gemini');
  const feedback = json.promptFeedback as { blockReason?: string } | undefined;
  if (feedback?.blockReason) throw new ProviderError('server', 'Google Gemini blocked this prompt: ' + feedback.blockReason + '.');
  const candidates = Array.isArray(json.candidates) ? json.candidates as Array<Record<string, unknown>> : [];
  const candidate = candidates[0];
  if (candidate) {
    const content = (candidate.content || {}) as Record<string, unknown>;
    handleParts(content.parts as Array<Record<string, unknown>> | undefined, state);
    if (typeof candidate.finishReason === 'string') setFinish(state, candidate.finishReason);
  }
  setUsage(state, usageFrom(json.usageMetadata as Record<string, unknown> | undefined));
}

function handleEvent(event: { event: string; data: string }, state: StreamState): void {
  if (!event.data.trim()) return;
  let json: Record<string, unknown>;
  try { json = JSON.parse(event.data) as Record<string, unknown>; } catch {
    throw new ProviderError('server', 'Google Gemini sent an unreadable stream event.');
  }
  handleChunk(json, state);
}

function handleFull(json: unknown, state: StreamState): void {
  if (Array.isArray(json)) {
    for (const item of json) handleChunk(item as Record<string, unknown>, state);
  } else {
    handleChunk(json as Record<string, unknown>, state);
  }
}

export const geminiAdapter: ProviderAdapter = {
  protocol: 'gemini',
  label: 'Google Gemini endpoint',

  buildRequest(input: ChatInput): ProviderRequest {
    const urls = resolveUrls(input.connection, input.modelId, input.settings.stream);
    const contents = coalesceMessages(input.messages).map((message) => {
      const parts: Array<Record<string, unknown>> = [];
      if (message.text.trim()) parts.push({ text: message.text });
      for (const image of message.images || []) {
        parts.push({ inlineData: { mimeType: image.mime, data: image.base64 } });
      }
      if (parts.length === 0) parts.push({ text: ' ' });
      return { role: message.role === 'assistant' ? 'model' : 'user', parts };
    });
    const body: Record<string, unknown> = { contents };
    if (input.systemPrompt.trim()) body.systemInstruction = { parts: [{ text: input.systemPrompt }] };
    const generationConfig: Record<string, unknown> = {};
    if (Number.isFinite(input.settings.temperature)) generationConfig.temperature = input.settings.temperature;
    if (Number.isFinite(input.settings.topP)) generationConfig.topP = input.settings.topP;
    const maxTokens = input.settings.maxTokens ?? input.profile?.maxOutput;
    if (maxTokens && maxTokens > 0) generationConfig.maxOutputTokens = maxTokens;
    if (input.profile?.reasoning === true) {
      const effort = resolvedReasoningEffort(input.settings.reasoningEffort);
      generationConfig.thinkingConfig = {
        thinkingBudget: effort === 'low' ? 1024 : effort === 'medium' ? 4096 : 8192,
        includeThoughts: true,
      };
    }
    if (Object.keys(generationConfig).length > 0) body.generationConfig = generationConfig;
    return {
      url: urls.chatUrl(input.settings.stream),
      method: 'POST',
      headers: baseHeaders(input.connection, input.secret),
      body,
    };
  },

  async listModels(connection: Connection, secret: SecretRecord): Promise<ModelInfo[]> {
    const urls = resolveUrls(connection, '', false);
    const json = await fetchModelJson(urls.modelsUrl, { Accept: 'application/json', ...authHeaders(connection, secret) }, 'Google Gemini endpoint');
    const obj = json as Record<string, unknown>;
    const rows = Array.isArray(obj.models) ? obj.models as Array<Record<string, unknown>> : [];
    const models: ModelInfo[] = [];
    for (const item of rows) {
      if (typeof item.name !== 'string') continue;
      const methods = Array.isArray(item.supportedGenerationMethods) ? item.supportedGenerationMethods as string[] : [];
      if (methods.length && !methods.includes('generateContent')) continue;
      const id = item.name.replace(/^models\//, '');
      const hints = inferModelHints(id);
      models.push({
        id,
        name: typeof item.displayName === 'string' ? item.displayName : undefined,
        contextWindow: typeof item.inputTokenLimit === 'number' ? item.inputTokenLimit : undefined,
        maxOutput: typeof item.outputTokenLimit === 'number' ? item.outputTokenLimit : undefined,
        vision: hints.vision ?? true,
        reasoning: hints.reasoning,
      });
    }
    models.sort((a, b) => a.id.localeCompare(b.id));
    return models;
  },

  send(input: ChatInput, signal: AbortSignal, handlers: StreamHandlers): Promise<StreamResult> {
    return sendViaAdapter(this, input, this.buildRequest(input), signal, handlers, handleEvent, handleFull);
  },
};
