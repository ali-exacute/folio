import { describe, expect, it, vi } from 'vitest';
import { SSEParser, parseSSEText } from '../../src/lib/providers/sse';
import { authHeaders, parseEndpoint, redactHeaders, resolveUrls } from '../../src/lib/providers/url';
import { openaiAdapter } from '../../src/lib/providers/openai';
import { anthropicAdapter } from '../../src/lib/providers/anthropic';
import { geminiAdapter } from '../../src/lib/providers/gemini';
import { estimateContext, estimateTokens } from '../../src/lib/tokens';
import { getPath, latestDescendant, siblingInfo, validateTree } from '../../src/lib/chat/tree';
import { readClipboard, findDataUrlImage } from '../../src/lib/clipboard/paste';
import { sniffImageMime } from '../../src/lib/images/process';
import { extractPromptVariables, fillPromptVariables, normalizeGeneratedTitle, titleFromText } from '../../src/lib/text';
import { modelProfileKey } from '../../src/lib/id';
import type { Connection, MessageNode, ModelProfile, SecretRecord, Thread } from '../../src/types';
import { defaultGeneration, resolvedReasoningEffort } from '../../src/lib/constants';

function connection(overrides: Partial<Connection> = {}): Connection {
  return { id: 'c1', name: 'Test', protocol: 'openai', baseUrl: 'https://api.example.com/v1', auth: 'bearer', authHeaderName: 'Authorization', extraQuery: {}, modelsPath: '', rememberKey: false, createdAt: 1, updatedAt: 1, ...overrides };
}
const secret: SecretRecord = { apiKey: 'test-key', headers: {} };
const profile: ModelProfile = { key: 'c1::mock', connectionId: 'c1', modelId: 'mock', updatedAt: 1, contextWindow: 1000, maxOutput: 100 };
function node(id: string, threadId: string, parentId: string | null, role: 'user' | 'assistant', overrides: Partial<MessageNode> = {}): MessageNode {
  return { id, threadId, parentId, role, text: role === 'assistant' ? 'answer' : 'question', attachments: [], status: 'complete', createdAt: Number(id.replace(/\D/g, '')) || 1, updatedAt: 1, ...overrides };
}

describe('SSE parser', () => {
  it('handles chunk boundaries, CRLF, comments and multiline data', () => {
    const parser = new SSEParser();
    const events = [];
    for (const chunk of ['event: message\r', '\ndata: hel', 'lo\r\ndata: world\r\n\r\n: comment\n', 'data: tail\n\n']) events.push(...parser.feed(chunk));
    events.push(...parser.end());
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ event: 'message', data: 'hello\nworld' });
    expect(events[1]).toMatchObject({ event: 'message', data: 'tail' });
  });
  it('parses a full SSE string', () => {
    expect(parseSSEText('data: one\n\ndata: two\n\n').map((event) => event.data)).toEqual(['one', 'two']);
  });
});

