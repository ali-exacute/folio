import type { GenerationSettings, LoadedSkill, MessageNode, ModelProfile, Project, Thread, Usage, WebSearchSnapshot, Workspace } from '../../types';
import { DEFAULT_WORKSPACE_ID, defaultGeneration } from '../constants';
import { useApp } from '../../store/app';
import { getPath, hasStreamingNode } from './tree';
import { uid, splitModelProfileKey } from '../id';
import { titleFromText } from '../text';
import { estimateContext, estimateImageTokens, estimateTokens } from '../tokens';
import { getAttachments } from '../storage/db';
import { buildProviderMessages, composeThreadContext, modelSnapshotFor, needsAuthKey, resolveThreadSkills } from './request';
import { getAdapter, ProviderError, redactHeaders, type ChatInput, type ProviderMessage } from '../providers';
import { isAbortError } from '../providers/errors';
import { isSensitiveQueryKey } from '../providers/url';
import { registerRun, unregisterRun, abortRun, abortThreadRuns } from './runRegistry';
import { maybeGenerateThreadTitle } from './title';
import { normalizeWebQuery, searchWeb } from '../websearch/mwmbl';
import { MAX_WEB_SEARCHES, MAX_WEB_SEARCH_ROUNDS, WEB_SEARCH_TOOL, WEB_SEARCH_TOOL_NAME, parseWebSearchArguments, webSearchToolResult } from '../websearch/tool';

const capabilityRefreshAttempts = new Set<string>();

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'The request failed. Check the endpoint and try again.';
}

function failNode(nodeId: string, message: string): void {
  const state = useApp.getState();
  state.patchNode(nodeId, { status: 'error', error: message });
  void state.saveNodeNow(nodeId);
}

async function findWebResults(query: string, signal: AbortSignal): Promise<WebSearchSnapshot | null> {
  try {
    return await searchWeb(query, signal);
  } catch (error) {
    if (signal.aborted) return null;
    return { status: 'failed', query: normalizeWebQuery(query), searchedAt: Date.now(), sources: [], error: errorText(error) };
  }
}

function addUsage(previous: Usage | undefined, next: Usage | undefined): Usage | undefined {
  if (!next) return previous;
  if (!previous) return { ...next };
  const sum = (a?: number, b?: number) => a === undefined && b === undefined ? undefined : (a || 0) + (b || 0);
  return {
    inputTokens: sum(previous.inputTokens, next.inputTokens),
    outputTokens: sum(previous.outputTokens, next.outputTokens),
    totalTokens: sum(previous.totalTokens, next.totalTokens),
    cacheReadTokens: sum(previous.cacheReadTokens, next.cacheReadTokens),
    cacheWriteTokens: sum(previous.cacheWriteTokens, next.cacheWriteTokens),
    ...(previous.estimated || next.estimated ? { estimated: true } : {}),
  };
}

function isToolRejection(error: unknown): boolean {
  return error instanceof ProviderError
    && error.code === 'bad-request'
    && /tool|function[\s_-]?call/i.test((error.detail || '') + ' ' + error.message);
}

async function ensureProfile(modelKey: string): Promise<ModelProfile | null> {
  const parsed = splitModelProfileKey(modelKey);
  if (!parsed) return null;
  let profile = await useApp.getState().ensureModelProfile(parsed.connectionId, parsed.modelId);
  if (profile && profile.reasoning === undefined && !capabilityRefreshAttempts.has(parsed.connectionId)) {
    capabilityRefreshAttempts.add(parsed.connectionId);
    const models = await useApp.getState().loadModels(parsed.connectionId);
    if (models) profile = await useApp.getState().ensureModelProfile(parsed.connectionId, parsed.modelId);
  }
  return profile;
}

function pathHasStreaming(state: ReturnType<typeof useApp.getState>, threadId: string): boolean {
  return hasStreamingNode(state.nodes, threadId);
}

function workspaceForThread(thread: Thread | null | undefined, workspaces: Workspace[], activeWorkspaceId: string | null): Workspace | null {
  if (thread) return workspaces.find((workspace) => workspace.id === (thread.workspaceId || DEFAULT_WORKSPACE_ID)) || workspaces[0] || null;
  return workspaces.find((workspace) => workspace.id === activeWorkspaceId) || workspaces.find((workspace) => workspace.id === DEFAULT_WORKSPACE_ID) || workspaces[0] || null;
}

