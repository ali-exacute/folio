import type { GenerationSettings, MessageNode, ModelProfile, Reference } from '../types';

/** Deliberately conservative and provider-agnostic. Exact API usage replaces this when available. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjk = (text.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g) || []).length;
  const rest = text.length - cjk;
  return Math.ceil(cjk * 1.15 + rest / 4) + 4;
}

export function estimateImageTokens(width?: number, height?: number): number {
  if (!width || !height) return 1000;
  return Math.min(1600, Math.max(300, Math.ceil((width * height) / 750)));
}

export interface AttachmentInfo {
  kind: 'image' | 'text';
  width?: number;
  height?: number;
  textChars?: number;
}

export interface ContextEstimate {
  system: number;
  references: number;
  web: number;
  messages: number;
  images: number;
  total: number;
  contextWindow?: number;
  maxOutput?: number;
  remaining?: number;
  overBy?: number;
  known: boolean;
}

export function estimateContext(args: {
  systemPrompt: string;
  references: Reference[];
  webPrompt?: string;
  path: MessageNode[];
  profile?: ModelProfile | null;
  settings: GenerationSettings;
  imageDimensions?: Record<string, { width?: number; height?: number }>;
  attachmentInfo?: Record<string, AttachmentInfo>;
}): ContextEstimate {
  const { systemPrompt, references, webPrompt = '', path, profile, settings, imageDimensions = {}, attachmentInfo = {} } = args;
  const system = estimateTokens(systemPrompt);
  const refs = references.filter((r) => r.enabled).reduce((sum, r) => sum + estimateTokens('## Reference: ' + r.title + '\n' + r.text), 0);
  const web = estimateTokens(webPrompt);
  let messages = 0;
  let images = 0;
  for (const node of path) {
    if (node.role === 'assistant') {
      if (node.status === 'complete' || node.status === 'stopped') messages += estimateTokens(node.text);
    } else {
      messages += estimateTokens(node.text) + 8;
      for (const id of node.attachments) {
        const info = attachmentInfo[id];
        if (info?.kind === 'text') messages += estimateTokens('x'.repeat(info.textChars || 0));
        else {
          const dim = imageDimensions[id];
          images += dim ? estimateImageTokens(dim.width, dim.height) : estimateImageTokens(info?.width, info?.height);
        }
      }
    }
  }
  const total = system + refs + web + messages + images;
  const contextWindow = profile?.contextWindow;
  const maxOutput = settings.maxTokens ?? profile?.maxOutput;
  const known = typeof contextWindow === 'number' && contextWindow > 0;
  const remaining = known ? contextWindow - total - (maxOutput || 0) : undefined;
  return {
    system, references: refs, web, messages, images, total, contextWindow, maxOutput,
    remaining, overBy: known && remaining !== undefined && remaining < 0 ? -remaining : undefined, known,
  };
}

export function costOf(usage: { inputTokens?: number; outputTokens?: number } | undefined, profile?: ModelProfile | null): number | undefined {
  if (!usage || !profile) return undefined;
  if (profile.inputPrice === undefined && profile.outputPrice === undefined) return undefined;
  const inCost = ((usage.inputTokens || 0) / 1_000_000) * (profile.inputPrice || 0);
  const outCost = ((usage.outputTokens || 0) / 1_000_000) * (profile.outputPrice || 0);
  return inCost + outCost;
}
