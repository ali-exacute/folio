import { afterEach, describe, expect, it, vi } from 'vitest';
import { openaiAdapter } from '../../src/lib/providers/openai';
import { anthropicAdapter } from '../../src/lib/providers/anthropic';
import { geminiAdapter } from '../../src/lib/providers/gemini';
import type { ChatInput, ProviderMessage } from '../../src/lib/providers/types';
import type { Connection, ModelProfile, SecretRecord } from '../../src/types';
import { defaultGeneration } from '../../src/lib/constants';
import { WEB_SEARCH_TOOL } from '../../src/lib/websearch/tool';

const secret: SecretRecord = { apiKey: 'test-key', headers: {} };
const profile: ModelProfile = { key: 'c1::mock', connectionId: 'c1', modelId: 'mock', updatedAt: 1 };
const settings = { ...defaultGeneration(), stream: true };
function connection(protocol: Connection['protocol']): Connection {
  return {
    id: 'c1', name: 'Test', protocol, baseUrl: protocol === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta' : 'https://api.example.com/v1',
    auth: protocol === 'anthropic' ? 'x-api-key' : protocol === 'gemini' ? 'x-goog-api-key' : 'bearer',
    authHeaderName: 'Authorization', extraQuery: {}, modelsPath: '', rememberKey: false, createdAt: 1, updatedAt: 1,
  };
}
const round: ProviderMessage[] = [
  { role: 'user', text: 'Find the example note.' },
  { role: 'assistant', text: '', toolCalls: [{ id: 'call_1', name: 'search_web', arguments: '{"query":"example note"}', signature: 'sig_1' }] },
  { role: 'tool', text: '{"status":"used"}', toolCallId: 'call_1', toolName: 'search_web' },
];
function input(protocol: Connection['protocol']): ChatInput {
  return { connection: connection(protocol), secret, modelId: 'mock', profile, messages: round, systemPrompt: 'Be brief.', settings, tools: [WEB_SEARCH_TOOL] };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('native web-search tool requests', () => {
  it('serializes an assistant tool call and its result for all three protocols', () => {
    const openai = openaiAdapter.buildRequest(input('openai')).body as { tools: any[]; tool_choice: string; messages: any[] };
    expect(openai.tool_choice).toBe('auto');
    expect(openai.tools[0].function.name).toBe('search_web');
    expect(openai.messages[2]).toMatchObject({ role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'search_web', arguments: '{"query":"example note"}' } }] });
    expect(openai.messages[3]).toMatchObject({ role: 'tool', tool_call_id: 'call_1', content: '{"status":"used"}' });

    const anthropic = anthropicAdapter.buildRequest(input('anthropic')).body as { tools: any[]; messages: any[] };
    expect(anthropic.tools[0]).toMatchObject({ name: 'search_web', input_schema: WEB_SEARCH_TOOL.parameters });
    expect(anthropic.messages[1].content[0]).toEqual({ type: 'tool_use', id: 'call_1', name: 'search_web', input: { query: 'example note' } });
    expect(anthropic.messages[2].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'call_1' });

    const gemini = geminiAdapter.buildRequest(input('gemini')).body as { tools: any[]; contents: any[] };
    expect(gemini.tools[0].functionDeclarations[0].name).toBe('search_web');
    expect(gemini.contents[1].parts[0]).toMatchObject({ functionCall: { name: 'search_web', args: { query: 'example note' } }, thoughtSignature: 'sig_1' });
    expect(gemini.contents[2].parts[0]).toMatchObject({ functionResponse: { name: 'search_web' } });
  });

  it('accumulates streamed OpenAI tool arguments', async () => {
    const chunks = [
      { choices: [{ delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', function: { name: 'search_web', arguments: '' } }] }, finish_reason: null }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"query":' } }] }, finish_reason: null }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"example note"}' } }] }, finish_reason: null }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ];
    const body = chunks.map((chunk) => 'data: ' + JSON.stringify(chunk) + '\n\n').join('') + 'data: [DONE]\n\n';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })));
    const result = await openaiAdapter.send(input('openai'), new AbortController().signal, {});
    expect(result.toolCalls).toEqual([{ id: 'call_1', name: 'search_web', arguments: '{"query":"example note"}' }]);
    expect(result.finishReason).toBe('tool_calls');
  });

  it('accumulates streamed Anthropic tool input JSON', async () => {
    const events: Array<[string, Record<string, unknown>]> = [
      ['message_start', { message: { id: 'msg_1', usage: { input_tokens: 10, output_tokens: 1 } } }],
      ['content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'search_web', input: {} } }],
      ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"query":' } }],
      ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '"example note"}' } }],
      ['content_block_stop', { index: 0 }],
      ['message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 8 } }],
      ['message_stop', {}],
    ];
    const body = events.map(([event, payload]) => 'event: ' + event + '\ndata: ' + JSON.stringify({ type: event, ...payload }) + '\n\n').join('');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })));
    const result = await anthropicAdapter.send(input('anthropic'), new AbortController().signal, {});
    expect(result.toolCalls).toEqual([{ id: 'toolu_1', name: 'search_web', arguments: '{"query":"example note"}' }]);
  });

  it('reads Gemini function calls and keeps their thought signature', async () => {
    const chunk = { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'search_web', args: { query: 'example note' } }, thoughtSignature: 'sig_1' }] }, finishReason: 'STOP' }] };
    vi.stubGlobal('fetch', vi.fn(async () => new Response('data: ' + JSON.stringify(chunk) + '\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } })));
    const result = await geminiAdapter.send(input('gemini'), new AbortController().signal, {});
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls?.[0]).toMatchObject({ name: 'search_web', arguments: '{"query":"example note"}', signature: 'sig_1' });
  });
});