function projectForThread(thread: Thread | null | undefined, projects: Project[]): Project | null {
  return thread?.projectId ? projects.find((project) => project.id === thread.projectId) || null : null;
}

export interface AttachmentBudgetInfo {
  kind: 'image' | 'text';
  width?: number;
  height?: number;
  textChars?: number;
}

async function attachmentInfoFor(attachments: Array<{ id: string; kind: 'image' | 'text'; width?: number; height?: number; blob: Blob }>): Promise<Record<string, AttachmentBudgetInfo>> {
  const info: Record<string, AttachmentBudgetInfo> = {};
  for (const attachment of attachments) {
    if (attachment.kind === 'text') {
      let chars = 0;
      try { chars = (await attachment.blob.text()).length; } catch { /* count zero if unreadable */ }
      info[attachment.id] = { kind: 'text', textChars: chars };
    } else {
      info[attachment.id] = { kind: 'image', width: attachment.width, height: attachment.height };
    }
  }
  return info;
}

async function attachmentInfoForPath(path: MessageNode[], newAttachments: Array<{ id: string; kind: 'image' | 'text'; width?: number; height?: number; blob: Blob }>): Promise<Record<string, AttachmentBudgetInfo>> {
  const ids = new Set<string>();
  for (const node of path) for (const id of node.attachments) ids.add(id);
  for (const attachment of newAttachments) ids.add(attachment.id);
  if (ids.size === 0) return {};
  const all = await getAttachments(Array.from(ids));
  return attachmentInfoFor(all);
}

function addedTokens(text: string, attachments: Array<{ id: string }>, info: Record<string, AttachmentBudgetInfo>): number {
  let total = estimateTokens(text);
  for (const attachment of attachments) {
    const item = info[attachment.id];
    if (item?.kind === 'text') total += estimateTokens('x'.repeat(item.textChars || 0));
    else total += estimateImageTokens(item?.width, item?.height);
  }
  return total;
}

