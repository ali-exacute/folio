import { create } from 'zustand';
import type {
  AppView, Artifact, ArtifactKind, ArtifactOrigin, ArtifactVersion, CompareView, Connection, GenerationSettings, MessageNode, ModelInfo, ModelProfile,
  Folder, GitHubConfig, LoadedSkill, Project, Prompt, Reference, SecretRecord, SharePayload, SkillDraft, Thread, UiSettings, Workspace,
} from '../types';
import { ACTIVE_WORKSPACE_KEY, DEFAULT_PROJECT_ID, DEFAULT_PROJECT_NAME, DEFAULT_WORKSPACE_ID, DEFAULT_WORKSPACE_NAME, UI_KEY, defaultGeneration, defaultUiSettings } from '../lib/constants';
import { modelProfileKey, uid } from '../lib/id';
import { titleFromText } from '../lib/text';
import {
  clearAllData, db, deleteArtifactCascade, deleteConnectionRow, deleteProjectCascade, deletePrompt as dbDeletePrompt, deleteReference as dbDeleteReference,
  deleteThreadCascade, getArtifactVersions, loadDatabaseSnapshot, saveArtifact, saveArtifactVersion as dbSaveArtifactVersion, saveConnection as dbSaveConnection, saveModelCache,
  saveModelProfile, saveNode, saveNodes, savePrompt as dbSavePrompt, saveReference, saveThread,
  saveWorkspace as dbSaveWorkspace, saveFolder as dbSaveFolder, saveProject as dbSaveProject,
} from '../lib/storage/db';
import { clearSessionSecrets, loadAllSecrets, removeSecret, saveSecret, secretIsEmpty } from '../lib/storage/secrets';
import { getAdapter } from '../lib/providers';
import { clearAttachmentCache } from '../lib/storage/attachmentCache';
import { abortAllRuns, abortThreadRuns } from '../lib/chat/runRegistry';
import { getChildren, getPath, latestDescendant } from '../lib/chat/tree';
import { deleteSkill as deleteGitHubSkill, githubErrorMessage, listSkills as listGitHubSkills, normalizeSkillsPath, saveSkill as saveGitHubSkill } from '../lib/skills/github';
import { clearGitHubConfig, clearGitHubToken as clearStoredGitHubToken, defaultGitHubConfig, loadGitHubConfig, loadGitHubToken, saveGitHubConfig, saveGitHubToken } from '../lib/storage/github';
import { makeDefaultProject, normalizeProjectStructure } from '../lib/projects/structure';

export type ToastTone = 'info' | 'success' | 'error';
export interface ToastMessage { id: string; message: string; tone: ToastTone }
export type SettingsSection = 'connections' | 'appearance' | 'data' | 'prompts' | 'skills' | 'shortcuts' | 'about';
interface CompareMode { enabled: boolean; modelKeys: string[] }
interface ConnectionEditor { open: boolean; connectionId: string | null }
interface WorkspaceEditor { open: boolean; workspaceId: string | null }

export function loadUiSettings(): UiSettings {
  const fallback = defaultUiSettings();
  try {
    const raw = localStorage.getItem(UI_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<UiSettings>;
    return {
      theme: parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system' ? parsed.theme : fallback.theme,
      textSize: parsed.textSize === 'large' ? 'large' : 'comfortable',
      sendOnEnter: typeof parsed.sendOnEnter === 'boolean' ? parsed.sendOnEnter : true,
      lastModelKey: typeof parsed.lastModelKey === 'string' ? parsed.lastModelKey : null,
      reduceTransparency: typeof parsed.reduceTransparency === 'boolean' ? parsed.reduceTransparency : false,
    };
  } catch { return fallback; }
}

export function saveUiSettings(ui: UiSettings): void {
  try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* appearance is optional to persist */ }
}

export function applyUiToDocument(ui: UiSettings): void {
  if (typeof document === 'undefined') return;
  const prefersDark = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)').matches : false;
  const resolved = ui.theme === 'system' ? (prefersDark ? 'dark' : 'light') : ui.theme;
  document.documentElement.setAttribute('data-theme', resolved);
  document.documentElement.setAttribute('data-text-size', ui.textSize);
  document.documentElement.setAttribute('data-transparency', ui.reduceTransparency ? 'reduce' : 'auto');
}

function storedActiveWorkspaceId(): string | null {
  try { return localStorage.getItem(ACTIVE_WORKSPACE_KEY); } catch { return null; }
}

function rememberActiveWorkspace(workspaceId: string | null): void {
  try {
    if (workspaceId) localStorage.setItem(ACTIVE_WORKSPACE_KEY, workspaceId);
    else localStorage.removeItem(ACTIVE_WORKSPACE_KEY);
  } catch { /* selection is optional to persist */ }
}

function nextThreadForWorkspace(threads: Thread[], workspaceId: string): Thread | null {
  return threads
    .filter((thread) => !thread.temporary && !thread.archived && (thread.workspaceId || DEFAULT_WORKSPACE_ID) === workspaceId)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0] || null;
}

type HashInfo = { kind: 'settings' } | { kind: 'thread'; id: string } | { kind: 'project'; id: string } | { kind: 'share'; fragment: string } | { kind: 'empty' } | { kind: 'none' };

function parseHash(): HashInfo {
  if (typeof window === 'undefined') return { kind: 'none' };
  const hash = window.location.hash || '';
  if (hash === '#/settings') return { kind: 'settings' };
  if (hash === '#/' || hash === '#/new') return { kind: 'empty' };
  if (hash.startsWith('#/s/')) return { kind: 'share', fragment: hash };
  const projectMatch = /^#\/p\/(.+)$/.exec(hash);
  if (projectMatch) {
    try { return { kind: 'project', id: decodeURIComponent(projectMatch[1]) }; }
    catch { return { kind: 'none' }; }
  }
  const match = /^#\/t\/(.+)$/.exec(hash);
  if (match) {
    try { return { kind: 'thread', id: decodeURIComponent(match[1]) }; }
    catch { return { kind: 'none' }; }
  }
  return { kind: 'none' };
}

function writeHash(hash: string): void {
  if (typeof window === 'undefined') return;
  if (window.location.hash !== hash) window.location.hash = hash;
}

function replaceHash(hash: string): void {
  if (typeof window === 'undefined') return;
  if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
}

let bootPromise: Promise<void> | null = null;
let skillsLoadPromise: Promise<boolean> | null = null;
const threadSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const nodeSaveTimers = new Map<string, ReturnType<typeof setTimeout>>();
const modelLoadSeq = new Map<string, number>();
const artifactVersionLoads = new Map<string, Promise<void>>();

export function clearPersistenceTimers(): void {
  for (const timer of threadSaveTimers.values()) clearTimeout(timer);
  for (const timer of nodeSaveTimers.values()) clearTimeout(timer);
  threadSaveTimers.clear();
  nodeSaveTimers.clear();
}

function markStorageFailed(): void {
  const current = useApp.getState();
  if (current.storageMode === 'memory') return;
  useApp.setState({
    storageMode: 'memory',
    storageWarning: 'Saving is no longer available in this tab. New changes live in memory only; copy anything important before closing.',
  });
}

async function persistNow(task: () => Promise<void>): Promise<boolean> {
  if (useApp.getState().storageMode !== 'idb') return false;
  try { await task(); return true; } catch { markStorageFailed(); return false; }
}

async function persistProjectStructure(data: NormalizedSnapshot): Promise<void> {
  await db.transaction('rw', db.projects, db.folders, db.threads, db.workspaces, async () => {
    await db.projects.bulkPut(data.projects);
    await db.folders.bulkPut(data.folders);
    await db.threads.bulkPut(data.threads);
    await db.workspaces.clear();
    await db.workspaces.bulkPut(data.workspaces);
  });
}

function scheduleThreadSave(threadId: string, delay = 450): void {
  const current = useApp.getState().threads.find((item) => item.id === threadId);
  if (!current || current.temporary) return;
  const existing = threadSaveTimers.get(threadId);
  if (existing) clearTimeout(existing);
  threadSaveTimers.set(threadId, setTimeout(() => {
    threadSaveTimers.delete(threadId);
    const thread = useApp.getState().threads.find((item) => item.id === threadId);
    if (thread && !thread.temporary) void persistNow(() => saveThread(thread));
  }, delay));
}

function scheduleNodeSave(nodeId: string, delay = 350): void {
  const current = useApp.getState().nodes[nodeId];
  const owner = current ? useApp.getState().threads.find((thread) => thread.id === current.threadId) : null;
  if (!current || owner?.temporary) return;
  const existing = nodeSaveTimers.get(nodeId);
  if (existing) clearTimeout(existing);
  nodeSaveTimers.set(nodeId, setTimeout(() => {
    nodeSaveTimers.delete(nodeId);
    const node = useApp.getState().nodes[nodeId];
    if (node && !useApp.getState().threads.find((thread) => thread.id === node.threadId)?.temporary) void persistNow(() => saveNode(node));
  }, delay));
}

function purgeTemporaryThreads(ids?: Set<string>): void {
  const state = useApp.getState();
  const targetIds = new Set(state.threads.filter((thread) => thread.temporary && (!ids || ids.has(thread.id))).map((thread) => thread.id));
  if (!targetIds.size) return;
  const removedArtifacts = state.artifacts.filter((artifact) => targetIds.has(artifact.threadId));
  const removedArtifactIds = new Set(removedArtifacts.map((artifact) => artifact.id));
  const artifactVersions = { ...state.artifactVersions };
  for (const id of removedArtifactIds) delete artifactVersions[id];
  useApp.setState({
    threads: state.threads.filter((thread) => !targetIds.has(thread.id)),
    nodes: Object.fromEntries(Object.entries(state.nodes).filter(([, node]) => !targetIds.has(node.threadId))),
    references: state.references.filter((reference) => !reference.threadId || !targetIds.has(reference.threadId)),
    artifacts: state.artifacts.filter((artifact) => !targetIds.has(artifact.threadId)),
    artifactVersions,
    activeThreadId: state.activeThreadId && targetIds.has(state.activeThreadId) ? null : state.activeThreadId,
    activeArtifactId: removedArtifactIds.has(state.activeArtifactId || '') ? null : state.activeArtifactId,
    artifactPanelOpen: removedArtifactIds.has(state.activeArtifactId || '') ? false : state.artifactPanelOpen,
    pendingArtifactRevision: state.pendingArtifactRevision && targetIds.has(state.pendingArtifactRevision.threadId) ? null : state.pendingArtifactRevision,
    compareView: state.compareView && targetIds.has(state.compareView.threadId) ? null : state.compareView,
  });
}

