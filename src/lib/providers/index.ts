import type { Protocol } from '../../types';
import type { ProviderAdapter } from './types';
import { openaiAdapter } from './openai';
import { anthropicAdapter } from './anthropic';
import { geminiAdapter } from './gemini';

export const ADAPTERS: Record<Protocol, ProviderAdapter> = {
  openai: openaiAdapter,
  anthropic: anthropicAdapter,
  gemini: geminiAdapter,
};

export function getAdapter(protocol: Protocol): ProviderAdapter {
  return ADAPTERS[protocol];
}

export * from './types';
export * from './errors';
export * from './url';