export async function sendMessage(threadId: string | null, text: string, attachmentIds: string[], options: { editNodeId?: string; generation?: Partial<GenerationSettings> } = {}): Promise<boolean> {
  let state = useApp.getState();
  if (!text.trim() && attachmentIds.length === 0) return false;
  let thread: Thread | undefined = threadId ? state.threads.find((item) => item.id === threadId) : undefined;
  if (threadId && !thread) return false;
  if (thread && pathHasStreaming(state, thread.id)) {
    state.pushToast('This thread is still replying. Stop it before sending another message.', 'error');
    return false;
  }
  if (thread?.archived) {
    state.pushToast('This thread is archived. Restore it before sending.', 'error');
    return false;
  }
  const workspace = workspaceForThread(thread, state.workspaces, state.activeWorkspaceId);
  const workspaceModelKey = workspace?.defaultModelKey && state.models[workspace.defaultModelKey] ? workspace.defaultModelKey : null;
  const modelKey = thread ? (thread.currentModelKey || workspaceModelKey || state.ui.lastModelKey) : (workspaceModelKey || state.ui.lastModelKey);
  if (!modelKey) {
    state.pushToast('Choose a model before sending your first message.', 'error');
    state.openModelPicker();
    return false;
  }
  const profile = await ensureProfile(modelKey);
  if (!profile) {
    state.pushToast('That model is no longer connected. Choose another model.', 'error');
    return false;
  }
  const connection = state.connections.find((item) => item.id === profile.connectionId);
  if (!connection) {
    state.pushToast('The connection for this model is missing. Choose another model or add a connection.', 'error');
    return false;
  }
  const secret = state.secrets[connection.id];
  if (needsAuthKey(connection, secret)) {
    state.pushToast('Add an API key for ' + connection.name + ' in Settings, Connections.', 'error');
    return false;
  }
  let parentId: string | null = thread ? thread.activeLeafId : null;
  if (options.editNodeId) {
    if (!thread) { state.pushToast('That message could not be edited.', 'error'); return false; }
    const edited = state.nodes[options.editNodeId];
    if (!edited || edited.role !== 'user' || edited.threadId !== thread.id) {
      state.pushToast('That message could not be edited.', 'error');
      return false;
    }
    parentId = edited.parentId;
  }
  const newAttachments = attachmentIds.length ? await getAttachments(attachmentIds) : [];
  if (newAttachments.some((item) => item.kind === 'image') && profile.vision === false) {
    state.pushToast('This model is marked as text-only. Remove the image, mark it vision-capable in the inspector, or choose a vision model.', 'error');
    return false;
  }
  const project = projectForThread(thread, state.projects);
  const path = getPath(state.nodes, parentId);
  const settings = { ...(thread?.generation ?? defaultGeneration()), ...(options.generation || {}) };
  let activeSkills: LoadedSkill[] = [];
  if (workspace?.skillSlugs?.length || project?.skillSlugs?.length || thread?.skillSlugs?.length) {
    if (!state.skillsLoaded) { await state.loadSkills(); state = useApp.getState(); }
    const resolved = resolveThreadSkills(thread ?? null, state.skills, workspace, project);
    if (resolved.missing.length) {
      state.pushToast('A skill used here is not available: ' + resolved.missing.join(', ') + '. Refresh Skills or remove it.', 'error');
      return false;
    }
    activeSkills = resolved.skills;
  }
  const attachmentInfo = await attachmentInfoForPath(path, newAttachments);
  const context = thread ? composeThreadContext({ thread, references: state.references, skills: activeSkills, workspace, project }) : null;
  const estimate = estimateContext({
    systemPrompt: context?.instructions || '', references: context?.references || [], path, profile, settings, attachmentInfo,
  });
  const added = addedTokens(text, newAttachments, attachmentInfo);
  if (estimate.known && estimate.remaining !== undefined && estimate.remaining - added < 0) {
    state.setInspectorOpen(true);
    state.pushToast('This message would exceed the model\'s context window. Open the inspector to see the breakdown and reduce the history, references, or output reserve.', 'error');
    return false;
  }

  if (!thread) {
    thread = await state.createThread({ generation: settings });
    state = useApp.getState();
  }
  const activeThread = thread;
  const now = Date.now();
  const userNode: MessageNode = {
    id: uid('n'), threadId: activeThread.id, parentId, role: 'user', text, attachments: [...attachmentIds],
    status: 'complete', createdAt: now, updatedAt: now,
  };
  const assistantNode: MessageNode = {
    id: uid('n'), threadId: activeThread.id, parentId: userNode.id, role: 'assistant', text: '', reasoning: '',
    attachments: [], status: 'streaming', createdAt: now + 1, updatedAt: now + 1,
    model: modelSnapshotFor(profile, connection), settingsSnapshot: { ...activeThread.generation },
  };
  const firstMessage = !Object.values(state.nodes).some((node) => node.threadId === activeThread.id);
  const patch: Partial<Thread> = {
    activeLeafId: assistantNode.id, currentModelKey: modelKey, draft: '',
    ...(firstMessage ? { title: titleFromText(text, attachmentIds.length > 0), titleState: 'heuristic' as const } : {}),
  };
  state.setCompareView(null);
  await state.addNodes(activeThread.id, [userNode, assistantNode], patch);
  void runAssistant(assistantNode.id);
  return true;
}