function confirmDiscardTemporary(targetThreadId?: string | null): boolean {
  const state = useApp.getState();
  const active = state.activeThreadId ? state.threads.find((thread) => thread.id === state.activeThreadId) : null;
  if (!active?.temporary || active.id === targetThreadId) return true;
  const confirmed = typeof window === 'undefined' || typeof window.confirm !== 'function' ? true : window.confirm('This temporary chat is not saved. Discard it?');
  if (confirmed) purgeTemporaryThreads();
  return confirmed;
}

function isTemporaryThread(threadId: string | null | undefined): boolean {
  if (!threadId) return false;
  return Boolean(useApp.getState().threads.find((thread) => thread.id === threadId)?.temporary);
}

interface NormalizedSnapshot {
  threads: Thread[];
  nodes: Record<string, MessageNode>;
  references: Reference[];
  prompts: Prompt[];
  workspaces: Workspace[];
  folders: Folder[];
  projects: Project[];
  artifacts: Artifact[];
  connections: Connection[];
  models: Record<string, ModelProfile>;
  modelCache: Record<string, ModelInfo[]>;
}

function normalizeSnapshot(snapshot: Awaited<ReturnType<typeof loadDatabaseSnapshot>>): { data: NormalizedSnapshot; repaired: MessageNode[]; structureChanged: boolean } {
  const nodes: Record<string, MessageNode> = {};
  const repaired: MessageNode[] = [];
  for (const node of snapshot.nodes) {
    if (node.status === 'streaming') {
      const fixed: MessageNode = {
        ...node, status: 'error', error: 'This reply was interrupted when the page reloaded. Retry to continue.', updatedAt: Date.now(),
        ...(node.webSearches?.some((item) => item.status === 'searching') ? {
          webSearches: node.webSearches.map((item) => item.status === 'searching' ? { ...item, status: 'failed' as const, error: 'The search was interrupted when the page reloaded.' } : item),
        } : {}),
      };
      nodes[fixed.id] = fixed;
      repaired.push(fixed);
    } else {
      nodes[node.id] = node;
    }
  }
  const now = Date.now();
  const workspaces: Workspace[] = snapshot.workspaces?.length
    ? snapshot.workspaces.map((workspace) => ({ ...workspace, skillSlugs: Array.isArray(workspace.skillSlugs) ? workspace.skillSlugs : [] }))
    : [{ id: DEFAULT_WORKSPACE_ID, name: DEFAULT_WORKSPACE_NAME, instructions: '', defaultModelKey: null, skillSlugs: [], createdAt: now, updatedAt: now }];
  const rawProjects: Project[] = (snapshot.projects || []).map((project) => ({
    ...project, instructions: project.instructions || '', defaultModelKey: project.defaultModelKey ?? null, skillSlugs: project.skillSlugs || [],
  }));
  const rawThreads = snapshot.threads.filter((thread) => !thread.temporary).map((thread) => (
    thread.titleState === 'generating' ? { ...thread, titleState: 'failed' as const } : thread
  ));
  const structure = normalizeProjectStructure({ workspaces, projects: rawProjects, folders: snapshot.folders || [], threads: rawThreads, now });
  const { projects, folders } = structure;
  const projectIds = new Set(projects.map((project) => project.id));
  const threads = structure.threads.map((thread) => {
    let normalized: Thread = { ...thread, temporary: undefined };
    const threadNodes = Object.values(nodes).filter((node) => node.threadId === thread.id);
    if (threadNodes.length === 0) return { ...normalized, activeLeafId: null };
    const leafExists = thread.activeLeafId && nodes[thread.activeLeafId] && nodes[thread.activeLeafId].threadId === thread.id;
    if (leafExists) return normalized;
    const latest = [...threadNodes].sort((a, b) => b.createdAt - a.createdAt)[0];
    return { ...normalized, activeLeafId: latest ? latest.id : null };
  });
  const threadIds = new Set(threads.map((thread) => thread.id));
  const references: Reference[] = [];
  for (const reference of snapshot.references) {
    if (reference.threadId && threadIds.has(reference.threadId)) {
      references.push({ ...reference, projectId: undefined });
    } else if (reference.projectId && projectIds.has(reference.projectId)) {
      references.push({ ...reference, threadId: undefined });
    }
  }
  const artifacts: Artifact[] = (snapshot.artifacts || []).filter((artifact) => threadIds.has(artifact.threadId));
  const models: Record<string, ModelProfile> = {};
  for (const model of snapshot.models) models[model.key] = model;
  const modelCache: Record<string, ModelInfo[]> = {};
  for (const cache of snapshot.modelCache) modelCache[cache.connectionId] = cache.models;
  return {
    data: { threads, nodes, references, prompts: snapshot.prompts, workspaces: structure.workspaces, folders, projects, artifacts, connections: snapshot.connections, models, modelCache },
    repaired,
    structureChanged: structure.changed,
  };
}

function makeThread(overrides: Partial<Thread> = {}, lastModelKey: string | null = null): Thread {
  const now = Date.now();
  return {
    id: uid('t'), title: 'New thread', createdAt: now, updatedAt: now, pinned: false, archived: false,
    activeLeafId: null, systemPrompt: '', currentModelKey: lastModelKey, draft: '',
    generation: defaultGeneration(), ...overrides,
  };
}

function artifactKindFor(language: string): ArtifactKind {
  const value = language.toLowerCase();
  if (value === 'html' || value === 'htm') return 'html';
  if (value === 'svg') return 'svg';
  if (value === 'md' || value === 'markdown') return 'markdown';
  return 'code';
}

function defaultArtifactTitle(kind: ArtifactKind, language: string): string {
  if (kind === 'html') return 'HTML artifact';
  if (kind === 'svg') return 'SVG artifact';
  if (kind === 'markdown') return 'Markdown document';
  return (language || 'Code') + ' artifact';
}

