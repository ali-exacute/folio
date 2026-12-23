import type { ChatInput } from '../providers';
import type { GenerationSettings } from '../../types';
import { defaultGeneration } from '../constants';
import { getAdapter } from '../providers';
import { useApp } from '../../store/app';
import { getPath } from './tree';
import { needsAuthKey } from './request';
import { normalizeGeneratedTitle } from '../text';

export const TITLE_SYSTEM_PROMPT = 'Folio thread title generator. Write one concise title for the conversation. Reply with only the title: no quotes, no markdown, no explanation. Use the language of the user. Keep it to at most 6 words and 60 characters.';

const TITLE_TIMEOUT_MS = 30000;

export function titleSettings(): GenerationSettings {
  return { ...defaultGeneration(), temperature: 0.2, topP: 1, reasoningEffort: 'low', stream: false };
}

export function buildTitlePrompt(userText: string, assistantText: string): string {
  const user = userText.trim().slice(0, 3000) || 'The user sent an image with no text.';
  const reply = assistantText.trim().slice(0, 3000) || 'The assistant has not written a text reply.';
  return 'First user message:\n' + user + '\n\nFirst assistant reply:\n' + reply + '\n\nWrite the title now.';
}

export async function maybeGenerateThreadTitle(threadId: string, assistantNodeId: string): Promise<void> {
  const initial = useApp.getState();
  const assistant = initial.nodes[assistantNodeId];
  if (!assistant || assistant.role !== 'assistant' || assistant.status !== 'complete') return;
  const thread = initial.threads.find((item) => item.id === threadId);
  if (!thread || thread.titleState !== 'heuristic') return;
  if (!(await initial.beginTitleGeneration(threadId))) return;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TITLE_TIMEOUT_MS);
  try {
    const state = useApp.getState();
    const node = state.nodes[assistantNodeId];
    const snapshot = node?.model;
    if (!snapshot) throw new Error('No model snapshot for the title request.');
    const profile = state.models[snapshot.profileKey];
    const connection = state.connections.find((item) => item.id === snapshot.connectionId);
    if (!profile || !connection) throw new Error('The title model is no longer available.');
    const secret = state.secrets[connection.id];
    if (needsAuthKey(connection, secret)) throw new Error('The title model has no key.');
    const path = getPath(state.nodes, assistantNodeId);
    const firstUser = path.find((item) => item.role === 'user');
    const userText = firstUser?.text || '';
    const replyText = node?.text || '';
    if (!userText.trim() && !replyText.trim()) throw new Error('Nothing to title.');

    const input: ChatInput = {
      connection, secret: secret || { apiKey: '', headers: {} }, modelId: snapshot.modelId,
      profile, messages: [{ role: 'user', text: buildTitlePrompt(userText, replyText) }],
      systemPrompt: TITLE_SYSTEM_PROMPT, settings: titleSettings(),
    };
    const result = await getAdapter(connection.protocol).send(input, controller.signal, {});
    const title = normalizeGeneratedTitle(result.text);
    if (!title) throw new Error('The model returned no usable title.');
    await useApp.getState().applyGeneratedTitle(threadId, title);
  } catch {
    await useApp.getState().failTitleGeneration(threadId);
  } finally {
    clearTimeout(timer);
  }
}