export async function sendCompare(threadId: string | null, text: string, attachmentIds: string[], modelKeys: string[], generation?: Partial<GenerationSettings>): Promise<boolean> {
  let state = useApp.getState();
  const keys = Array.from(new Set(modelKeys)).slice(0, 3);
  if (keys.length < 2) {
    state.pushToast('Pick at least two models to compare.', 'error');
    return false;
  }
  if (!text.trim() && attachmentIds.length === 0) return false;
  let thread: Thread | undefined = threadId ? state.threads.find((item) => item.id === threadId) : undefined;
  if (threadId && !thread) return false;
  if (thread && pathHasStreaming(state, thread.id)) {
    state.pushToast('This thread is still replying. Stop it before starting a comparison.', 'error');
    return false;
  }
  if (thread?.archived) {
    state.pushToast('This thread is archived. Restore it before sending.', 'error');
    return false;
  }
  const profiles: Array<{ profile: ModelProfile; connection: NonNullable<typeof state.connections[number]>; key: string }> = [];
  for (const key of keys) {
    const profile = await ensureProfile(key);
    if (!profile) { state.pushToast('A selected model is missing. Choose again.', 'error'); return false; }
    const connection = state.connections.find((item) => item.id === profile.connectionId);
    if (!connection) { state.pushToast('A selected model has no connection.', 'error'); return false; }
    if (needsAuthKey(connection, state.secrets[connection.id])) {
      state.pushToast('Add an API key for ' + connection.name + ' before comparing with it.', 'error');
      return false;
    }
    profiles.push({ profile, connection, key });
  }
  const newAttachments = attachmentIds.length ? await getAttachments(attachmentIds) : [];
  if (newAttachments.some((item) => item.kind === 'image') && profiles.some((item) => item.profile.vision === false)) {
    state.pushToast('One of the selected models is marked text-only. Remove it from the comparison or remove the image.', 'error');
    return false;
  }
  const parentId = thread ? thread.activeLeafId : null;
  const project = projectForThread(thread, state.projects);
  const path = getPath(state.nodes, parentId);
  const settings = { ...(thread?.generation ?? defaultGeneration()), ...(generation || {}) };
  const workspace = workspaceForThread(thread, state.workspaces, state.activeWorkspaceId);
  let activeSkills: LoadedSkill[] = [];
  if (workspace?.skillSlugs?.length || project?.skillSlugs?.length || thread?.skillSlugs?.length) {
    if (!state.skillsLoaded) { await state.loadSkills(); state = useApp.getState(); }
    const resolved = resolveThreadSkills(thread ?? null, state.skills, workspace, project);
    if (resolved.missing.length) {
      state.pushToast('A skill used here is not available: ' + resolved.missing.join(', ') + '. Refresh Skills or remove it.', 'error');
      return false;
    }
    activeSkills = resolved.skills;
  }
  const attachmentInfo = await attachmentInfoForPath(path, newAttachments);
  const added = addedTokens(text, newAttachments, attachmentInfo);
  for (const item of profiles) {
    const context = thread ? composeThreadContext({ thread, references: state.references, skills: activeSkills, workspace, project }) : null;
    const estimate = estimateContext({ systemPrompt: context?.instructions || '', references: context?.references || [], path, profile: item.profile, settings, attachmentInfo });
    if (estimate.known && estimate.remaining !== undefined && estimate.remaining - added < 0) {
      state.setInspectorOpen(true);
      state.pushToast(item.profile.modelId + ' would exceed its context window for this prompt. Reduce the history, references, or output reserve, or remove that model from the comparison.', 'error');
      return false;
    }
  }
  if (!thread) {
    thread = await state.createThread({ generation: settings });
    state = useApp.getState();
  }
  const activeThread = thread;
  const now = Date.now();
  const groupId = uid('cmp');
  const userNode: MessageNode = {
    id: uid('n'), threadId: activeThread.id, parentId, role: 'user', text,
    attachments: [...attachmentIds], status: 'complete', createdAt: now, updatedAt: now,
  };
  const assistants: MessageNode[] = profiles.map((item, index) => ({
    id: uid('n'), threadId: activeThread.id, parentId: userNode.id, role: 'assistant', text: '', reasoning: '',
    attachments: [], status: 'streaming', createdAt: now + 1 + index, updatedAt: now + 1 + index,
    model: modelSnapshotFor(item.profile, item.connection), settingsSnapshot: { ...activeThread.generation }, compareGroupId: groupId,
  }));
  const firstMessage = !Object.values(state.nodes).some((node) => node.threadId === activeThread.id);
  const patch: Partial<Thread> = {
    activeLeafId: assistants[assistants.length - 1].id, currentModelKey: profiles[0].key, draft: '',
    ...(firstMessage ? { title: titleFromText(text, attachmentIds.length > 0), titleState: 'heuristic' as const } : {}),
  };
  await state.addNodes(activeThread.id, [userNode, ...assistants], patch);
  state.setCompareView({ threadId: activeThread.id, parentId: userNode.id, groupId });
  for (const assistant of assistants) void runAssistant(assistant.id);
  return true;
}

