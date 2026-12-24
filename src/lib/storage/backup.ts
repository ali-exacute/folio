import { z } from 'zod';
import type { Artifact, ArtifactVersion, Attachment, Connection, Folder, MessageNode, ModelProfile, Project, Prompt, Reference, SecretRecord, Thread, Workspace } from '../../types';
import { BACKUP_VERSION } from '../constants';
import { clearPersistenceTimers, useApp } from '../../store/app';
import { abortAllRuns } from '../chat/runRegistry';
import { getArtifactVersions, getAttachments, replaceAllData } from './db';
import { clearAttachmentCache } from './attachmentCache';
import { clearSessionSecrets, setSessionSecret } from './secrets';
import { dataUrlToBlob } from '../clipboard/paste';
import { readFileAsDataUrl } from '../images/process';
import { isSensitiveQueryKey, stripSensitiveQueryParams } from '../providers/url';
import { normalizeProjectStructure } from '../projects/structure';

export interface BackupAttachment {
  id: string; kind: 'image' | 'text'; name: string; mime: string; size: number;
  width?: number; height?: number; createdAt: number; dataUrl: string;
}

export interface BackupPayload {
  app: 'folio';
  version: number;
  exportedAt: string;
  threads: Thread[];
  nodes: MessageNode[];
  references: Reference[];
  prompts: Prompt[];
  workspaces?: Workspace[];
  folders?: Folder[];
  projects?: Project[];
  connections: Connection[];
  models: ModelProfile[];
  secrets?: Record<string, SecretRecord>;
  attachments?: BackupAttachment[];
  artifacts?: Artifact[];
  artifactVersions?: ArtifactVersion[];
}

const secretSchema = z.object({ apiKey: z.string(), headers: z.record(z.string(), z.string()) }).passthrough();
const threadSchema = z.object({
  id: z.string(), title: z.string(), createdAt: z.number(), updatedAt: z.number(), pinned: z.boolean(), archived: z.boolean(),
  activeLeafId: z.string().nullable(), systemPrompt: z.string(), currentModelKey: z.string().nullable(), draft: z.string(),
  generation: z.object({ temperature: z.number(), topP: z.number(), maxTokens: z.number().optional(), reasoningEffort: z.enum(['auto', 'low', 'medium', 'high']), stream: z.boolean() }).passthrough(),
  projectId: z.string().nullable().optional(), temporary: z.boolean().optional(),
  webSearchEnabled: z.boolean().optional(),
}).passthrough();
const webSearchSchema = z.object({
  status: z.enum(['searching', 'used', 'empty', 'failed', 'omitted']), query: z.string().max(500), searchedAt: z.number(),
  sources: z.array(z.object({ title: z.string().max(180), url: z.string().max(2048), snippet: z.string().max(1200), source: z.string().max(80).optional() }).passthrough()).max(5),
  error: z.string().max(500).optional(),
}).passthrough();
const nodeSchema = z.object({
  id: z.string(), threadId: z.string(), parentId: z.string().nullable(), role: z.enum(['user', 'assistant']), text: z.string(),
  reasoning: z.string().optional(), attachments: z.array(z.string()), status: z.enum(['complete', 'streaming', 'error', 'stopped']),
  error: z.string().optional(), createdAt: z.number(), updatedAt: z.number(),
  webSearch: webSearchSchema.optional(),
  webSearches: z.array(webSearchSchema).max(20).optional(),
}).passthrough();
const referenceSchema = z.object({ id: z.string(), threadId: z.string().optional(), projectId: z.string().optional(), title: z.string(), text: z.string(), enabled: z.boolean(), createdAt: z.number(), updatedAt: z.number() }).passthrough();
const promptSchema = z.object({ id: z.string(), title: z.string(), body: z.string(), createdAt: z.number(), updatedAt: z.number() }).passthrough();
const workspaceSchema = z.object({
  id: z.string(), name: z.string(), instructions: z.string(), defaultModelKey: z.string().nullable(),
  skillSlugs: z.array(z.string()), createdAt: z.number(), updatedAt: z.number(),
}).passthrough();
const folderSchema = z.object({ id: z.string(), workspaceId: z.string(), name: z.string(), createdAt: z.number(), updatedAt: z.number() }).passthrough();
const projectSchema = z.object({
  id: z.string(), name: z.string(), accent: z.string().optional(), instructions: z.string(), defaultModelKey: z.string().nullable(), createdAt: z.number(), updatedAt: z.number(),
  skillSlugs: z.array(z.string()).optional(),
}).passthrough();
const artifactSchema = z.object({
  id: z.string(), threadId: z.string(), sourceNodeId: z.string().optional(), kind: z.enum(['html', 'svg', 'markdown', 'code']),
  language: z.string(), title: z.string(), createdAt: z.number(), updatedAt: z.number(),
}).passthrough();
const artifactVersionSchema = z.object({
  id: z.string(), artifactId: z.string(), version: z.number(), content: z.string(), origin: z.enum(['created', 'edited', 'restored', 'model']), createdAt: z.number(),
}).passthrough();
const connectionSchema = z.object({
  id: z.string(), name: z.string(), protocol: z.enum(['openai', 'anthropic', 'gemini']), baseUrl: z.string(),
  auth: z.enum(['bearer', 'x-api-key', 'x-goog-api-key', 'api-key', 'custom', 'none']), authHeaderName: z.string(),
  extraQuery: z.record(z.string(), z.string()), modelsPath: z.string(), rememberKey: z.boolean(), createdAt: z.number(), updatedAt: z.number(),
}).passthrough();
const modelSchema = z.object({
  key: z.string(), connectionId: z.string(), modelId: z.string(), contextWindow: z.number().optional(), maxOutput: z.number().optional(),
  vision: z.boolean().optional(), reasoning: z.boolean().optional(), tools: z.boolean().optional(), inputPrice: z.number().optional(), outputPrice: z.number().optional(), updatedAt: z.number(),
}).passthrough();
const attachmentSchema = z.object({
  id: z.string(), kind: z.enum(['image', 'text']), name: z.string(), mime: z.string(), size: z.number(),
  width: z.number().optional(), height: z.number().optional(), createdAt: z.number(), dataUrl: z.string(),
}).passthrough();

