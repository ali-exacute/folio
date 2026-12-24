import type { Connection, GenerationSettings, ModelInfo, ModelProfile, SecretRecord, Usage } from '../../types';

export interface ProviderImage { mime: string; base64: string; name?: string }

export interface ProviderToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface ProviderToolCall {
  id: string;
  name: string;
  /** JSON text exactly as the model emitted it. */
  arguments: string;
  /** Gemini thought signatures must be returned with the same call. */
  signature?: string;
}

export interface ProviderMessage {
  role: 'user' | 'assistant' | 'tool';
  text: string;
  images?: ProviderImage[];
  toolCalls?: ProviderToolCall[];
  /** Set on role: 'tool'. */
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  /** Transient reasoning for the same assistant tool-call round (OpenAI-compatible). */
  reasoning?: string;
}

export interface ChatInput {
  connection: Connection;
  secret: SecretRecord;
  modelId: string;
  profile?: ModelProfile | null;
  messages: ProviderMessage[];
  systemPrompt: string;
  settings: GenerationSettings;
  /** When present, the model may choose whether to call one of these tools. */
  tools?: ProviderToolDefinition[];
}

export interface StreamHandlers {
  onText?: (delta: string) => void;
  onReasoning?: (delta: string) => void;
  onUsage?: (usage: Usage) => void;
  onFinish?: (reason: string | undefined) => void;
}

export interface StreamState {
  text: string;
  reasoning: string;
  usage?: Usage;
  finishReason?: string;
  sawData: boolean;
  handlers: StreamHandlers;
  toolCalls: ProviderToolCall[];
  /** Maps provider streaming keys (tool index or content block) to toolCalls. */
  toolCallIndex: Record<string, number>;
}

export interface StreamResult {
  text: string;
  reasoning: string;
  usage?: Usage;
  finishReason?: string;
  toolCalls?: ProviderToolCall[];
}

export interface ProviderRequest {
  url: string;
  method: 'POST';
  headers: Record<string, string>;
  body: unknown;
}

export interface ProviderAdapter {
  protocol: Connection['protocol'];
  label: string;
  buildRequest(input: ChatInput): ProviderRequest;
  listModels(connection: Connection, secret: SecretRecord): Promise<ModelInfo[]>;
  send(input: ChatInput, signal: AbortSignal, handlers: StreamHandlers): Promise<StreamResult>;
}

export interface ResolvedUrls {
  chatUrl: (stream: boolean) => string;
  modelsUrl: string;
}

export type { GenerationSettings };