async function runAssistant(nodeId: string): Promise<void> {
  const initial = useApp.getState();
  const node = initial.nodes[nodeId];
  if (!node || node.role !== 'assistant') return;
  const thread = initial.threads.find((item) => item.id === node.threadId);
  if (!thread) return;
  const snapshot = node.model;
  if (!snapshot) { failNode(nodeId, 'No model was selected for this reply.'); return; }
  const profile = initial.models[snapshot.profileKey];
  const connection = initial.connections.find((item) => item.id === snapshot.connectionId);
  if (!profile || !connection) { failNode(nodeId, 'The model or connection for this reply is no longer available.'); return; }
  const secret = initial.secrets[connection.id];
  if (needsAuthKey(connection, secret)) {
    failNode(nodeId, 'Add an API key for ' + connection.name + ' in Settings, Connections, then retry.');
    return;
  }
  let runtimeState = initial;
  const initialWorkspace = workspaceForThread(thread, initial.workspaces, initial.activeWorkspaceId);
  let project = projectForThread(thread, initial.projects);
  if ((thread.skillSlugs?.length || initialWorkspace?.skillSlugs?.length || project?.skillSlugs?.length) && !initial.skillsLoaded) {
    await useApp.getState().loadSkills();
    runtimeState = useApp.getState();
  }
  const workspace = workspaceForThread(thread, runtimeState.workspaces, runtimeState.activeWorkspaceId);
  project = projectForThread(thread, runtimeState.projects);
  const resolvedSkills = resolveThreadSkills(thread, runtimeState.skills, workspace, project);
  if (resolvedSkills.missing.length) {
    failNode(nodeId, 'A skill used here is not available: ' + resolvedSkills.missing.join(', ') + '. Refresh Skills or remove it, then retry.');
    return;
  }
  const controller = new AbortController();
  registerRun(nodeId, node.threadId, controller);
  let text = node.text || '';
  let reasoning = node.reasoning || '';
  let usage = node.usage;
  let finishReason = node.finishReason;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastFlush = 0;

  const flush = (finalStatus?: MessageNode['status'], error?: string): void => {
    const state = useApp.getState();
    if (!state.nodes[nodeId]) return;
    state.patchNode(nodeId, {
      text, reasoning, usage, finishReason, status: finalStatus || 'streaming',
      ...(error !== undefined ? { error } : finalStatus ? { error: undefined } : {}),
    });
    if (finalStatus) void state.saveNodeNow(nodeId);
    else state.scheduleNodeSave(nodeId);
  };
  const scheduleFlush = (): void => {
    if (timer) return;
    const wait = Math.max(0, 55 - (Date.now() - lastFlush));
    timer = setTimeout(() => {
      timer = null;
      lastFlush = Date.now();
      flush();
    }, wait);
  };

  try {
    const path = getPath(initial.nodes, node.parentId);
    const settings = node.settingsSnapshot || thread.generation;
    const context = composeThreadContext({ thread, references: runtimeState.references, skills: resolvedSkills.skills, workspace, project });
    const systemPrompt = context.systemPrompt;
    const attachmentInfo = await attachmentInfoForPath(path, []);
    const baseEstimate = estimateContext({ systemPrompt: context.instructions, references: context.references, path, profile, settings, attachmentInfo });
    let messages: ProviderMessage[];
    try { messages = await buildProviderMessages(path); } catch (error) { flush('error', errorText(error)); return; }
    if (controller.signal.aborted) { flush('stopped'); return; }
    const adapter = getAdapter(connection.protocol);
    const searches: WebSearchSnapshot[] = [...(node.webSearches || [])];
    let searchCount = searches.filter((item) => item.status !== 'searching').length;
    let searchRounds = 0;
    let canSearch = thread.webSearchEnabled !== false && profile.tools !== false;
    const toolDefinitionTokens = estimateTokens(JSON.stringify(WEB_SEARCH_TOOL)) + 16;
    if (canSearch && baseEstimate.known && baseEstimate.remaining !== undefined && baseEstimate.remaining < toolDefinitionTokens) canSearch = false;
    const originalMessageCount = messages.length;
    const extraTokens = (): number => messages.slice(originalMessageCount).reduce((total, message) => {
      let tokens = estimateTokens(message.text) + 8;
      for (const call of message.toolCalls || []) tokens += estimateTokens(call.name) + estimateTokens(call.arguments) + 12;
      return total + tokens;
    }, 0);
    const updateSearches = async (next: WebSearchSnapshot[]): Promise<void> => {
      searches.splice(0, searches.length, ...next);
      useApp.getState().patchNode(nodeId, { webSearches: [...searches] });
      await useApp.getState().saveNodeNow(nodeId);
    };

    for (let round = 0; ; round += 1) {
      let offerTools = canSearch && searchRounds < MAX_WEB_SEARCH_ROUNDS && searchCount < MAX_WEB_SEARCHES;
      let retriedWithoutTools = false;
      const usageBeforeRound = usage;
      const finishBeforeRound = finishReason;
      const textBeforeRound = text;
      const reasoningBeforeRound = reasoning;
      let roundText = '';
      let roundReasoning = '';
      let roundUsage: Usage | undefined;
      let roundFinishReason: string | undefined;
      let result: Awaited<ReturnType<typeof adapter.send>>;
      while (true) {
        try {
          const input: ChatInput = {
            connection, secret: secret || { apiKey: '', headers: {} }, modelId: snapshot.modelId,
            profile, messages, systemPrompt, settings,
            ...(offerTools ? { tools: [WEB_SEARCH_TOOL] } : {}),
          };
          result = await adapter.send(input, controller.signal, {
            onText: (delta) => { roundText += delta; text = textBeforeRound + roundText; scheduleFlush(); },
            onReasoning: (delta) => { roundReasoning += delta; reasoning = reasoningBeforeRound + roundReasoning; scheduleFlush(); },
            onUsage: (next) => { roundUsage = next; usage = addUsage(usageBeforeRound, roundUsage); scheduleFlush(); },
            onFinish: (reason) => { roundFinishReason = reason; },
          });
          break;
        } catch (error) {
          if (offerTools && round === 0 && !retriedWithoutTools && isToolRejection(error)) {
            retriedWithoutTools = true;
            text = textBeforeRound;
            reasoning = reasoningBeforeRound;
            roundText = '';
            roundReasoning = '';
            roundUsage = undefined;
            usage = usageBeforeRound;
            canSearch = false;
            offerTools = false;
            await useApp.getState().updateModelProfile(profile.key, { tools: false });
            useApp.getState().pushToast(profile.modelId + ' rejected tool calling. This reply continues without web search.', 'info');
            continue;
          }
          throw error;
        }
      }
      if (timer) { clearTimeout(timer); timer = null; }
      roundText = result.text || roundText;
      text = textBeforeRound + roundText;
      roundReasoning = result.reasoning || roundReasoning;
      reasoning = reasoningBeforeRound + roundReasoning;
      usage = result.usage ? addUsage(usageBeforeRound, result.usage) : usage;
      if (roundFinishReason === undefined && result.finishReason) roundFinishReason = result.finishReason;
      const toolCalls = result.toolCalls || [];
      flush();
      if (!toolCalls.length) {
        finishReason = roundFinishReason || finishBeforeRound;
        break;
      }
      if (!offerTools) throw new Error('The model requested more web searches than allowed for this reply.');
      searchRounds += 1;
      messages.push({ role: 'assistant', text: roundText, toolCalls, ...(roundReasoning ? { reasoning: roundReasoning } : {}) });
      for (const call of toolCalls) {
        if (controller.signal.aborted) { flush('stopped'); return; }
        if (call.name !== WEB_SEARCH_TOOL_NAME) {
          messages.push({ role: 'tool', text: JSON.stringify({ error: 'Unknown tool. Only search_web is available.' }), toolCallId: call.id, toolName: call.name, isError: true });
          continue;
        }
        const query = parseWebSearchArguments(call.arguments);
        if (!query) {
          messages.push({ role: 'tool', text: JSON.stringify({ status: 'failed', error: 'The search query was missing or invalid.' }), toolCallId: call.id, toolName: call.name, isError: true });
          continue;
        }
        if (searchCount >= MAX_WEB_SEARCHES || !canSearch) {
          messages.push({ role: 'tool', text: JSON.stringify({ status: 'limit', message: 'No more web searches are available for this reply. Answer using the results already gathered.' }), toolCallId: call.id, toolName: call.name, isError: true });
          continue;
        }
        const pending: WebSearchSnapshot = { status: 'searching', query, searchedAt: Date.now(), sources: [] };
        searches.push(pending);
        await updateSearches([...searches]);
        const found = await findWebResults(query, controller.signal);
        if (!found) {
          const stopped: WebSearchSnapshot = { ...pending, status: 'failed', error: 'Search was stopped.' };
          await updateSearches(searches.map((item) => item === pending ? stopped : item));
          flush('stopped');
          return;
        }
        let snapshot = found;
        messages.push({ role: 'tool', text: webSearchToolResult(snapshot), toolCallId: call.id, toolName: call.name, isError: snapshot.status === 'failed' });
        if (snapshot.status === 'used' && baseEstimate.known && baseEstimate.remaining !== undefined && baseEstimate.remaining - toolDefinitionTokens - extraTokens() < 0) {
          snapshot = { ...snapshot, status: 'omitted' };
          messages[messages.length - 1] = { role: 'tool', text: webSearchToolResult(snapshot), toolCallId: call.id, toolName: call.name };
          canSearch = false;
        }
        await updateSearches(searches.map((item) => item === pending ? snapshot : item));
        searchCount += 1;
      }
    }
    if (controller.signal.aborted) { flush('stopped'); return; }
    flush('complete');
    void maybeGenerateThreadTitle(node.threadId, nodeId);
  } catch (error) {
    if (timer) { clearTimeout(timer); timer = null; }
    const aborted = isAbortError(error) || (error instanceof ProviderError && error.code === 'aborted');
    if (aborted) flush('stopped');
    else flush('error', errorText(error));
  } finally {
    if (timer) clearTimeout(timer);
    unregisterRun(nodeId);
  }
}

