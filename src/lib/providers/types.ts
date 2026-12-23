import type { Connection, GenerationSettings, ModelInfo, ModelProfile, SecretRecord, Usage } from '../../types';

export interface ProviderImage { mime: string; base64: string; name?: string }

export interface ProviderMessage {
  role: 'user' | 'assistant';
  text: string;
  images?: ProviderImage[];
}

export interface ChatInput {
  connection: Connection;
  secret: SecretRecord;
  modelId: string;
  profile?: ModelProfile | null;
  messages: ProviderMessage[];
  systemPrompt: string;
  settings: GenerationSettings;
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
}

export interface StreamResult {
  text: string;
  reasoning: string;
  usage?: Usage;
  finishReason?: string;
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