function longestBacktickRun(text: string): number {
  let max = 0;
  for (const match of text.matchAll(/`+/g)) max = Math.max(max, match[0].length);
  return max;
}

export interface AppState {
  ready: boolean;
  storageMode: 'idb' | 'memory';
  storageWarning: string | null;
  threads: Thread[];
  nodes: Record<string, MessageNode>;
  references: Reference[];
  prompts: Prompt[];
  workspaces: Workspace[];
  folders: Folder[];
  projects: Project[];
  artifacts: Artifact[];
  artifactVersions: Record<string, ArtifactVersion[]>;
  artifactVersionsLoading: Record<string, boolean>;
  connections: Connection[];
  models: Record<string, ModelProfile>;
  modelCache: Record<string, ModelInfo[]>;
  modelLoading: Record<string, boolean>;
  modelErrors: Record<string, string>;
  secrets: Record<string, SecretRecord>;
  ui: UiSettings;
  githubConfig: GitHubConfig;
  githubToken: string;
  skills: LoadedSkill[];
  skillsLoaded: boolean;
  skillsLoading: boolean;
  skillsError: string | null;
  activeThreadId: string | null;
  activeWorkspaceId: string | null;
  activeProjectId: string | null;
  activeArtifactId: string | null;
  artifactPanelOpen: boolean;
  pendingArtifactRevision: { artifactId: string; threadId: string; since: number } | null;
  shareDialogThreadId: string | null;
  shareFragment: string | null;
  view: AppView;
  settingsSection: SettingsSection;
  compareMode: CompareMode;
  compareView: CompareView | null;
  inspectorOpen: boolean;
  sidebarOpen: boolean;
  modelPickerOpen: boolean;
  connectionEditor: ConnectionEditor;
  workspaceEditor: WorkspaceEditor;
  paletteOpen: boolean;
  shortcutsOpen: boolean;
  toasts: ToastMessage[];

  init: () => Promise<void>;
  syncFromHash: () => void;
  openThread: (id: string) => void;
  newThread: () => void;
  newTemporaryThread: () => Promise<void>;
  openProject: (id: string) => void;
  createProject: (initial?: Partial<Project>) => Promise<Project>;
  updateProject: (projectId: string, patch: Partial<Project>) => Promise<void>;
  deleteProject: (projectId: string) => Promise<void>;
  moveThreadToProject: (threadId: string, projectId: string | null, folderId?: string | null) => Promise<void>;
  addProjectReference: (projectId: string, title: string, text: string) => Promise<Reference>;
  saveMessageToProjectSource: (nodeId: string) => Promise<Reference | null>;
  openSettings: (section?: SettingsSection) => void;
  closeSettings: () => void;
  setSettingsSection: (section: SettingsSection) => void;
  setSidebarOpen: (open: boolean) => void;
  setInspectorOpen: (open: boolean) => void;
  openModelPicker: () => void;
  closeModelPicker: () => void;
  openConnectionEditor: (connectionId?: string | null) => void;
  closeConnectionEditor: () => void;
  openWorkspaceEditor: (workspaceId?: string | null) => void;
  closeWorkspaceEditor: () => void;
  setPaletteOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  setCompareMode: (patch: Partial<CompareMode>) => void;
  setCompareView: (view: CompareView | null) => void;
  pushToast: (message: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;
  updateUi: (patch: Partial<UiSettings>) => void;
  saveConnection: (connection: Connection, secret: SecretRecord) => Promise<boolean>;
  deleteConnection: (id: string) => Promise<void>;
  loadModels: (connectionId: string) => Promise<ModelInfo[] | null>;
  ensureModelProfile: (connectionId: string, modelId: string, info?: ModelInfo) => Promise<ModelProfile | null>;
  selectModel: (key: string) => Promise<void>;
  updateModelProfile: (key: string, patch: Partial<ModelProfile>) => Promise<void>;
  createThread: (initial?: Partial<Thread>) => Promise<Thread>;
  setDraft: (threadId: string, draft: string) => void;
  setSystemPrompt: (threadId: string, systemPrompt: string) => void;
  updateGeneration: (threadId: string, patch: Partial<GenerationSettings>) => Promise<void>;
  renameThread: (threadId: string, title: string) => Promise<void>;
  beginTitleGeneration: (threadId: string) => Promise<boolean>;
  applyGeneratedTitle: (threadId: string, title: string) => Promise<boolean>;
  failTitleGeneration: (threadId: string) => Promise<void>;
  togglePin: (threadId: string) => Promise<void>;
  toggleArchive: (threadId: string) => Promise<void>;
  deleteThread: (threadId: string) => Promise<void>;
  forkThread: (threadId: string) => Promise<void>;
  setActiveLeaf: (threadId: string, leafId: string | null) => Promise<void>;
  switchSibling: (nodeId: string, direction: -1 | 1) => Promise<void>;
  addNodes: (threadId: string, nodes: MessageNode[], threadPatch?: Partial<Thread>) => Promise<void>;
  patchNode: (nodeId: string, patch: Partial<MessageNode>) => void;
  scheduleNodeSave: (nodeId: string) => void;
  saveNodeNow: (nodeId: string) => Promise<void>;
  addReference: (threadId: string, title: string, text: string) => Promise<Reference>;
  updateReference: (id: string, patch: Partial<Reference>) => Promise<void>;
  deleteReference: (id: string) => Promise<void>;
  savePrompt: (prompt: Prompt) => Promise<void>;
  deletePrompt: (id: string) => Promise<void>;
  updateGitHubConfig: (patch: Partial<GitHubConfig>) => Promise<void>;
  setGitHubToken: (token: string) => Promise<void>;
  clearGitHubToken: () => Promise<void>;
  loadSkills: (force?: boolean) => Promise<boolean>;
  saveSkillToGitHub: (draft: SkillDraft) => Promise<LoadedSkill>;
  deleteSkillFromGitHub: (skill: Pick<LoadedSkill, 'slug' | 'path' | 'sha'>) => Promise<void>;
  setThreadSkill: (threadId: string, slug: string, active: boolean) => Promise<void>;
  setThreadWebSearch: (threadId: string, enabled: boolean) => Promise<void>;
  selectWorkspace: (workspaceId: string) => void;
  createWorkspace: (initial?: Partial<Workspace>) => Promise<Workspace>;
  updateWorkspace: (workspaceId: string, patch: Partial<Workspace>) => Promise<void>;
  deleteWorkspace: (workspaceId: string) => Promise<void>;
  createFolder: (projectId: string, name: string) => Promise<Folder>;
  updateFolder: (folderId: string, patch: Partial<Folder>) => Promise<void>;
  deleteFolder: (folderId: string) => Promise<void>;
  moveThread: (threadId: string, workspaceId: string, folderId: string | null) => Promise<void>;
  openArtifact: (artifactId: string) => void;
  closeArtifactPanel: () => void;
  createArtifactFromCode: (threadId: string, nodeId: string, language: string, content: string, title?: string) => Promise<Artifact | null>;
  updateArtifactTitle: (artifactId: string, title: string) => Promise<void>;
  ensureArtifactVersions: (artifactId: string) => Promise<void>;
  saveArtifactContent: (artifactId: string, content: string, origin?: ArtifactOrigin) => Promise<ArtifactVersion | null>;
  restoreArtifactVersion: (artifactId: string, versionId: string) => Promise<ArtifactVersion | null>;
  deleteArtifact: (artifactId: string) => Promise<void>;
  startArtifactRevision: (artifactId: string, instruction: string) => Promise<boolean>;
  acceptArtifactRevision: (artifactId: string, content: string) => Promise<ArtifactVersion | null>;
  dismissArtifactRevision: () => void;
  openShareDialog: (threadId: string) => void;
  closeShareDialog: () => void;
  leaveShare: () => void;
  saveSharedCopy: (payload: SharePayload) => Promise<string | null>;
  reloadFromStorage: () => Promise<void>;
  eraseEverything: () => Promise<void>;
}

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  storageMode: 'idb',
  storageWarning: null,
  threads: [],
  nodes: {},
  references: [],
  prompts: [],
  workspaces: [],
  folders: [],
  projects: [],
  artifacts: [],
  artifactVersions: {},
  artifactVersionsLoading: {},
  connections: [],
  models: {},
  modelCache: {},
  modelLoading: {},
  modelErrors: {},
  secrets: {},
  ui: defaultUiSettings(),
  githubConfig: defaultGitHubConfig(),
  githubToken: '',
  skills: [],
  skillsLoaded: false,
  skillsLoading: false,
  skillsError: null,
  activeThreadId: null,
  activeWorkspaceId: null,
  activeProjectId: null,
  activeArtifactId: null,
  artifactPanelOpen: false,
  pendingArtifactRevision: null,
  shareDialogThreadId: null,
  shareFragment: null,
  view: 'workspace',
  settingsSection: 'connections',
  compareMode: { enabled: false, modelKeys: [] },
  compareView: null,
  inspectorOpen: true,
  sidebarOpen: false,
  modelPickerOpen: false,
  connectionEditor: { open: false, connectionId: null },
  workspaceEditor: { open: false, workspaceId: null },
  paletteOpen: false,
  shortcutsOpen: false,
  toasts: [],

  init: async () => {
    if (!bootPromise) {
      bootPromise = (async () => {
        const ui = loadUiSettings();
        applyUiToDocument(ui);
        set({ ui });
        const githubConfig = loadGitHubConfig();
        const githubToken = await loadGitHubToken(githubConfig);
        set({ githubConfig, githubToken });
        try {
          const snapshot = await loadDatabaseSnapshot();
          const secrets = await loadAllSecrets(snapshot.connections);
          const normalized = normalizeSnapshot(snapshot);
          const data = normalized.data;
          let repairFailed = false;
          if (normalized.repaired.length) {
            try { await saveNodes(normalized.repaired); } catch { repairFailed = true; }
          }
          if (normalized.structureChanged) {
            try { await persistProjectStructure(data); } catch { repairFailed = true; }
          }
          const info = parseHash();
          let activeThreadId: string | null = null;
          let activeProjectId: string | null = null;
          let shareFragment: string | null = null;
          const storedWorkspaceId = storedActiveWorkspaceId();
          let activeWorkspaceId = storedWorkspaceId && data.workspaces.some((workspace) => workspace.id === storedWorkspaceId) ? storedWorkspaceId : data.workspaces[0]?.id || DEFAULT_WORKSPACE_ID;
          let view: AppView = 'workspace';
          if (info.kind === 'settings') {
            view = 'settings';
          } else if (info.kind === 'share') {
            view = 'share';
            shareFragment = info.fragment;
          } else if (info.kind === 'project') {
            activeProjectId = data.projects.some((project) => project.id === info.id) ? info.id : null;
            if (!activeProjectId) replaceHash('#/');
          } else if (info.kind === 'thread') {
            activeThreadId = data.threads.some((thread) => thread.id === info.id) ? info.id : null;
            const thread = activeThreadId ? data.threads.find((item) => item.id === activeThreadId) : null;
            if (thread?.workspaceId) activeWorkspaceId = thread.workspaceId;
            activeProjectId = thread?.projectId ?? null;
          } else if (info.kind === 'empty') {
            activeThreadId = null;
          } else {
            activeThreadId = nextThreadForWorkspace(data.threads, activeWorkspaceId)?.id || null;
            activeProjectId = activeThreadId ? data.threads.find((thread) => thread.id === activeThreadId)?.projectId ?? null : null;
            if (activeThreadId) replaceHash('#/t/' + activeThreadId);
          }
          if (!activeProjectId) activeProjectId = DEFAULT_PROJECT_ID;
          rememberActiveWorkspace(activeWorkspaceId);
          set({
            ready: true,
            storageMode: repairFailed ? 'memory' : 'idb',
            storageWarning: repairFailed ? 'Interrupted replies could not be saved back to storage. New changes will stay in memory only.' : null,
            ...data, secrets, activeThreadId, activeWorkspaceId, activeProjectId, view, shareFragment,
          });
        } catch {
          set({
            ready: true, storageMode: 'memory',
            storageWarning: 'This browser blocked local storage. Folio will work in memory only; closing this tab loses everything. Copy anything important before closing.',
          });
        }
      })();
    }
    return bootPromise;
  },

  syncFromHash: () => {
    const info = parseHash();
    if (info.kind === 'settings') { set({ view: 'settings', shareFragment: null }); return; }
    if (info.kind === 'share') { set({ view: 'share', shareFragment: info.fragment, sidebarOpen: false, paletteOpen: false }); return; }
    if (info.kind === 'project') {
      if (get().projects.some((project) => project.id === info.id)) {
        set({ activeProjectId: info.id, activeThreadId: null, view: 'workspace', compareView: null, sidebarOpen: false, shareFragment: null });
      } else { replaceHash('#/'); }
      return;
    }
    if (info.kind === 'thread') {
      const thread = get().threads.find((item) => item.id === info.id);
      if (thread) {
        const workspaceId = thread.workspaceId || DEFAULT_WORKSPACE_ID;
        rememberActiveWorkspace(workspaceId);
        set({ activeThreadId: info.id, activeWorkspaceId: workspaceId, activeProjectId: thread.projectId ?? null, view: 'workspace', compareView: null, sidebarOpen: false, shareFragment: null });
      }
      else { set({ activeThreadId: null, view: 'workspace' }); replaceHash('#/'); }
      return;
    }
    if (info.kind === 'empty') set({ activeThreadId: null, activeProjectId: null, view: 'workspace', compareView: null, shareFragment: null });
  },

  openThread: (id) => {
    const thread = get().threads.find((item) => item.id === id);
    if (!thread) return;
    if (!confirmDiscardTemporary(id)) return;
    const activeWorkspaceId = thread.workspaceId || DEFAULT_WORKSPACE_ID;
    rememberActiveWorkspace(activeWorkspaceId);
    set({ activeThreadId: id, activeWorkspaceId, activeProjectId: thread.projectId || DEFAULT_PROJECT_ID, view: 'workspace', compareView: null, sidebarOpen: false, paletteOpen: false, shareFragment: null, artifactPanelOpen: false, activeArtifactId: null });
    writeHash('#/t/' + id);
  },

  newThread: () => {
    if (!confirmDiscardTemporary(null)) return;
    const activeProjectId = get().activeProjectId;
    const projectId = activeProjectId && get().projects.some((project) => project.id === activeProjectId) ? activeProjectId : DEFAULT_PROJECT_ID;
    void get().createThread({ projectId });
  },

  newTemporaryThread: async () => {
    if (!confirmDiscardTemporary(null)) return;
    await get().createThread({ temporary: true, projectId: null });
  },

  openProject: (id) => {
    if (!get().projects.some((project) => project.id === id)) return;
    if (!confirmDiscardTemporary(null)) return;
    set({ activeProjectId: id, activeThreadId: null, view: 'workspace', compareView: null, sidebarOpen: false, paletteOpen: false, shareFragment: null, artifactPanelOpen: false, activeArtifactId: null });
    writeHash('#/p/' + id);
  },

  createProject: async (initial = {}) => {
    const now = Date.now();
    const project: Project = {
      id: uid('p'), name: initial.name?.trim() || 'New project', accent: initial.accent || undefined,
      instructions: initial.instructions || '', defaultModelKey: initial.defaultModelKey ?? null, skillSlugs: Array.from(new Set(initial.skillSlugs || [])), createdAt: now, updatedAt: now,
    };
    set((state) => ({
      projects: [...state.projects, project], activeProjectId: project.id, activeThreadId: null, view: 'workspace',
      compareView: null, sidebarOpen: false, paletteOpen: false, shareFragment: null, artifactPanelOpen: false, activeArtifactId: null,
    }));
    writeHash('#/p/' + project.id);
    await persistNow(() => dbSaveProject(project));
    return project;
  },

  updateProject: async (projectId, patch) => {
    const current = get().projects.find((project) => project.id === projectId);
    if (!current) return;
    const next: Project = {
      ...current, ...patch,
      name: (patch.name ?? current.name).trim() || current.name || 'Project',
      accent: patch.accent !== undefined ? patch.accent || undefined : current.accent,
      instructions: patch.instructions ?? current.instructions,
      defaultModelKey: patch.defaultModelKey !== undefined ? patch.defaultModelKey : current.defaultModelKey,
      skillSlugs: Array.from(new Set(patch.skillSlugs ?? current.skillSlugs ?? [])),
      updatedAt: Date.now(),
    };
    set((state) => ({ projects: state.projects.map((project) => project.id === projectId ? next : project) }));
    await persistNow(() => dbSaveProject(next));
  },

  deleteProject: async (projectId) => {
    const state = get();
    const project = state.projects.find((item) => item.id === projectId);
    if (!project || projectId === DEFAULT_PROJECT_ID) return;
    const threads = state.threads.map((thread) => thread.projectId === projectId ? { ...thread, projectId: DEFAULT_PROJECT_ID, folderId: null, updatedAt: Date.now() } : thread);
    const folders = state.folders.filter((folder) => folder.projectId !== projectId);
    const references = state.references.filter((reference) => reference.projectId !== projectId);
    const activeProjectId = state.activeProjectId === projectId ? DEFAULT_PROJECT_ID : state.activeProjectId;
    set({ projects: state.projects.filter((item) => item.id !== projectId), folders, threads, references, activeProjectId });
    await persistNow(() => deleteProjectCascade(projectId));
    if (state.activeProjectId === projectId && !state.activeThreadId) writeHash('#/p/' + DEFAULT_PROJECT_ID);
  },

  moveThreadToProject: async (threadId, projectId, folderId) => {
    const state = get();
    const thread = state.threads.find((item) => item.id === threadId);
    if (!thread || thread.temporary) return;
    const targetProjectId = projectId && state.projects.some((project) => project.id === projectId) ? projectId : DEFAULT_PROJECT_ID;
    const requestedFolderId = folderId === undefined ? thread.folderId : folderId;
    const folder = requestedFolderId ? state.folders.find((item) => item.id === requestedFolderId && item.projectId === targetProjectId) : null;
    const next: Thread = { ...thread, projectId: targetProjectId, folderId: folder?.id || null, updatedAt: Date.now() };
    set({ threads: state.threads.map((item) => item.id === threadId ? next : item), ...(state.activeThreadId === threadId ? { activeProjectId: targetProjectId } : {}) });
    await persistNow(() => saveThread(next));
  },

  addProjectReference: async (projectId, title, text) => {
    const now = Date.now();
    const reference: Reference = {
      id: uid('r'), projectId, title: title.trim() || 'Project source', text, enabled: true, createdAt: now, updatedAt: now,
    };
    set((state) => ({ references: [...state.references, reference] }));
    await persistNow(() => saveReference(reference));
    return reference;
  },

  saveMessageToProjectSource: async (nodeId) => {
    const state = get();
    const node = state.nodes[nodeId];
    if (!node || node.role !== 'assistant' || !node.text.trim()) return null;
    const thread = state.threads.find((item) => item.id === node.threadId);
    if (!thread?.projectId || !state.projects.some((project) => project.id === thread.projectId)) return null;
    const now = Date.now();
    const reference: Reference = {
      id: uid('r'), projectId: thread.projectId, title: titleFromText(node.text).slice(0, 90) || 'Saved reply', text: node.text, enabled: true, createdAt: now, updatedAt: now,
    };
    set((current) => ({ references: [...current.references, reference] }));
    await persistNow(() => saveReference(reference));
    return reference;
  },

  openSettings: (section = 'connections') => {
    set({ view: 'settings', settingsSection: section, sidebarOpen: false });
    writeHash('#/settings');
  },

  closeSettings: () => {
    const id = get().activeThreadId;
    const projectId = get().activeProjectId;
    set({ view: 'workspace' });
    writeHash(id ? '#/t/' + id : projectId ? '#/p/' + projectId : '#/');
  },

  setSettingsSection: (section) => set({ settingsSection: section }),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  setInspectorOpen: (open) => set({ inspectorOpen: open }),
  openModelPicker: () => set({ modelPickerOpen: true }),
  closeModelPicker: () => set({ modelPickerOpen: false }),
  openConnectionEditor: (connectionId = null) => set({ connectionEditor: { open: true, connectionId } }),
  closeConnectionEditor: () => set({ connectionEditor: { open: false, connectionId: null } }),
  openWorkspaceEditor: (workspaceId = null) => set({ workspaceEditor: { open: true, workspaceId } }),
  closeWorkspaceEditor: () => set({ workspaceEditor: { open: false, workspaceId: null } }),
  setPaletteOpen: (open) => set({ paletteOpen: open }),
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
  setCompareMode: (patch) => set((state) => ({ compareMode: { ...state.compareMode, ...patch } })),
  setCompareView: (view) => set({ compareView: view }),

  pushToast: (message, tone = 'info') => {
    const id = uid('toast');
    set((state) => ({ toasts: [...state.toasts.slice(-3), { id, message, tone }] }));
    setTimeout(() => { get().dismissToast(id); }, tone === 'error' ? 7500 : 4500);
  },
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),

  updateUi: (patch) => {
    const ui = { ...get().ui, ...patch };
    saveUiSettings(ui);
    applyUiToDocument(ui);
    set({ ui });
  },

  saveConnection: async (connection, secret) => {
    const existing = get().connections.find((item) => item.id === connection.id);
    const endpointChanged = Boolean(existing && (
      existing.protocol !== connection.protocol || existing.baseUrl.trim() !== connection.baseUrl.trim()
      || existing.auth !== connection.auth || existing.authHeaderName !== connection.authHeaderName
    ));
    let nextSecret: SecretRecord = { apiKey: secret.apiKey || '', headers: { ...(secret.headers || {}) } };
    const previousSecret = get().secrets[connection.id];
    if (existing && endpointChanged && previousSecret) {
      const sameKey = nextSecret.apiKey === previousSecret.apiKey;
      const sameHeaders = JSON.stringify(nextSecret.headers) === JSON.stringify(previousSecret.headers);
      if (sameKey && sameHeaders) nextSecret = { apiKey: '', headers: {} };
    }
    const next: Connection = { ...connection, name: connection.name.trim() || 'Untitled connection', baseUrl: connection.baseUrl.trim(), updatedAt: Date.now() };
    const stored = await persistNow(() => dbSaveConnection(next));
    const savedSecret = await saveSecret(next.id, nextSecret, next.rememberKey);
    if (!savedSecret) markStorageFailed();
    let models = get().models;
    let modelCache = get().modelCache;
    let threads = get().threads;
    if (endpointChanged) {
      const removeKeys = new Set(Object.values(get().models).filter((model) => model.connectionId === next.id).map((model) => model.key));
      models = Object.fromEntries(Object.entries(get().models).filter(([key]) => !removeKeys.has(key)));
      modelCache = { ...get().modelCache };
      delete modelCache[next.id];
      threads = threads.map((thread) => thread.currentModelKey && removeKeys.has(thread.currentModelKey) ? { ...thread, currentModelKey: null } : thread);
      await persistNow(async () => {
        await db.models.where('connectionId').equals(next.id).delete();
        await db.modelCache.delete(next.id);
      });
      for (const thread of threads) {
        if (thread.currentModelKey === null && !thread.temporary) await persistNow(() => saveThread(thread));
      }
    }
    const connections = existing ? get().connections.map((item) => item.id === next.id ? next : item) : [...get().connections, next];
    set({
      connections, secrets: { ...get().secrets, [next.id]: nextSecret }, models, modelCache, threads,
      modelErrors: endpointChanged ? Object.fromEntries(Object.entries(get().modelErrors).filter(([id]) => id !== next.id)) : get().modelErrors,
      modelLoading: endpointChanged ? { ...get().modelLoading, [next.id]: false } : get().modelLoading,
    });
    return stored || get().storageMode === 'memory';
  },

  deleteConnection: async (id) => {
    const relatedThreads = new Set(Object.values(get().nodes).filter((node) => node.model?.connectionId === id).map((node) => node.threadId));
    for (const threadId of relatedThreads) abortThreadRuns(threadId);
    await persistNow(() => deleteConnectionRow(id));
    await removeSecret(id);
    const removedKeys = new Set(Object.values(get().models).filter((model) => model.connectionId === id).map((model) => model.key));
    const threads = get().threads.map((thread) => thread.currentModelKey && removedKeys.has(thread.currentModelKey) ? { ...thread, currentModelKey: null } : thread);
    for (const thread of threads) if (thread.currentModelKey === null && !thread.temporary) await persistNow(() => saveThread(thread));
    const models = Object.fromEntries(Object.entries(get().models).filter(([key]) => !removedKeys.has(key)));
    const modelCache = { ...get().modelCache };
    delete modelCache[id];
    const secrets = { ...get().secrets };
    delete secrets[id];
    const remainingCompareKeys = get().compareMode.modelKeys.filter((key) => !removedKeys.has(key));
    set({
      connections: get().connections.filter((item) => item.id !== id), models, modelCache, threads, secrets,
      modelLoading: Object.fromEntries(Object.entries(get().modelLoading).filter(([key]) => key !== id)),
      modelErrors: Object.fromEntries(Object.entries(get().modelErrors).filter(([key]) => key !== id)),
      compareMode: { enabled: get().compareMode.enabled && remainingCompareKeys.length >= 2, modelKeys: remainingCompareKeys },
      connectionEditor: { open: false, connectionId: null },
    });
    const ui = get().ui;
    if (ui.lastModelKey && removedKeys.has(ui.lastModelKey)) get().updateUi({ lastModelKey: null });
  },

  loadModels: async (connectionId) => {
    const connection = get().connections.find((item) => item.id === connectionId);
    if (!connection) return null;
    const secret = get().secrets[connectionId] || { apiKey: '', headers: {} };
    const stamp = connection.updatedAt;
    const seq = (modelLoadSeq.get(connectionId) || 0) + 1;
    modelLoadSeq.set(connectionId, seq);
    set((state) => ({ modelLoading: { ...state.modelLoading, [connectionId]: true }, modelErrors: { ...state.modelErrors, [connectionId]: '' } }));
    try {
      const models = await getAdapter(connection.protocol).listModels(connection, secret);
      const stillCurrent = get().connections.find((item) => item.id === connectionId)?.updatedAt === stamp;
      if (!stillCurrent || modelLoadSeq.get(connectionId) !== seq) {
        if (modelLoadSeq.get(connectionId) === seq) set((state) => ({ modelLoading: { ...state.modelLoading, [connectionId]: false } }));
        return null;
      }
      const cache = { connectionId, models, fetchedAt: Date.now() };
      await persistNow(() => saveModelCache(cache));
      set((state) => ({
        modelCache: { ...state.modelCache, [connectionId]: models },
        modelLoading: { ...state.modelLoading, [connectionId]: false },
      }));
      return models;
    } catch (error) {
      if (modelLoadSeq.get(connectionId) !== seq) return null;
      const message = error instanceof Error ? error.message : 'Could not load models.';
      set((state) => ({
        modelLoading: { ...state.modelLoading, [connectionId]: false },
        modelErrors: { ...state.modelErrors, [connectionId]: message },
      }));
      return null;
    }
  },

  ensureModelProfile: async (connectionId, modelId, info) => {
    const connection = get().connections.find((item) => item.id === connectionId);
    if (!connection) return null;
    const key = modelProfileKey(connectionId, modelId);
    const cached = get().modelCache[connectionId]?.find((model) => model.id === modelId);
    const source = info || cached;
    let profile = get().models[key];
    let changed = false;
    if (!profile) {
      profile = {
        key, connectionId, modelId, updatedAt: Date.now(),
        contextWindow: source?.contextWindow, maxOutput: source?.maxOutput,
        vision: source?.vision, reasoning: source?.reasoning, tools: source?.tools,
      };
      changed = true;
    } else if (source) {
      const next = { ...profile };
      if (next.contextWindow === undefined && source.contextWindow !== undefined) { next.contextWindow = source.contextWindow; changed = true; }
      if (next.maxOutput === undefined && source.maxOutput !== undefined) { next.maxOutput = source.maxOutput; changed = true; }
      if (next.vision === undefined && source.vision !== undefined) { next.vision = source.vision; changed = true; }
      if (next.reasoning === undefined && source.reasoning !== undefined) { next.reasoning = source.reasoning; changed = true; }
      if (next.tools === undefined && source.tools !== undefined) { next.tools = source.tools; changed = true; }
      if (changed) { next.updatedAt = Date.now(); profile = next; }
    }
    if (changed) {
      set((state) => ({ models: { ...state.models, [key]: profile as ModelProfile } }));
      await persistNow(() => saveModelProfile(profile as ModelProfile));
    }
    return profile;
  },

  selectModel: async (key) => {
    const profile = get().models[key];
    if (!profile) return;
    get().updateUi({ lastModelKey: key });
    const threadId = get().activeThreadId;
    if (threadId) {
      const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, currentModelKey: key, updatedAt: Date.now() } : thread);
      set({ threads });
      const thread = threads.find((item) => item.id === threadId);
      if (thread && !thread.temporary) await persistNow(() => saveThread(thread));
    }
  },

  updateModelProfile: async (key, patch) => {
    const existing = get().models[key];
    if (!existing) return;
    const profile = { ...existing, ...patch, key: existing.key, connectionId: existing.connectionId, modelId: existing.modelId, updatedAt: Date.now() };
    set((state) => ({ models: { ...state.models, [key]: profile } }));
    await persistNow(() => saveModelProfile(profile));
  },

  createThread: async (initial = {}) => {
    const state = get();
    const workspaceId = DEFAULT_WORKSPACE_ID;
    const temporary = Boolean(initial.temporary);
    const requestedProjectId = temporary ? null : (initial.projectId !== undefined ? initial.projectId : state.activeProjectId);
    const project = temporary ? null : (requestedProjectId ? state.projects.find((item) => item.id === requestedProjectId) || null : null)
      || state.projects.find((item) => item.id === DEFAULT_PROJECT_ID) || null;
    const projectId = temporary ? null : project?.id || DEFAULT_PROJECT_ID;
    const projectModelKey = project?.defaultModelKey && state.models[project.defaultModelKey] ? project.defaultModelKey : null;
    const modelKey = initial.currentModelKey !== undefined ? initial.currentModelKey : (projectModelKey ?? state.ui.lastModelKey);
    const folder = !temporary && initial.folderId ? state.folders.find((item) => item.id === initial.folderId && item.projectId === projectId) : null;
    const thread = makeThread({ ...initial, workspaceId, folderId: folder?.id || null, projectId, temporary }, modelKey);
    rememberActiveWorkspace(workspaceId);
    set((state) => ({
      threads: [thread, ...state.threads], activeThreadId: thread.id, activeWorkspaceId: workspaceId, activeProjectId: temporary ? (state.activeProjectId || DEFAULT_PROJECT_ID) : projectId, view: 'workspace',
      compareView: null, sidebarOpen: false, artifactPanelOpen: false, activeArtifactId: null, shareFragment: null,
    }));
    if (!thread.temporary) await persistNow(() => saveThread(thread));
    if (thread.temporary) replaceHash('#/');
    else writeHash('#/t/' + thread.id);
    return thread;
  },

  setDraft: (threadId, draft) => {
    set((state) => ({ threads: state.threads.map((thread) => thread.id === threadId ? { ...thread, draft } : thread) }));
    scheduleThreadSave(threadId, 500);
  },

  setSystemPrompt: (threadId, systemPrompt) => {
    set((state) => ({ threads: state.threads.map((thread) => thread.id === threadId ? { ...thread, systemPrompt } : thread) }));
    scheduleThreadSave(threadId, 450);
  },

  updateGeneration: async (threadId, patch) => {
    let updated: Thread | undefined;
    const threads = get().threads.map((thread) => {
      if (thread.id !== threadId) return thread;
      updated = { ...thread, generation: { ...thread.generation, ...patch } };
      return updated;
    });
    set({ threads });
    if (updated && !updated.temporary) await persistNow(() => saveThread(updated as Thread));
  },

  renameThread: async (threadId, title) => {
    const clean = title.trim().slice(0, 120) || 'New thread';
    const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, title: clean, titleState: 'user' as const, updatedAt: Date.now() } : thread);
    set({ threads });
    const thread = threads.find((item) => item.id === threadId);
    if (thread && !thread.temporary) await persistNow(() => saveThread(thread));
  },

  beginTitleGeneration: async (threadId) => {
    const existing = get().threads.find((thread) => thread.id === threadId);
    if (!existing || existing.titleState !== 'heuristic') return false;
    const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, titleState: 'generating' as const } : thread);
    set({ threads });
    const thread = threads.find((item) => item.id === threadId);
    if (thread && !thread.temporary) await persistNow(() => saveThread(thread));
    return true;
  },

  applyGeneratedTitle: async (threadId, title) => {
    const clean = title.trim().slice(0, 120);
    if (!clean) return false;
    const existing = get().threads.find((thread) => thread.id === threadId);
    if (!existing || existing.titleState !== 'generating') return false;
    const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, title: clean, titleState: 'model' as const } : thread);
    set({ threads });
    const thread = threads.find((item) => item.id === threadId);
    if (thread && !thread.temporary) await persistNow(() => saveThread(thread));
    return true;
  },

  failTitleGeneration: async (threadId) => {
    const existing = get().threads.find((thread) => thread.id === threadId);
    if (!existing || existing.titleState !== 'generating') return;
    const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, titleState: 'failed' as const } : thread);
    set({ threads });
    const thread = threads.find((item) => item.id === threadId);
    if (thread && !thread.temporary) await persistNow(() => saveThread(thread));
  },

  togglePin: async (threadId) => {
    const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, pinned: !thread.pinned, updatedAt: Date.now() } : thread);
    set({ threads });
    const thread = threads.find((item) => item.id === threadId);
    if (thread && !thread.temporary) await persistNow(() => saveThread(thread));
  },

  toggleArchive: async (threadId) => {
    const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, archived: !thread.archived, updatedAt: Date.now() } : thread);
    set({ threads });
    const thread = threads.find((item) => item.id === threadId);
    if (thread && !thread.temporary) await persistNow(() => saveThread(thread));
    if (thread?.archived && get().activeThreadId === threadId) {
      const next = nextThreadForWorkspace(threads, thread.workspaceId || get().activeWorkspaceId || DEFAULT_WORKSPACE_ID);
      set({ activeThreadId: next?.id || null, view: 'workspace', compareView: null });
      writeHash(next ? '#/t/' + next.id : '#/');
    }
  },

  deleteThread: async (threadId) => {
    const wasActive = get().activeThreadId === threadId;
    const target = get().threads.find((thread) => thread.id === threadId);
    const removedNodes = Object.values(get().nodes).filter((node) => node.threadId === threadId);
    const removedArtifacts = get().artifacts.filter((artifact) => artifact.threadId === threadId);
    const removedArtifactIds = new Set(removedArtifacts.map((artifact) => artifact.id));
    const threads = get().threads.filter((thread) => thread.id !== threadId);
    const nodes = Object.fromEntries(Object.entries(get().nodes).filter(([, node]) => node.threadId !== threadId));
    const references = get().references.filter((reference) => reference.threadId !== threadId);
    const threadTimer = threadSaveTimers.get(threadId);
    if (threadTimer) { clearTimeout(threadTimer); threadSaveTimers.delete(threadId); }
    for (const node of removedNodes) {
      const timer = nodeSaveTimers.get(node.id);
      if (timer) { clearTimeout(timer); nodeSaveTimers.delete(node.id); }
    }
    const artifactVersions = { ...get().artifactVersions };
    for (const id of removedArtifactIds) delete artifactVersions[id];
    set({
      threads, nodes, references, artifacts: get().artifacts.filter((artifact) => artifact.threadId !== threadId),
      artifactVersions, activeArtifactId: removedArtifactIds.has(get().activeArtifactId || '') ? null : get().activeArtifactId,
      artifactPanelOpen: removedArtifactIds.has(get().activeArtifactId || '') ? false : get().artifactPanelOpen,
      pendingArtifactRevision: get().pendingArtifactRevision?.threadId === threadId ? null : get().pendingArtifactRevision,
      compareView: get().compareView?.threadId === threadId ? null : get().compareView,
    });
    abortThreadRuns(threadId);
    if (!target?.temporary) await persistNow(() => deleteThreadCascade(threadId));
    if (wasActive) {
      const next = nextThreadForWorkspace(threads, get().activeWorkspaceId || DEFAULT_WORKSPACE_ID);
      set({ activeThreadId: next?.id || null, activeProjectId: next?.projectId ?? null, artifactPanelOpen: false, activeArtifactId: null });
      writeHash(next ? '#/t/' + next.id : '#/');
    }
  },

  forkThread: async (threadId) => {
    const source = get().threads.find((thread) => thread.id === threadId);
    if (!source) return;
    if (source.temporary) { get().pushToast('Temporary chats cannot be forked. Copy the messages you need instead.', 'error'); return; }
    const path = getPath(get().nodes, source.activeLeafId);
    const now = Date.now();
    const newThreadId = uid('t');
    const idMap = new Map<string, string>();
    for (const node of path) idMap.set(node.id, uid('n'));
    let parentId: string | null = null;
    const nodes: MessageNode[] = path.map((node, index) => {
      const id = idMap.get(node.id) as string;
      const copy: MessageNode = {
        ...node, id, threadId: newThreadId, parentId, createdAt: now + index, updatedAt: now + index,
        status: node.status === 'streaming' ? 'stopped' : node.status,
        compareGroupId: undefined,
      };
      parentId = id;
      return copy;
    });
    const last = nodes[nodes.length - 1];
    const thread: Thread = {
      ...source, id: newThreadId, title: ('Fork of ' + source.title).slice(0, 120), createdAt: now, updatedAt: now,
      titleState: 'user',
      pinned: false, archived: false, activeLeafId: last ? last.id : null, draft: '',
      generation: { ...source.generation },
    };
    const refs = get().references.filter((reference) => reference.threadId === threadId).map((reference) => ({
      ...reference, id: uid('r'), threadId: newThreadId, createdAt: now, updatedAt: now,
    }));
    const activeWorkspaceId = source.workspaceId || get().activeWorkspaceId || DEFAULT_WORKSPACE_ID;
    rememberActiveWorkspace(activeWorkspaceId);
    set((state) => ({
      threads: [thread, ...state.threads], nodes: { ...state.nodes, ...Object.fromEntries(nodes.map((node) => [node.id, node])) },
      references: [...state.references, ...refs], activeThreadId: newThreadId, activeWorkspaceId, activeProjectId: thread.projectId ?? null,
      view: 'workspace', compareView: null, artifactPanelOpen: false, activeArtifactId: null,
    }));
    await persistNow(async () => {
      await saveThread(thread);
      if (nodes.length) await saveNodes(nodes);
      for (const ref of refs) await saveReference(ref);
    });
    writeHash('#/t/' + newThreadId);
  },

  setActiveLeaf: async (threadId, leafId) => {
    const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, activeLeafId: leafId } : thread);
    set({ threads, compareView: get().compareView?.threadId === threadId ? null : get().compareView });
    const thread = threads.find((item) => item.id === threadId);
    if (thread && !thread.temporary) await persistNow(() => saveThread(thread));
  },

  switchSibling: async (nodeId, direction) => {
    const node = get().nodes[nodeId];
    if (!node) return;
    const siblings = getChildren(get().nodes, node.parentId, node.threadId);
    if (siblings.length < 2) return;
    const index = siblings.findIndex((item) => item.id === nodeId);
    const next = siblings[(index + direction + siblings.length) % siblings.length];
    const leaf = latestDescendant(get().nodes, next.id);
    await get().setActiveLeaf(node.threadId, leaf);
  },

  addNodes: async (threadId, nodes, threadPatch = {}) => {
    const updatedAt = Date.now();
    const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, ...threadPatch, updatedAt } : thread);
    const thread = threads.find((item) => item.id === threadId);
    set((state) => ({
      threads,
      nodes: { ...state.nodes, ...Object.fromEntries(nodes.map((node) => [node.id, node])) },
    }));
    if (!thread?.temporary) {
      await persistNow(async () => {
        if (nodes.length) await saveNodes(nodes);
        if (thread) await saveThread(thread);
      });
    }
  },

  patchNode: (nodeId, patch) => {
    const existing = get().nodes[nodeId];
    if (!existing) return;
    set((state) => ({ nodes: { ...state.nodes, [nodeId]: { ...existing, ...patch, updatedAt: Date.now() } } }));
  },

  scheduleNodeSave: (nodeId) => { scheduleNodeSave(nodeId); },

  saveNodeNow: async (nodeId) => {
    const timer = nodeSaveTimers.get(nodeId);
    if (timer) { clearTimeout(timer); nodeSaveTimers.delete(nodeId); }
    const node = get().nodes[nodeId];
    if (node && !isTemporaryThread(node.threadId)) await persistNow(() => saveNode(node));
  },

  addReference: async (threadId, title, text) => {
    const now = Date.now();
    const reference: Reference = {
      id: uid('r'), threadId, title: title.trim() || 'Reference', text, enabled: true, createdAt: now, updatedAt: now,
    };
    set((state) => ({ references: [...state.references, reference] }));
    if (!isTemporaryThread(threadId)) await persistNow(() => saveReference(reference));
    return reference;
  },

  updateReference: async (id, patch) => {
    let updated: Reference | undefined;
    const references = get().references.map((reference) => {
      if (reference.id !== id) return reference;
      updated = { ...reference, ...patch, id: reference.id, threadId: reference.threadId, projectId: reference.projectId, updatedAt: Date.now() };
      return updated;
    });
    set({ references });
    if (updated && !isTemporaryThread(updated.threadId)) await persistNow(() => saveReference(updated as Reference));
  },

  deleteReference: async (id) => {
    const target = get().references.find((reference) => reference.id === id);
    set((state) => ({ references: state.references.filter((reference) => reference.id !== id) }));
    if (!isTemporaryThread(target?.threadId)) await persistNow(() => dbDeleteReference(id));
  },

  savePrompt: async (prompt) => {
    const exists = get().prompts.some((item) => item.id === prompt.id);
    set((state) => ({ prompts: exists ? state.prompts.map((item) => item.id === prompt.id ? prompt : item) : [...state.prompts, prompt] }));
    await persistNow(() => dbSavePrompt(prompt));
  },

  deletePrompt: async (id) => {
    set((state) => ({ prompts: state.prompts.filter((prompt) => prompt.id !== id) }));
    await persistNow(() => dbDeletePrompt(id));
  },

  updateGitHubConfig: async (patch) => {
    const previous = get().githubConfig;
    const next: GitHubConfig = {
      ...previous, ...patch,
      repo: (patch.repo ?? previous.repo).trim(),
      branch: (patch.branch ?? previous.branch).trim() || 'main',
      skillsPath: normalizeSkillsPath(patch.skillsPath ?? previous.skillsPath),
    };
    const sourceChanged = previous.repo !== next.repo || previous.branch !== next.branch || previous.skillsPath !== next.skillsPath;
    saveGitHubConfig(next);
    set({ githubConfig: next, ...(sourceChanged ? { skills: [], skillsLoaded: false, skillsError: null } : {}) });
    if (get().githubToken) await saveGitHubToken(get().githubToken, next.rememberToken);
  },

  setGitHubToken: async (token) => {
    const next = token.trim();
    set({ githubToken: next, skillsError: null });
    await saveGitHubToken(next, get().githubConfig.rememberToken);
  },

  clearGitHubToken: async () => {
    set({ githubToken: '', skillsError: null });
    await clearStoredGitHubToken();
  },

  loadSkills: (force = false) => {
    const state = get();
    if (state.skillsLoaded && !force) return Promise.resolve(true);
    if (skillsLoadPromise) return skillsLoadPromise;
    if (!state.githubConfig.repo.trim()) {
      set({ skills: [], skillsLoaded: true, skillsError: null });
      return Promise.resolve(false);
    }
    set({ skillsLoading: true, skillsError: null });
    skillsLoadPromise = (async () => {
      try {
        const skills = await listGitHubSkills(state.githubConfig, state.githubToken || undefined);
        const current = get().githubConfig;
        if (current.repo !== state.githubConfig.repo || current.branch !== state.githubConfig.branch || current.skillsPath !== state.githubConfig.skillsPath) {
          set({ skillsLoading: false });
          return false;
        }
        set({ skills, skillsLoaded: true, skillsLoading: false });
        return true;
      } catch (error) {
        set({ skillsLoading: false, skillsError: githubErrorMessage(error) });
        return false;
      }
    })().finally(() => { skillsLoadPromise = null; });
    return skillsLoadPromise;
  },

  saveSkillToGitHub: async (draft) => {
    const state = get();
    const saved = await saveGitHubSkill(state.githubConfig, state.githubToken || undefined, draft);
    const current = get().skills;
    const exists = current.some((item) => item.slug === saved.slug);
    set({
      skills: (exists ? current.map((item) => item.slug === saved.slug ? saved : item) : [...current, saved]).sort((a, b) => a.slug.localeCompare(b.slug)),
      skillsLoaded: true, skillsError: null,
    });
    return saved;
  },

  deleteSkillFromGitHub: async (skill) => {
    const state = get();
    await deleteGitHubSkill(state.githubConfig, state.githubToken || undefined, skill);
    set({ skills: get().skills.filter((item) => item.slug !== skill.slug), skillsError: null });
    const changed: Thread[] = [];
    const threads = get().threads.map((thread) => {
      if (!thread.skillSlugs?.includes(skill.slug)) return thread;
      const next = { ...thread, skillSlugs: thread.skillSlugs.filter((slug) => slug !== skill.slug) };
      changed.push(next);
      return next;
    });
    if (changed.length) {
      set({ threads });
      for (const thread of changed) if (!thread.temporary) await persistNow(() => saveThread(thread));
    }
    const changedWorkspaces: Workspace[] = [];
    const workspaces = get().workspaces.map((workspace) => {
      if (!workspace.skillSlugs.includes(skill.slug)) return workspace;
      const next = { ...workspace, skillSlugs: workspace.skillSlugs.filter((slug) => slug !== skill.slug), updatedAt: Date.now() };
      changedWorkspaces.push(next);
      return next;
    });
    if (changedWorkspaces.length) {
      set({ workspaces });
      for (const workspace of changedWorkspaces) await persistNow(() => dbSaveWorkspace(workspace));
    }
  },

  setThreadSkill: async (threadId, slug, active) => {
    const thread = get().threads.find((item) => item.id === threadId);
    if (!thread) return;
    const current = thread.skillSlugs || [];
    const next = active ? Array.from(new Set([...current, slug])) : current.filter((item) => item !== slug);
    if (next.length === current.length && next.every((item, index) => item === current[index])) return;
    const threads = get().threads.map((item) => item.id === threadId ? { ...item, skillSlugs: next, updatedAt: Date.now() } : item);
    set({ threads });
    const updated = threads.find((item) => item.id === threadId);
    if (updated && !updated.temporary) await persistNow(() => saveThread(updated));
  },

  setThreadWebSearch: async (threadId, enabled) => {
    const thread = get().threads.find((item) => item.id === threadId);
    if (!thread || (thread.webSearchEnabled !== false) === enabled) return;
    const threads = get().threads.map((item) => item.id === threadId ? { ...item, webSearchEnabled: enabled, updatedAt: Date.now() } : item);
    set({ threads });
    const updated = threads.find((item) => item.id === threadId);
    if (updated && !updated.temporary) await persistNow(() => saveThread(updated));
  },

  selectWorkspace: (workspaceId) => {
    const state = get();
    if (!state.workspaces.some((workspace) => workspace.id === workspaceId)) return;
    if (!confirmDiscardTemporary(null)) return;
    const next = nextThreadForWorkspace(state.threads, workspaceId);
    rememberActiveWorkspace(workspaceId);
    set({
      activeWorkspaceId: workspaceId, activeThreadId: next?.id || null, activeProjectId: next?.projectId ?? null, view: 'workspace',
      compareView: null, compareMode: { enabled: false, modelKeys: [] }, sidebarOpen: false, paletteOpen: false,
      artifactPanelOpen: false, activeArtifactId: null, shareFragment: null,
    });
    writeHash(next ? '#/t/' + next.id : '#/');
  },

  createWorkspace: async (initial = {}) => {
    const now = Date.now();
    const workspace: Workspace = {
      id: uid('ws'), name: initial.name?.trim() || 'New workspace', instructions: initial.instructions || '',
      defaultModelKey: initial.defaultModelKey ?? null, skillSlugs: Array.from(new Set(initial.skillSlugs || [])),
      createdAt: now, updatedAt: now,
    };
    set((state) => ({
      workspaces: [...state.workspaces, workspace], activeWorkspaceId: workspace.id, activeThreadId: null,
      view: 'workspace', compareView: null, compareMode: { enabled: false, modelKeys: [] }, sidebarOpen: false, paletteOpen: false,
    }));
    rememberActiveWorkspace(workspace.id);
    writeHash('#/');
    await persistNow(() => dbSaveWorkspace(workspace));
    return workspace;
  },

  updateWorkspace: async (workspaceId, patch) => {
    const current = get().workspaces.find((workspace) => workspace.id === workspaceId);
    if (!current) return;
    const next: Workspace = {
      ...current, ...patch,
      name: (patch.name ?? current.name).trim() || current.name || 'Workspace',
      instructions: patch.instructions ?? current.instructions,
      defaultModelKey: patch.defaultModelKey !== undefined ? patch.defaultModelKey : current.defaultModelKey,
      skillSlugs: Array.from(new Set(patch.skillSlugs ?? current.skillSlugs)),
      updatedAt: Date.now(),
    };
    set((state) => ({ workspaces: state.workspaces.map((workspace) => workspace.id === workspaceId ? next : workspace) }));
    await persistNow(() => dbSaveWorkspace(next));
  },

  deleteWorkspace: async (workspaceId) => {
    let state = get();
    if (state.workspaces.length <= 1) return;
    const workspace = state.workspaces.find((item) => item.id === workspaceId);
    if (!workspace) return;
    const temporaryIds = new Set(state.threads.filter((thread) => thread.temporary && (thread.workspaceId || DEFAULT_WORKSPACE_ID) === workspaceId).map((thread) => thread.id));
    if (temporaryIds.size) { purgeTemporaryThreads(temporaryIds); state = get(); }
    const remaining = state.workspaces.filter((item) => item.id !== workspaceId);
    const target = remaining[0];
    const foldersToDelete = state.folders.filter((folder) => folder.workspaceId === workspaceId);
    const moved: Thread[] = [];
    const threads = state.threads.map((thread) => {
      if ((thread.workspaceId || DEFAULT_WORKSPACE_ID) !== workspaceId) return thread;
      const next = { ...thread, workspaceId: target.id, folderId: null, updatedAt: Date.now() };
      moved.push(next);
      return next;
    });
    const folders = state.folders.filter((folder) => folder.workspaceId !== workspaceId);
    const activeThreadMoved = Boolean(state.activeThreadId && moved.some((thread) => thread.id === state.activeThreadId));
    const nextActiveWorkspace = state.activeWorkspaceId === workspaceId ? target.id : state.activeWorkspaceId;
    const nextActiveThread = activeThreadMoved ? (nextThreadForWorkspace(threads, target.id)?.id || null) : state.activeThreadId;
    set({ workspaces: remaining, folders, threads, activeWorkspaceId: nextActiveWorkspace, activeThreadId: nextActiveThread });
    rememberActiveWorkspace(nextActiveWorkspace);
    await persistNow(async () => {
      await db.transaction('rw', db.workspaces, db.folders, db.threads, async () => {
        for (const thread of moved) await db.threads.put(thread);
        for (const folder of foldersToDelete) await db.folders.delete(folder.id);
        await db.workspaces.delete(workspaceId);
      });
    });
    if (activeThreadMoved) writeHash(nextActiveThread ? '#/t/' + nextActiveThread : '#/');
  },

  createFolder: async (projectId, name) => {
    const clean = name.trim();
    if (!clean) throw new Error('Folder name is required.');
    if (!get().projects.some((project) => project.id === projectId)) throw new Error('Project not found.');
    const now = Date.now();
    const folder: Folder = { id: uid('f'), workspaceId: DEFAULT_WORKSPACE_ID, projectId, name: clean, createdAt: now, updatedAt: now };
    set((state) => ({ folders: [...state.folders, folder] }));
    await persistNow(() => dbSaveFolder(folder));
    return folder;
  },

  updateFolder: async (folderId, patch) => {
    const current = get().folders.find((folder) => folder.id === folderId);
    if (!current) return;
    const name = (patch.name ?? current.name).trim();
    if (!name) return;
    const next: Folder = { ...current, ...patch, name, updatedAt: Date.now() };
    set((state) => ({ folders: state.folders.map((folder) => folder.id === folderId ? next : folder) }));
    await persistNow(() => dbSaveFolder(next));
  },

  deleteFolder: async (folderId) => {
    const state = get();
    if (!state.folders.some((folder) => folder.id === folderId)) return;
    const changed: Thread[] = [];
    const threads = state.threads.map((thread) => {
      if (thread.folderId !== folderId) return thread;
      const next = { ...thread, folderId: null };
      changed.push(next);
      return next;
    });
    set({ folders: state.folders.filter((folder) => folder.id !== folderId), threads });
    await persistNow(async () => {
      for (const thread of changed) await db.threads.put(thread);
      await db.folders.delete(folderId);
    });
  },

  moveThread: async (threadId, workspaceId, folderId) => {
    const state = get();
    const thread = state.threads.find((item) => item.id === threadId);
    if (!thread || thread.temporary) return;
    const folder = folderId ? state.folders.find((item) => item.id === folderId) : null;
    const next: Thread = { ...thread, workspaceId: DEFAULT_WORKSPACE_ID, projectId: folder?.projectId || thread.projectId || DEFAULT_PROJECT_ID, folderId: folder?.id || null, updatedAt: Date.now() };
    set({ threads: state.threads.map((item) => item.id === threadId ? next : item) });
    await persistNow(() => saveThread(next));
  },

  openArtifact: (artifactId) => {
    if (!get().artifacts.some((artifact) => artifact.id === artifactId)) return;
    set({ activeArtifactId: artifactId, artifactPanelOpen: true, sidebarOpen: false, paletteOpen: false });
  },

  closeArtifactPanel: () => set({ artifactPanelOpen: false }),

  createArtifactFromCode: async (threadId, nodeId, language, content, title) => {
    const state = get();
    const thread = state.threads.find((item) => item.id === threadId);
    if (!thread) return null;
    const cleanLanguage = language.trim().toLowerCase() || 'text';
    const kind = artifactKindFor(cleanLanguage);
    const now = Date.now();
    const artifact: Artifact = {
      id: uid('art'), threadId, sourceNodeId: nodeId, kind, language: cleanLanguage,
      title: title?.trim() || defaultArtifactTitle(kind, cleanLanguage), createdAt: now, updatedAt: now,
    };
    const version: ArtifactVersion = { id: uid('av'), artifactId: artifact.id, version: 1, content, origin: 'created', createdAt: now };
    set((current) => ({
      artifacts: [...current.artifacts, artifact],
      artifactVersions: { ...current.artifactVersions, [artifact.id]: [version] },
      activeArtifactId: artifact.id, artifactPanelOpen: true, sidebarOpen: false,
    }));
    if (!thread.temporary) {
      await persistNow(async () => {
        await saveArtifact(artifact);
        await dbSaveArtifactVersion(version);
      });
    }
    return artifact;
  },

  updateArtifactTitle: async (artifactId, title) => {
    const state = get();
    const artifact = state.artifacts.find((item) => item.id === artifactId);
    if (!artifact) return;
    const next: Artifact = { ...artifact, title: title.trim().slice(0, 160) || artifact.title, updatedAt: Date.now() };
    set((current) => ({ artifacts: current.artifacts.map((item) => item.id === artifactId ? next : item) }));
    if (!isTemporaryThread(artifact.threadId)) await persistNow(() => saveArtifact(next));
  },

  ensureArtifactVersions: async (artifactId) => {
    if (get().artifactVersions[artifactId]) return;
    const existing = artifactVersionLoads.get(artifactId);
    if (existing) return existing;
    const load = (async () => {
      set((state) => ({ artifactVersionsLoading: { ...state.artifactVersionsLoading, [artifactId]: true } }));
      try {
        const versions = await getArtifactVersions(artifactId);
        set((state) => ({
          artifactVersions: { ...state.artifactVersions, [artifactId]: versions },
          artifactVersionsLoading: { ...state.artifactVersionsLoading, [artifactId]: false },
        }));
      } catch {
        set((state) => ({
          artifactVersions: { ...state.artifactVersions, [artifactId]: [] },
          artifactVersionsLoading: { ...state.artifactVersionsLoading, [artifactId]: false },
        }));
      } finally {
        artifactVersionLoads.delete(artifactId);
      }
    })();
    artifactVersionLoads.set(artifactId, load);
    return load;
  },

  saveArtifactContent: async (artifactId, content, origin = 'edited') => {
    await get().ensureArtifactVersions(artifactId);
    const state = get();
    const artifact = state.artifacts.find((item) => item.id === artifactId);
    if (!artifact) return null;
    const versions = state.artifactVersions[artifactId] || [];
    const version: ArtifactVersion = {
      id: uid('av'), artifactId, version: Math.max(0, ...versions.map((item) => item.version)) + 1,
      content, origin, createdAt: Date.now(),
    };
    const nextArtifact: Artifact = { ...artifact, updatedAt: version.createdAt };
    set((current) => ({
      artifacts: current.artifacts.map((item) => item.id === artifactId ? nextArtifact : item),
      artifactVersions: { ...current.artifactVersions, [artifactId]: [...versions, version] },
    }));
    if (!isTemporaryThread(artifact.threadId)) {
      await persistNow(async () => {
        await dbSaveArtifactVersion(version);
        await saveArtifact(nextArtifact);
      });
    }
    return version;
  },

  restoreArtifactVersion: async (artifactId, versionId) => {
    await get().ensureArtifactVersions(artifactId);
    const version = (get().artifactVersions[artifactId] || []).find((item) => item.id === versionId);
    if (!version) return null;
    return get().saveArtifactContent(artifactId, version.content, 'restored');
  },

  deleteArtifact: async (artifactId) => {
    const state = get();
    const artifact = state.artifacts.find((item) => item.id === artifactId);
    if (!artifact) return;
    const versions = { ...state.artifactVersions };
    delete versions[artifactId];
    set({
      artifacts: state.artifacts.filter((item) => item.id !== artifactId), artifactVersions: versions,
      activeArtifactId: state.activeArtifactId === artifactId ? null : state.activeArtifactId,
      artifactPanelOpen: state.activeArtifactId === artifactId ? false : state.artifactPanelOpen,
      pendingArtifactRevision: state.pendingArtifactRevision?.artifactId === artifactId ? null : state.pendingArtifactRevision,
    });
    if (!isTemporaryThread(artifact.threadId)) await persistNow(() => deleteArtifactCascade(artifactId));
  },

  startArtifactRevision: async (artifactId, instruction) => {
    await get().ensureArtifactVersions(artifactId);
    const state = get();
    const artifact = state.artifacts.find((item) => item.id === artifactId);
    const thread = artifact ? state.threads.find((item) => item.id === artifact.threadId) : null;
    const versions = state.artifactVersions[artifactId] || [];
    const latest = [...versions].sort((a, b) => b.version - a.version)[0];
    if (!artifact || !thread || !latest || !instruction.trim()) return false;
    const fence = '`'.repeat(Math.max(3, longestBacktickRun(latest.content) + 1));
    const safeLanguage = artifact.language.replace(/[^A-Za-z0-9+#._-]/g, '').slice(0, 40) || 'text';
    const draft = fence + safeLanguage + '\n' + latest.content + '\n' + fence + '\n\n' + instruction.trim();
    get().setDraft(thread.id, draft);
    set({ pendingArtifactRevision: { artifactId, threadId: thread.id, since: Date.now() }, artifactPanelOpen: false });
    return true;
  },

  acceptArtifactRevision: async (artifactId, content) => {
    const version = await get().saveArtifactContent(artifactId, content, 'model');
    set({ pendingArtifactRevision: null });
    return version;
  },

  dismissArtifactRevision: () => set({ pendingArtifactRevision: null }),

  openShareDialog: (threadId) => {
    if (get().threads.some((thread) => thread.id === threadId)) set({ shareDialogThreadId: threadId, sidebarOpen: false, paletteOpen: false });
  },

  closeShareDialog: () => set({ shareDialogThreadId: null }),

  leaveShare: () => {
    set({ view: 'workspace', activeThreadId: null, activeProjectId: null, compareView: null, shareFragment: null, artifactPanelOpen: false, activeArtifactId: null, sidebarOpen: false, paletteOpen: false });
    replaceHash('#/');
  },

  saveSharedCopy: async (payload) => {
    const state = get();
    const workspaceId = state.activeWorkspaceId || state.workspaces[0]?.id || DEFAULT_WORKSPACE_ID;
    const now = Date.now();
    const threadId = uid('t');
    const thread = makeThread({
      id: threadId, title: (payload.title.trim() || 'Shared conversation').slice(0, 104) + ' (shared copy)',
      workspaceId, folderId: null, projectId: null, titleState: 'user', createdAt: now, updatedAt: now,
    }, null);
    let parentId: string | null = null;
    const nodes: MessageNode[] = payload.messages.map((message, index) => {
      const node: MessageNode = {
        id: uid('n'), threadId, parentId, role: message.role, text: message.text,
        ...(message.reasoning ? { reasoning: message.reasoning } : {}), attachments: [], status: 'complete',
        createdAt: now + index, updatedAt: now + index,
        ...(message.modelId ? { model: { profileKey: '', connectionId: '', modelId: message.modelId, protocol: 'openai' as const, connectionName: 'Shared' } } : {}),
      };
      parentId = node.id;
      return node;
    });
    const artifacts: Artifact[] = [];
    const versions: ArtifactVersion[] = [];
    const versionMap: Record<string, ArtifactVersion[]> = {};
    for (const item of payload.artifacts || []) {
      const artifact: Artifact = {
        id: uid('art'), threadId, kind: item.kind, language: item.language, title: item.title || 'Shared artifact',
        createdAt: now, updatedAt: now,
      };
      const version: ArtifactVersion = { id: uid('av'), artifactId: artifact.id, version: 1, content: item.content, origin: 'created', createdAt: now };
      artifacts.push(artifact);
      versions.push(version);
      versionMap[artifact.id] = [version];
    }
    const activeLeafId = nodes[nodes.length - 1]?.id || null;
    const savedThread: Thread = { ...thread, activeLeafId };
    set({
      threads: [savedThread, ...state.threads], nodes: { ...state.nodes, ...Object.fromEntries(nodes.map((node) => [node.id, node])) },
      artifacts: [...state.artifacts, ...artifacts], artifactVersions: { ...state.artifactVersions, ...versionMap },
      activeThreadId: threadId, activeWorkspaceId: workspaceId, activeProjectId: null, view: 'workspace',
      compareView: null, shareFragment: null, sidebarOpen: false, artifactPanelOpen: false, activeArtifactId: null,
    });
    await persistNow(async () => {
      await db.transaction('rw', db.threads, db.nodes, db.artifacts, db.artifactVersions, async () => {
        await saveThread(savedThread);
        if (nodes.length) await saveNodes(nodes);
        for (const artifact of artifacts) await saveArtifact(artifact);
        for (const version of versions) await dbSaveArtifactVersion(version);
      });
    });
    replaceHash('#/t/' + threadId);
    return threadId;
  },

  reloadFromStorage: async () => {
    try {
      const snapshot = await loadDatabaseSnapshot();
      const secrets = await loadAllSecrets(snapshot.connections);
      const githubConfig = loadGitHubConfig();
      const githubToken = await loadGitHubToken(githubConfig);
      const normalized = normalizeSnapshot(snapshot);
      const data = normalized.data;
      if (normalized.structureChanged) { try { await persistProjectStructure(data); } catch { /* the migration is retried on the next boot */ } }
      const stored = storedActiveWorkspaceId();
      const activeWorkspaceId = stored && data.workspaces.some((workspace) => workspace.id === stored) ? stored : data.workspaces[0]?.id || DEFAULT_WORKSPACE_ID;
      const candidate = nextThreadForWorkspace(data.threads, activeWorkspaceId);
      rememberActiveWorkspace(activeWorkspaceId);
      set({
        ...data, secrets, githubConfig, githubToken, skills: [], skillsLoaded: false, skillsLoading: false, skillsError: null,
        storageMode: 'idb', storageWarning: null, ready: true,
        activeThreadId: candidate?.id || null, activeWorkspaceId, activeProjectId: candidate?.projectId || DEFAULT_PROJECT_ID, view: 'workspace', compareView: null,
        artifactVersions: {}, artifactVersionsLoading: {}, artifactPanelOpen: false, activeArtifactId: null,
        pendingArtifactRevision: null, shareDialogThreadId: null, shareFragment: null,
        workspaceEditor: { open: false, workspaceId: null },
        modelLoading: {}, modelErrors: {}, toasts: [],
      });
      writeHash(candidate ? '#/t/' + candidate.id : '#/');
    } catch {
      set({ storageMode: 'memory', storageWarning: 'Could not reload saved data. Changes stay in memory only.' });
    }
  },

  eraseEverything: async () => {
    clearPersistenceTimers();
    const ui = defaultUiSettings();
    const now = Date.now();
    const defaultWorkspace: Workspace = { id: DEFAULT_WORKSPACE_ID, name: DEFAULT_WORKSPACE_NAME, instructions: '', defaultModelKey: null, skillSlugs: [], createdAt: now, updatedAt: now };
    const defaultProject = makeDefaultProject(now);
    set({
      threads: [], nodes: {}, references: [], prompts: [], workspaces: [defaultWorkspace], folders: [],
      projects: [defaultProject], artifacts: [], artifactVersions: {}, artifactVersionsLoading: {},
      connections: [], models: {}, modelCache: {},
      modelLoading: {}, modelErrors: {}, secrets: {}, ui, activeThreadId: null, activeWorkspaceId: DEFAULT_WORKSPACE_ID, activeProjectId: DEFAULT_PROJECT_ID, view: 'workspace',
      artifactPanelOpen: false, activeArtifactId: null, pendingArtifactRevision: null, shareDialogThreadId: null, shareFragment: null,
      githubConfig: defaultGitHubConfig(), githubToken: '', skills: [], skillsLoaded: false, skillsLoading: false, skillsError: null,
      compareMode: { enabled: false, modelKeys: [] }, compareView: null, inspectorOpen: true,
      sidebarOpen: false, modelPickerOpen: false, connectionEditor: { open: false, connectionId: null },
      workspaceEditor: { open: false, workspaceId: null },
      paletteOpen: false, shortcutsOpen: false, settingsSection: 'connections', toasts: [],
    });
    abortAllRuns();
    let clearFailed = false;
    try { await clearAllData(); } catch { clearFailed = true; }
    try {
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.filter((key) => key.startsWith('folio-shell-')).map((key) => caches.delete(key)));
      }
    } catch { /* cache cleanup is best effort */ }
    clearSessionSecrets();
    clearGitHubConfig();
    await clearStoredGitHubToken();
    try { await dbSaveWorkspace(defaultWorkspace); } catch { /* the normalizer recreates it on next boot */ }
    try { await dbSaveProject(defaultProject); } catch { /* the normalizer recreates it on next boot */ }
    rememberActiveWorkspace(DEFAULT_WORKSPACE_ID);
    clearAttachmentCache();
    try { localStorage.removeItem(UI_KEY); } catch { /* ignore */ }
    saveUiSettings(ui);
    applyUiToDocument(ui);
    set({
      ui,
      storageWarning: clearFailed
        ? 'Erase could not clear all browser storage. Close other tabs and try again.'
        : (get().storageMode === 'memory' ? get().storageWarning : null),
    });
    writeHash('#/');
  },
}));

// Convenience selectors used by a few components.
export function getActiveThread(state: AppState): Thread | null {
  return state.activeThreadId ? state.threads.find((thread) => thread.id === state.activeThreadId) || null : null;
}

export function getThreadNodes(state: AppState, threadId: string | null): MessageNode[] {
  if (!threadId) return [];
  return Object.values(state.nodes).filter((node) => node.threadId === threadId);
}