export async function retryNode(nodeId: string): Promise<boolean> {
  const state = useApp.getState();
  const node = state.nodes[nodeId];
  if (!node || node.role !== 'assistant') return false;
  const thread = state.threads.find((item) => item.id === node.threadId);
  if (!thread) return false;
  if (pathHasStreaming(state, node.threadId)) { state.pushToast('This thread is still replying. Stop it first.', 'error'); return false; }
  let model = node.model;
  if (!model) {
    const key = thread.currentModelKey || state.ui.lastModelKey;
    if (!key) { state.pushToast('Choose a model before retrying.', 'error'); return false; }
    const profile = await ensureProfile(key);
    const connection = profile ? state.connections.find((item) => item.id === profile.connectionId) : undefined;
    if (!profile || !connection) { state.pushToast('The model for this reply is no longer available.', 'error'); return false; }
    model = modelSnapshotFor(profile, connection);
  }
  state.patchNode(nodeId, {
    text: '', reasoning: '', usage: undefined, finishReason: undefined, error: undefined, webSearch: undefined, webSearches: undefined,
    status: 'streaming', model, settingsSnapshot: { ...thread.generation },
  });
  await state.saveNodeNow(nodeId);
  void runAssistant(nodeId);
  return true;
}

export async function regenerateNode(nodeId: string): Promise<boolean> {
  const state = useApp.getState();
  const node = state.nodes[nodeId];
  if (!node || node.role !== 'assistant') return false;
  const thread = state.threads.find((item) => item.id === node.threadId);
  if (!thread) return false;
  if (pathHasStreaming(state, node.threadId)) { state.pushToast('This thread is still replying. Stop it first.', 'error'); return false; }
  const key = thread.currentModelKey || node.model?.profileKey || state.ui.lastModelKey;
  if (!key) { state.pushToast('Choose a model before regenerating.', 'error'); return false; }
  const profile = await ensureProfile(key);
  if (!profile) { state.pushToast('The model for this reply is no longer available.', 'error'); return false; }
  const connection = state.connections.find((item) => item.id === profile.connectionId);
  if (!connection) { state.pushToast('The connection for this reply is missing.', 'error'); return false; }
  const now = Date.now();
  const fresh: MessageNode = {
    id: uid('n'), threadId: node.threadId, parentId: node.parentId, role: 'assistant', text: '', reasoning: '',
    attachments: [], status: 'streaming', createdAt: now, updatedAt: now,
    model: modelSnapshotFor(profile, connection), settingsSnapshot: { ...thread.generation },
  };
  await state.addNodes(thread.id, [fresh], { activeLeafId: fresh.id });
  state.setCompareView(null);
  void runAssistant(fresh.id);
  return true;
}

