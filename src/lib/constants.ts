import type { AuthKind, GenerationSettings, Protocol, ReasoningEffort, UiSettings } from '../types';

export const APP_NAME = 'Folio';
export const APP_VERSION = '0.4.0';
export const DB_NAME = 'folio-db';
export const UI_KEY = 'folio.ui.v1';
export const ACTIVE_WORKSPACE_KEY = 'folio.workspace.v1';
export const SESSION_SECRET_KEY = 'folio.secrets.session.v1';
export const BACKUP_VERSION = 2;
export const DEFAULT_WORKSPACE_ID = 'ws_default';
export const DEFAULT_WORKSPACE_NAME = 'General';
export const DEFAULT_PROJECT_ID = 'project_default';
export const DEFAULT_PROJECT_NAME = 'General';

export function defaultGeneration(): GenerationSettings {
  return { temperature: 0.7, topP: 1, maxTokens: undefined, reasoningEffort: 'high', stream: true };
}

export function resolvedReasoningEffort(effort: ReasoningEffort): Exclude<ReasoningEffort, 'auto'> {
  return effort === 'auto' ? 'high' : effort;
}

export function defaultUiSettings(): UiSettings {
  return { theme: 'system', textSize: 'comfortable', sendOnEnter: true, lastModelKey: null, reduceTransparency: false };
}

export const PROTOCOL_LABELS: Record<Protocol, string> = {
  openai: 'OpenAI-compatible',
  anthropic: 'Anthropic Messages',
  gemini: 'Google Gemini',
};

export const AUTH_LABELS: Record<AuthKind, string> = {
  bearer: 'Authorization: Bearer',
  'x-api-key': 'x-api-key',
  'x-goog-api-key': 'x-goog-api-key',
  'api-key': 'api-key',
  custom: 'Custom header',
  none: 'No authentication',
};

export interface ConnectionPreset {
  id: string;
  label: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  auth: AuthKind;
  hint: string;
}

export const CONNECTION_PRESETS: ConnectionPreset[] = [
  { id: 'openai', label: 'OpenAI', name: 'OpenAI', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', auth: 'bearer', hint: 'OpenAI API key' },
  { id: 'deepseek', label: 'DeepSeek', name: 'DeepSeek', protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', auth: 'bearer', hint: 'DeepSeek API key' },
  { id: 'openrouter', label: 'OpenRouter', name: 'OpenRouter', protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1', auth: 'bearer', hint: 'OpenRouter API key' },
  { id: 'groq', label: 'Groq', name: 'Groq', protocol: 'openai', baseUrl: 'https://api.groq.com/openai/v1', auth: 'bearer', hint: 'Groq API key' },
  { id: 'anthropic', label: 'Anthropic', name: 'Anthropic Claude', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', auth: 'x-api-key', hint: 'Anthropic API key' },
  { id: 'gemini', label: 'Google Gemini', name: 'Google Gemini', protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', auth: 'x-goog-api-key', hint: 'Google AI Studio key' },
  { id: 'mistral', label: 'Mistral', name: 'Mistral', protocol: 'openai', baseUrl: 'https://api.mistral.ai/v1', auth: 'bearer', hint: 'Mistral API key' },
  { id: 'xai', label: 'xAI', name: 'xAI', protocol: 'openai', baseUrl: 'https://api.x.ai/v1', auth: 'bearer', hint: 'xAI API key' },
  { id: 'together', label: 'Together', name: 'Together AI', protocol: 'openai', baseUrl: 'https://api.together.xyz/v1', auth: 'bearer', hint: 'Together API key' },
  { id: 'ollama', label: 'Ollama (local)', name: 'Ollama', protocol: 'openai', baseUrl: 'http://localhost:11434/v1', auth: 'none', hint: 'No key needed' },
  { id: 'lmstudio', label: 'LM Studio (local)', name: 'LM Studio', protocol: 'openai', baseUrl: 'http://localhost:1234/v1', auth: 'none', hint: 'No key needed' },
  { id: 'azure', label: 'Azure OpenAI', name: 'Azure OpenAI', protocol: 'openai', baseUrl: 'https://YOUR-RESOURCE.openai.azure.com/openai/deployments/YOUR-DEPLOYMENT', auth: 'api-key', hint: 'Azure OpenAI key' },
  { id: 'custom', label: 'Custom endpoint', name: 'My endpoint', protocol: 'openai', baseUrl: '', auth: 'bearer', hint: 'Your key' },
];

export const LARGE_PASTE_CHARS = 8000;
export const MAX_IMAGES_PER_MESSAGE = 8;
export const MAX_IMAGE_INPUT_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_EDGE = 1568;
export const MAX_IMAGE_OUTPUT_BYTES = 4 * 1024 * 1024;
export const MAX_TEXT_ATTACHMENT_BYTES = 512 * 1024;
export const MAX_TEXT_ATTACHMENT_CHARS = 180000;