export const backupSchema = z.object({
  app: z.literal('folio'), version: z.union([z.literal(1), z.literal(2)]), exportedAt: z.string(),
  threads: z.array(threadSchema), nodes: z.array(nodeSchema), references: z.array(referenceSchema), prompts: z.array(promptSchema),
  workspaces: z.array(workspaceSchema).optional(), folders: z.array(folderSchema).optional(),
  projects: z.array(projectSchema).optional(),
  connections: z.array(connectionSchema), models: z.array(modelSchema),
  secrets: z.record(z.string(), secretSchema).optional(), attachments: z.array(attachmentSchema).optional(),
  artifacts: z.array(artifactSchema).optional(), artifactVersions: z.array(artifactVersionSchema).optional(),
}).passthrough();

function normalizeBackupPayload(input: BackupPayload): BackupPayload {
  const structure = normalizeProjectStructure({
    workspaces: input.workspaces || [], projects: input.projects || [], folders: input.folders || [],
    threads: input.threads.map((thread) => ({ ...thread, temporary: undefined })),
  });
  const projects = structure.projects;
  const projectIds = new Set(projects.map((project) => project.id));
  const threads = structure.threads;
  const threadIds = new Set(threads.map((thread) => thread.id));
  const nodeById = new Map(input.nodes.map((node) => [node.id, node]));
  const nodes = input.nodes
    .filter((node) => threadIds.has(node.threadId) && (!node.parentId || nodeById.get(node.parentId)?.threadId === node.threadId))
    .map((node) => node.webSearches?.some((item) => item.status === 'searching')
      ? { ...node, webSearches: node.webSearches.map((item) => item.status === 'searching' ? { ...item, status: 'failed' as const, error: 'The search was interrupted before this backup was saved.' } : item) }
      : node);
  const references: Reference[] = [];
  for (const reference of input.references) {
    if (reference.threadId && threadIds.has(reference.threadId)) references.push({ ...reference, projectId: undefined });
    else if (reference.projectId && projectIds.has(reference.projectId)) references.push({ ...reference, threadId: undefined });
  }
  const artifacts = (input.artifacts || []).filter((artifact) => threadIds.has(artifact.threadId));
  const artifactIds = new Set(artifacts.map((artifact) => artifact.id));
  const artifactVersions = (input.artifactVersions || []).filter((version) => artifactIds.has(version.artifactId));
  return {
    ...input, projects, threads, nodes, references, artifacts, artifactVersions,
    workspaces: structure.workspaces, folders: structure.folders,
  };
}