describe('endpoint resolution and auth', () => {
  it('normalizes base, full and host URLs', () => {
    expect(resolveUrls(connection(), 'm', true).chatUrl(true)).toBe('https://api.example.com/v1/chat/completions');
    expect(resolveUrls(connection({ baseUrl: 'https://api.example.com' }), 'm', true).chatUrl(true)).toBe('https://api.example.com/v1/chat/completions');
    expect(resolveUrls(connection({ baseUrl: 'https://api.example.com/v1/chat/completions' }), 'm', true).chatUrl(true)).toBe('https://api.example.com/v1/chat/completions');
    expect(resolveUrls(connection({ baseUrl: 'https://api.example.com/v1/models' }), 'm', true).chatUrl(true)).toBe('https://api.example.com/v1/chat/completions');
    expect(resolveUrls(connection({ baseUrl: 'https://api.example.com/chat/completions' }), 'm', true).chatUrl(true)).toBe('https://api.example.com/chat/completions');
    expect(resolveUrls(connection({ protocol: 'anthropic', baseUrl: 'https://api.example.com/messages' }), 'm', true).chatUrl(true)).toBe('https://api.example.com/messages');
  });
  it('builds Anthropic and Gemini URLs', () => {
    const anthropic = connection({ protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' });
    expect(resolveUrls(anthropic, 'm', true).chatUrl(true)).toBe('https://api.anthropic.com/v1/messages');
    const gemini = connection({ protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', auth: 'x-goog-api-key' });
    expect(resolveUrls(gemini, 'models/gemini-x', true).chatUrl(true)).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-x:streamGenerateContent?alt=sse');
    expect(resolveUrls(gemini, 'gemini-x', false).chatUrl(false)).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent');
  });
  it('adds extra query parameters and supports a models override', () => {
    const resolved = resolveUrls(connection({ extraQuery: { 'api-version': '2024-10-21' }, modelsPath: '/custom/models' }), 'm', true);
    expect(resolved.chatUrl(true)).toContain('api-version=2024-10-21');
    expect(resolved.modelsUrl).toBe('https://api.example.com/custom/models?api-version=2024-10-21');
  });
  it('rejects credentials in the URL and unsupported schemes', () => {
    expect(() => parseEndpoint('https://user:pass@example.com/v1')).toThrow(/username and password/i);
    expect(() => parseEndpoint('https://example.com/v1?api_key=secret')).toThrow(/credential/i);
    expect(() => parseEndpoint('ftp://example.com/v1')).toThrow(/http/i);
  });
  it('redacts custom auth header names and extra sensitive headers', () => {
    const redacted = redactHeaders({ 'X-Auth': 'secret-value', 'X-Tenant': 'work' }, ['x-auth']);
    expect(redacted['X-Auth']).not.toContain('secret-value');
    expect(redacted['X-Tenant']).toBe('work');
  });
  it('builds the provider-specific auth headers', () => {
    const anthropic = authHeaders(connection({ protocol: 'anthropic', auth: 'x-api-key' }), secret);
    expect(anthropic['x-api-key']).toBe('test-key');
    expect(anthropic['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(authHeaders(connection(), { apiKey: 'abc', headers: { 'X-Tenant': 'work' } })).toMatchObject({ Authorization: 'Bearer abc', 'X-Tenant': 'work' });
  });
});

describe('provider request shapes', () => {
  const messages = [
    { role: 'user' as const, text: 'Look at this', images: [{ mime: 'image/png', base64: 'AAAA' }] },
    { role: 'assistant' as const, text: 'I see it.' },
    { role: 'user' as const, text: 'What next?' },
  ];
  const settings = { temperature: 0.3, topP: 0.9, maxTokens: 256, reasoningEffort: 'medium' as const, stream: true };
  it('builds an OpenAI-compatible body with system, image and usage streaming', () => {
    const request = openaiAdapter.buildRequest({ connection: connection(), secret, modelId: 'mock', profile: { ...profile, reasoning: true }, messages, systemPrompt: 'Be brief.', settings });
    const body = request.body as { messages: Array<{ role: string; content: unknown }>; stream: boolean; stream_options: unknown; reasoning_effort: string; max_tokens: number };
    expect(body.messages[0]).toEqual({ role: 'system', content: 'Be brief.' });
    expect(body.messages[1].role).toBe('user');
    expect(Array.isArray(body.messages[1].content)).toBe(true);
    expect((body.messages[1].content as Array<{ type: string }>)[1].type).toBe('image_url');
    expect(body.stream_options).toEqual({ include_usage: true });
    expect(body.reasoning_effort).toBe('medium');
    expect(body.max_tokens).toBe(256);
  });
  it('builds an Anthropic Messages body', () => {
    const request = anthropicAdapter.buildRequest({ connection: connection({ protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' }), secret: { apiKey: 'k', headers: {} }, modelId: 'claude-mock', profile, messages, systemPrompt: 'Be brief.', settings });
    const body = request.body as { system: string; max_tokens: number; messages: Array<{ content: unknown }>; stream: boolean };
    expect(body.system).toBe('Be brief.');
    expect(body.max_tokens).toBe(256);
    expect(body.stream).toBe(true);
    expect(Array.isArray(body.messages[0].content)).toBe(true);
    expect((body.messages[0].content as Array<{ type: string }>)[0].type).toBe('image');
    expect(request.url).toBe('https://api.anthropic.com/v1/messages');
  });
  it('builds a Gemini generateContent body', () => {
    const request = geminiAdapter.buildRequest({ connection: connection({ protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', auth: 'x-goog-api-key' }), secret: { apiKey: 'k', headers: {} }, modelId: 'gemini-mock', profile: { ...profile, reasoning: true }, messages, systemPrompt: 'Be brief.', settings });
    const body = request.body as { systemInstruction: unknown; contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>; generationConfig: { maxOutputTokens: number; thinkingConfig: unknown } };
    expect(body.systemInstruction).toBeTruthy();
    expect(body.contents[0].role).toBe('user');
    expect(body.contents[0].parts.some((part) => 'inlineData' in part)).toBe(true);
    expect(body.generationConfig.maxOutputTokens).toBe(256);
    expect(body.generationConfig.thinkingConfig).toBeTruthy();
    expect(request.url).toContain(':streamGenerateContent?alt=sse');
  });
  it('defaults effort to high for reasoning profiles and omits it for others', () => {
    const settings = { ...defaultGeneration(), reasoningEffort: 'auto' as const };
    expect(resolvedReasoningEffort(settings.reasoningEffort)).toBe('high');
    const reasoning = openaiAdapter.buildRequest({ connection: connection(), secret, modelId: 'mock', profile: { ...profile, reasoning: true }, messages, systemPrompt: '', settings });
    expect((reasoning.body as { reasoning_effort?: string }).reasoning_effort).toBe('high');
    const plain = openaiAdapter.buildRequest({ connection: connection(), secret, modelId: 'mock', profile: { ...profile, reasoning: false }, messages, systemPrompt: '', settings });
    expect((plain.body as { reasoning_effort?: string }).reasoning_effort).toBeUndefined();
  });
});

describe('model capability discovery', () => {
  it('reads top-level gateway reasoning, vision, context and output fields', async () => {
    const payload = { data: [{
      id: 'deepseek-v4.1-flash-1214', object: 'model', context_window: 1048576, max_output_tokens: 393216,
      supports_reasoning: true, supports_vision: true, input_modalities: ['text', 'image'], output_modalities: ['text'],
    }] };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true, status: 200, headers: new Headers({ 'Content-Type': 'application/json' }), json: async () => payload,
    } as unknown as Response);
    try {
      const models = await openaiAdapter.listModels(connection(), secret);
      expect(models).toEqual([expect.objectContaining({
        id: 'deepseek-v4.1-flash-1214', contextWindow: 1048576, maxOutput: 393216, reasoning: true, vision: true,
      })]);
    } finally { fetchMock.mockRestore(); }
  });
});

describe('token estimate and tree', () => {
  it('gives a positive conservative token estimate', () => {
    expect(estimateTokens('hello world')).toBeGreaterThan(2);
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('你好世界')).toBeGreaterThan(3);
  });
  it('blocks when a known context window is exceeded', () => {
    const path = [node('n1', 't', null, 'user', { text: 'x'.repeat(4000) }), node('n2', 't', 'n1', 'assistant', { text: 'y'.repeat(4000) })];
    const estimate = estimateContext({ systemPrompt: '', references: [], path, profile: { ...profile, contextWindow: 100 }, settings: { temperature: 1, topP: 1, reasoningEffort: 'auto', stream: true, maxTokens: 100 } });
    expect(estimate.known).toBe(true);
    expect(estimate.overBy).toBeGreaterThan(0);
  });
  it('walks paths, siblings and latest descendants', () => {
    const nodes: Record<string, MessageNode> = {};
    for (const n of [node('n1', 't', null, 'user'), node('n2', 't', 'n1', 'assistant'), node('n3', 't', 'n1', 'assistant', { createdAt: 9 }), node('n4', 't', 'n3', 'user'), node('n5', 't', 'n4', 'assistant')]) nodes[n.id] = n;
    expect(getPath(nodes, 'n5').map((n) => n.id)).toEqual(['n1', 'n3', 'n4', 'n5']);
    expect(siblingInfo(nodes, nodes.n3).count).toBe(2);
    expect(latestDescendant(nodes, 'n1')).toBe('n5');
    expect(validateTree('t', nodes)).toEqual([]);
  });
});

describe('clipboard, text and image helpers', () => {
  function dataTransfer(text: string, files: File[], html = '') {
    return {
      getData: (type: string) => type === 'text/plain' ? text : type === 'text/html' ? html : '',
      files,
      items: files.map((file) => ({ kind: 'file', getAsFile: () => file })),
    } as unknown as DataTransfer;
  }
  it('classifies text, files and mixed clipboard payloads', () => {
    const image = new File([new Uint8Array([1, 2, 3])], 'shot.png', { type: 'image/png' });
    expect(readClipboard(dataTransfer('hello', [])).mode).toBe('text');
    expect(readClipboard(dataTransfer('hello', [image])).mode).toBe('mixed');
    expect(readClipboard(dataTransfer('hello', [image])).shouldPreventDefault).toBe(false);
    expect(readClipboard(dataTransfer('', [image])).mode).toBe('files');
    expect(readClipboard(dataTransfer('', [image])).shouldPreventDefault).toBe(true);
    expect(readClipboard(dataTransfer('', [], '<img src="data:image/png;base64,AAAA">')).mode).toBe('html-image');
    const htmlWithText = readClipboard(dataTransfer('caption', [], '<img src="data:image/png;base64,AAAA">'));
    expect(htmlWithText.mode).toBe('mixed');
    expect(htmlWithText.shouldPreventDefault).toBe(false);
    expect(findDataUrlImage('<img src="data:image/png;base64,AAAA">')).toContain('data:image/png');
  });
  it('sniffs raster signatures and rejects unknown bytes', () => {
    expect(sniffImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff]))).toBe('image/jpeg');
    expect(sniffImageMime(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBe('image/gif');
    expect(sniffImageMime(new Uint8Array([1, 2, 3, 4]))).toBeNull();
  });
  it('derives titles and fills prompt variables', () => {
    expect(titleFromText('  # A useful title\nmore')).toBe('A useful title');
    expect(titleFromText('', true)).toBe('Image prompt');
    const body = 'Review {{ document }} for {{focus}}. Keep {{focus}} in mind.';
    expect(extractPromptVariables(body)).toEqual(['document', 'focus']);
    expect(fillPromptVariables(body, { document: 'the lease', focus: 'rent' })).toContain('Review the lease for rent');
  });
  it('normalizes generated titles', () => {
    expect(normalizeGeneratedTitle('```text\nTitle: Quiet weekend planning.\n```')).toBe('Quiet weekend planning');
    expect(normalizeGeneratedTitle('"**Launch notes**"')).toBe('Launch notes');
    expect(normalizeGeneratedTitle('{"title":"Contract review"}')).toBe('Contract review');
    expect(normalizeGeneratedTitle('   ')).toBeNull();
    expect(normalizeGeneratedTitle('x'.repeat(90))?.length).toBe(80);
  });
  it('builds stable model keys', () => {
    expect(modelProfileKey('c1', 'a:b')).toBe('c1::a:b');
  });
});