export function stopNode(nodeId: string): void {
  abortRun(nodeId);
}

export function stopThread(threadId: string): void {
  abortThreadRuns(threadId);
}

function redactBody(value: unknown): unknown {
  if (typeof value === 'string') {
    if (/^data:image\//i.test(value)) return '[image data omitted]';
    if (value.length > 50000) return value.slice(0, 2000) + '… [' + value.length.toLocaleString() + ' characters]';
    return value;
  }
  if (Array.isArray(value)) return value.map(redactBody);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'data' && typeof inner === 'string' && inner.length > 500) out[key] = '[' + inner.length.toLocaleString() + ' base64 characters omitted]';
      else out[key] = redactBody(inner);
    }
    return out;
  }
  return value;
}

export interface RequestPreview {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  model: string;
}

function redactPreviewUrl(url: string, extraQuery: Record<string, string>): string {
  try {
    const target = new URL(url);
    const extraKeys = new Set(Object.keys(extraQuery));
    for (const key of Array.from(new Set([...target.searchParams.keys(), ...extraKeys]))) {
      if (extraKeys.has(key) || isSensitiveQueryKey(key)) target.searchParams.set(key, '••••');
    }
    return target.toString();
  } catch { return url; }
}

export async function previewRequest(threadId: string, modelKey?: string | null): Promise<RequestPreview | null> {
  let state = useApp.getState();
  const thread = state.threads.find((item) => item.id === threadId);
  if (!thread) return null;
  let workspace = workspaceForThread(thread, state.workspaces, state.activeWorkspaceId);
  let project = projectForThread(thread, state.projects);
  if ((thread.skillSlugs?.length || workspace?.skillSlugs?.length || project?.skillSlugs?.length) && !state.skillsLoaded) {
    await state.loadSkills();
    state = useApp.getState();
    workspace = workspaceForThread(thread, state.workspaces, state.activeWorkspaceId);
    project = projectForThread(thread, state.projects);
  }
  const resolvedSkills = resolveThreadSkills(thread, state.skills, workspace, project);
  if (resolvedSkills.missing.length) throw new Error('A skill used here is not available: ' + resolvedSkills.missing.join(', ') + '.');
  const key = modelKey || thread.currentModelKey || state.ui.lastModelKey;
  if (!key) return null;
  const profile = state.models[key];
  if (!profile) return null;
  const connection = state.connections.find((item) => item.id === profile.connectionId);
  if (!connection) return null;
  const path = getPath(state.nodes, thread.activeLeafId);
  const messages = await buildProviderMessages(path);
  const context = composeThreadContext({ thread, references: state.references, skills: resolvedSkills.skills, workspace, project });
  const secret = state.secrets[connection.id] || { apiKey: '', headers: {} };
  const input: ChatInput = {
    connection, secret, modelId: profile.modelId,
    profile, messages, systemPrompt: context.systemPrompt, settings: thread.generation,
    ...(thread.webSearchEnabled !== false && profile.tools !== false ? { tools: [WEB_SEARCH_TOOL] } : {}),
  };
  const request = getAdapter(connection.protocol).buildRequest(input);
  return {
    url: redactPreviewUrl(request.url, connection.extraQuery || {}), method: request.method,
    headers: redactHeaders(request.headers, [connection.authHeaderName, ...Object.keys(secret.headers || {})]),
    body: redactBody(request.body), model: profile.modelId,
  };
}

export async function editMessage(threadId: string, nodeId: string, text: string, attachmentIds: string[]): Promise<boolean> {
  return sendMessage(threadId, text, attachmentIds, { editNodeId: nodeId });
}