export async function buildBackup(options: { includeSecrets: boolean; includeImages: boolean }): Promise<BackupPayload> {
  const state = useApp.getState();
  const persistedThreads = state.threads.filter((thread) => !thread.temporary);
  const persistedThreadIds = new Set(persistedThreads.map((thread) => thread.id));
  const allNodes = Object.values(state.nodes).filter((node) => persistedThreadIds.has(node.threadId));
  const ids = Array.from(new Set(allNodes.flatMap((node) => node.attachments)));
  const allAttachments = ids.length ? await getAttachments(ids) : [];
  const includedAttachments = allAttachments.filter((attachment) => attachment.kind === 'text' || options.includeImages);
  const includedIds = new Set(includedAttachments.map((attachment) => attachment.id));
  const nodes = allNodes.map((node) => {
    const attachments = node.attachments.filter((id) => includedIds.has(id));
    return attachments.length === node.attachments.length ? node : { ...node, attachments };
  });
  const connections = state.connections.map((connection) => {
    if (options.includeSecrets) return connection;
    const extraQuery = Object.fromEntries(Object.entries(connection.extraQuery || {}).filter(([key]) => !isSensitiveQueryKey(key)));
    return { ...connection, baseUrl: stripSensitiveQueryParams(connection.baseUrl), extraQuery };
  });
  const payload: BackupPayload = {
    app: 'folio', version: BACKUP_VERSION, exportedAt: new Date().toISOString(),
    threads: persistedThreads, nodes, references: state.references.filter((reference) =>
      (reference.threadId && persistedThreadIds.has(reference.threadId)) || (reference.projectId && state.projects.some((project) => project.id === reference.projectId))),
    prompts: state.prompts,
    workspaces: state.workspaces, folders: state.folders,
    projects: state.projects,
    connections, models: Object.values(state.models),
  };
  const artifacts = state.artifacts.filter((artifact) => persistedThreadIds.has(artifact.threadId));
  if (artifacts.length) {
    payload.artifacts = artifacts;
    payload.artifactVersions = (await Promise.all(artifacts.map(async (artifact) =>
      state.artifactVersions[artifact.id] || await getArtifactVersions(artifact.id)))).flat();
  }
  if (options.includeSecrets) payload.secrets = { ...state.secrets };
  if (includedAttachments.length) {
    payload.attachments = await Promise.all(includedAttachments.map(async (attachment) => ({
      id: attachment.id, kind: attachment.kind, name: attachment.name, mime: attachment.mime, size: attachment.size,
      width: attachment.width, height: attachment.height, createdAt: attachment.createdAt, dataUrl: await readFileAsDataUrl(attachment.blob),
    })));
  }
  return payload;
}

export function parseBackup(text: string): { ok: true; payload: BackupPayload; counts: { threads: number; messages: number; prompts: number; connections: number; images: number } } | { ok: false; error: string } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: 'That is not valid JSON. Paste the whole backup text.' }; }
  const result = backupSchema.safeParse(raw);
  if (!result.success) return { ok: false, error: 'This does not look like a Folio backup. ' + (result.error.issues[0]?.message || '') };
  const payload = normalizeBackupPayload(result.data as BackupPayload);
  return {
    ok: true, payload,
    counts: {
      threads: payload.threads.length, messages: payload.nodes.length, prompts: payload.prompts.length,
      connections: payload.connections.length, images: payload.attachments?.filter((item) => item.kind === 'image').length || 0,
    },
  };
}

export async function applyBackup(payload: BackupPayload): Promise<void> {
  const normalized = normalizeBackupPayload(payload);
  const validThreadIds = new Set(normalized.threads.map((thread) => thread.id));
  const attachments: Attachment[] = (payload.attachments || []).map((item) => ({
    id: item.id, kind: item.kind, name: item.name, mime: item.mime, size: item.size, width: item.width, height: item.height,
    createdAt: item.createdAt, blob: dataUrlToBlob(item.dataUrl),
  }));
  const availableIds = new Set(attachments.map((attachment) => attachment.id));
  const nodes = normalized.nodes.filter((node) => validThreadIds.has(node.threadId)).map((node) => {
    const ids = node.attachments.filter((id) => availableIds.has(id));
    return ids.length === node.attachments.length ? node : { ...node, attachments: ids };
  });
  const persistentSecrets: Array<{ id: string; apiKey: string; headers: Record<string, string> }> = [];
  const sessionSecrets: Array<[string, SecretRecord]> = [];
  for (const connection of normalized.connections) {
    const secret = normalized.secrets?.[connection.id];
    if (!secret) continue;
    if (connection.rememberKey) persistentSecrets.push({ id: connection.id, apiKey: secret.apiKey || '', headers: secret.headers || {} });
    else sessionSecrets.push([connection.id, { apiKey: secret.apiKey || '', headers: secret.headers || {} }]);
  }
  abortAllRuns();
  clearPersistenceTimers();
  clearAttachmentCache();
  useApp.setState({
    threads: [], nodes: {}, references: [], prompts: [], workspaces: [], folders: [], projects: [], artifacts: [], artifactVersions: {}, artifactVersionsLoading: {},
    connections: [], models: {}, modelCache: {},
    modelLoading: {}, modelErrors: {}, secrets: {}, activeThreadId: null, compareView: null,
    activeWorkspaceId: null, activeProjectId: null, artifactPanelOpen: false, activeArtifactId: null,
    pendingArtifactRevision: null, shareDialogThreadId: null, shareFragment: null,
    workspaceEditor: { open: false, workspaceId: null },
    compareMode: { enabled: false, modelKeys: [] }, modelPickerOpen: false,
  });
  try {
    await replaceAllData({
      threads: normalized.threads, nodes, references: normalized.references, prompts: normalized.prompts,
      workspaces: normalized.workspaces || [], folders: normalized.folders || [],
      projects: normalized.projects || [], artifacts: normalized.artifacts || [], artifactVersions: normalized.artifactVersions || [],
      connections: normalized.connections, models: normalized.models, modelCache: [], attachments, secrets: persistentSecrets,
    });
  } catch (error) {
    await useApp.getState().reloadFromStorage();
    throw error;
  }
  clearSessionSecrets();
  for (const [connectionId, secret] of sessionSecrets) setSessionSecret(connectionId, secret);
  await useApp.getState().reloadFromStorage();
}
