import { create } from 'zustand';
import type {
  AppView, CompareView, Connection, GenerationSettings, MessageNode, ModelInfo, ModelProfile,
  Folder, GitHubConfig, LoadedSkill, Prompt, Reference, SecretRecord, SkillDraft, Thread, UiSettings, Workspace,
} from '../types';
import { ACTIVE_WORKSPACE_KEY, DEFAULT_WORKSPACE_ID, DEFAULT_WORKSPACE_NAME, UI_KEY, defaultGeneration, defaultUiSettings } from '../lib/constants';
import { modelProfileKey, uid } from '../lib/id';
import { titleFromText } from '../lib/text';
import {
  clearAllData, db, deleteConnectionRow, deletePrompt as dbDeletePrompt, deleteReference as dbDeleteReference,
  deleteThreadCascade, loadDatabaseSnapshot, saveConnection as dbSaveConnection, saveModelCache,
  saveModelProfile, saveNode, saveNodes, savePrompt as dbSavePrompt, saveReference, saveThread,
  saveWorkspace as dbSaveWorkspace, saveFolder as dbSaveFolder,
} from '../lib/storage/db';
import { clearSessionSecrets, loadAllSecrets, removeSecret, saveSecret, secretIsEmpty } from '../lib/storage/secrets';
import { getAdapter } from '../lib/providers';
import { clearAttachmentCache } from '../lib/storage/attachmentCache';
import { abortAllRuns, abortThreadRuns } from '../lib/chat/runRegistry';
import { getChildren, getPath, latestDescendant } from '../lib/chat/tree';
import { deleteSkill as deleteGitHubSkill, githubErrorMessage, listSkills as listGitHubSkills, normalizeSkillsPath, saveSkill as saveGitHubSkill } from '../lib/skills/github';
import { clearGitHubConfig, clearGitHubToken as clearStoredGitHubToken, defaultGitHubConfig, loadGitHubConfig, loadGitHubToken, saveGitHubConfig, saveGitHubToken } from '../lib/storage/github';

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
    .filter((thread) => !thread.archived && (thread.workspaceId || DEFAULT_WORKSPACE_ID) === workspaceId)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0] || null;
}

type HashInfo = { kind: 'settings' } | { kind: 'thread'; id: string } | { kind: 'empty' } | { kind: 'none' };

function parseHash(): HashInfo {
  if (typeof window === 'undefined') return { kind: 'none' };
  const hash = window.location.hash || '';
  if (hash === '#/settings') return { kind: 'settings' };
  if (hash === '#/' || hash === '#/new') return { kind: 'empty' };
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

function scheduleThreadSave(threadId: string, delay = 450): void {
  const existing = threadSaveTimers.get(threadId);
  if (existing) clearTimeout(existing);
  threadSaveTimers.set(threadId, setTimeout(() => {
    threadSaveTimers.delete(threadId);
    const thread = useApp.getState().threads.find((item) => item.id === threadId);
    if (thread) void persistNow(() => saveThread(thread));
  }, delay));
}

function scheduleNodeSave(nodeId: string, delay = 350): void {
  const existing = nodeSaveTimers.get(nodeId);
  if (existing) clearTimeout(existing);
  nodeSaveTimers.set(nodeId, setTimeout(() => {
    nodeSaveTimers.delete(nodeId);
    const node = useApp.getState().nodes[nodeId];
    if (node) void persistNow(() => saveNode(node));
  }, delay));
}

interface NormalizedSnapshot {
  threads: Thread[];
  nodes: Record<string, MessageNode>;
  references: Reference[];
  prompts: Prompt[];
  workspaces: Workspace[];
  folders: Folder[];
  connections: Connection[];
  models: Record<string, ModelProfile>;
  modelCache: Record<string, ModelInfo[]>;
}

function normalizeSnapshot(snapshot: Awaited<ReturnType<typeof loadDatabaseSnapshot>>): { data: NormalizedSnapshot; repaired: MessageNode[] } {
  const nodes: Record<string, MessageNode> = {};
  const repaired: MessageNode[] = [];
  for (const node of snapshot.nodes) {
    if (node.status === 'streaming') {
      const fixed: MessageNode = { ...node, status: 'error', error: 'This reply was interrupted when the page reloaded. Retry to continue.', updatedAt: Date.now() };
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
  const workspaceIds = new Set(workspaces.map((workspace) => workspace.id));
  const fallbackWorkspace = workspaces.find((workspace) => workspace.id === DEFAULT_WORKSPACE_ID) || workspaces[0];
  const folders = (snapshot.folders || []).filter((folder) => workspaceIds.has(folder.workspaceId));
  const folderById = new Map(folders.map((folder) => [folder.id, folder]));
  const threads = snapshot.threads.map((thread) => {
    let normalized: Thread = thread.titleState === 'generating' ? { ...thread, titleState: 'failed' } : thread;
    const workspaceId = normalized.workspaceId && workspaceIds.has(normalized.workspaceId) ? normalized.workspaceId : fallbackWorkspace.id;
    const folderId = normalized.folderId && folderById.get(normalized.folderId)?.workspaceId === workspaceId ? normalized.folderId : null;
    normalized = { ...normalized, workspaceId, folderId };
    const threadNodes = Object.values(nodes).filter((node) => node.threadId === thread.id);
    if (threadNodes.length === 0) return { ...normalized, activeLeafId: null };
    const leafExists = thread.activeLeafId && nodes[thread.activeLeafId] && nodes[thread.activeLeafId].threadId === thread.id;
    if (leafExists) return normalized;
    const latest = [...threadNodes].sort((a, b) => b.createdAt - a.createdAt)[0];
    return { ...normalized, activeLeafId: latest ? latest.id : null };
  });
  const models: Record<string, ModelProfile> = {};
  for (const model of snapshot.models) models[model.key] = model;
  const modelCache: Record<string, ModelInfo[]> = {};
  for (const cache of snapshot.modelCache) modelCache[cache.connectionId] = cache.models;
  return {
    data: { threads, nodes, references: snapshot.references, prompts: snapshot.prompts, workspaces, folders, connections: snapshot.connections, models, modelCache },
    repaired,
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
  selectWorkspace: (workspaceId: string) => void;
  createWorkspace: (initial?: Partial<Workspace>) => Promise<Workspace>;
  updateWorkspace: (workspaceId: string, patch: Partial<Workspace>) => Promise<void>;
  deleteWorkspace: (workspaceId: string) => Promise<void>;
  createFolder: (workspaceId: string, name: string) => Promise<Folder>;
  updateFolder: (folderId: string, patch: Partial<Folder>) => Promise<void>;
  deleteFolder: (folderId: string) => Promise<void>;
  moveThread: (threadId: string, workspaceId: string, folderId: string | null) => Promise<void>;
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
          if (!snapshot.workspaces?.length) {
            try { await dbSaveWorkspace(data.workspaces[0]); } catch { repairFailed = true; }
          }
          const info = parseHash();
          let activeThreadId: string | null = null;
          const storedWorkspaceId = storedActiveWorkspaceId();
          let activeWorkspaceId = storedWorkspaceId && data.workspaces.some((workspace) => workspace.id === storedWorkspaceId) ? storedWorkspaceId : data.workspaces[0]?.id || DEFAULT_WORKSPACE_ID;
          let view: AppView = 'workspace';
          if (info.kind === 'settings') {
            view = 'settings';
          } else if (info.kind === 'thread') {
            activeThreadId = data.threads.some((thread) => thread.id === info.id) ? info.id : null;
            const thread = activeThreadId ? data.threads.find((item) => item.id === activeThreadId) : null;
            if (thread?.workspaceId) activeWorkspaceId = thread.workspaceId;
          } else if (info.kind === 'empty') {
            activeThreadId = null;
          } else {
            activeThreadId = nextThreadForWorkspace(data.threads, activeWorkspaceId)?.id || null;
            if (activeThreadId) replaceHash('#/t/' + activeThreadId);
          }
          rememberActiveWorkspace(activeWorkspaceId);
          set({
            ready: true,
            storageMode: repairFailed ? 'memory' : 'idb',
            storageWarning: repairFailed ? 'Interrupted replies could not be saved back to storage. New changes will stay in memory only.' : null,
            ...data, secrets, activeThreadId, activeWorkspaceId, view,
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
    if (info.kind === 'settings') { set({ view: 'settings' }); return; }
    if (info.kind === 'thread') {
      const thread = get().threads.find((item) => item.id === info.id);
      if (thread) {
        const workspaceId = thread.workspaceId || DEFAULT_WORKSPACE_ID;
        rememberActiveWorkspace(workspaceId);
        set({ activeThreadId: info.id, activeWorkspaceId: workspaceId, view: 'workspace', compareView: null, sidebarOpen: false });
      }
      else { set({ activeThreadId: null, view: 'workspace' }); replaceHash('#/'); }
      return;
    }
    if (info.kind === 'empty') set({ activeThreadId: null, view: 'workspace', compareView: null });
  },

  openThread: (id) => {
    const thread = get().threads.find((item) => item.id === id);
    if (!thread) return;
    const activeWorkspaceId = thread.workspaceId || DEFAULT_WORKSPACE_ID;
    rememberActiveWorkspace(activeWorkspaceId);
    set({ activeThreadId: id, activeWorkspaceId, view: 'workspace', compareView: null, sidebarOpen: false, paletteOpen: false });
    writeHash('#/t/' + id);
  },

  newThread: () => {
    set({ activeThreadId: null, view: 'workspace', compareView: null, sidebarOpen: false, compareMode: { enabled: false, modelKeys: [] } });
    writeHash('#/');
  },

  openSettings: (section = 'connections') => {
    set({ view: 'settings', settingsSection: section, sidebarOpen: false });
    writeHash('#/settings');
  },

  closeSettings: () => {
    const id = get().activeThreadId;
    set({ view: 'workspace' });
    writeHash(id ? '#/t/' + id : '#/');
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
        if (thread.currentModelKey === null) await persistNow(() => saveThread(thread));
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
    for (const thread of threads) if (thread.currentModelKey === null) await persistNow(() => saveThread(thread));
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
        vision: source?.vision, reasoning: source?.reasoning,
      };
      changed = true;
    } else if (source) {
      const next = { ...profile };
      if (next.contextWindow === undefined && source.contextWindow !== undefined) { next.contextWindow = source.contextWindow; changed = true; }
      if (next.maxOutput === undefined && source.maxOutput !== undefined) { next.maxOutput = source.maxOutput; changed = true; }
      if (next.vision === undefined && source.vision !== undefined) { next.vision = source.vision; changed = true; }
      if (next.reasoning === undefined && source.reasoning !== undefined) { next.reasoning = source.reasoning; changed = true; }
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
      if (thread) await persistNow(() => saveThread(thread));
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
    const workspace = (initial.workspaceId ? state.workspaces.find((item) => item.id === initial.workspaceId) : null)
      || state.workspaces.find((item) => item.id === state.activeWorkspaceId) || state.workspaces[0] || null;
    const workspaceId = workspace?.id || initial.workspaceId || DEFAULT_WORKSPACE_ID;
    const workspaceModelKey = workspace?.defaultModelKey && state.models[workspace.defaultModelKey] ? workspace.defaultModelKey : null;
    const modelKey = initial.currentModelKey !== undefined ? initial.currentModelKey : (workspaceModelKey ?? state.ui.lastModelKey);
    const thread = makeThread({ ...initial, workspaceId, folderId: initial.folderId ?? null }, modelKey);
    rememberActiveWorkspace(workspaceId);
    set((state) => ({
      threads: [thread, ...state.threads], activeThreadId: thread.id, activeWorkspaceId: workspaceId, view: 'workspace',
      compareView: null, sidebarOpen: false,
    }));
    await persistNow(() => saveThread(thread));
    writeHash('#/t/' + thread.id);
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
    if (updated) await persistNow(() => saveThread(updated as Thread));
  },

  renameThread: async (threadId, title) => {
    const clean = title.trim().slice(0, 120) || 'New thread';
    const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, title: clean, titleState: 'user' as const, updatedAt: Date.now() } : thread);
    set({ threads });
    const thread = threads.find((item) => item.id === threadId);
    if (thread) await persistNow(() => saveThread(thread));
  },

  beginTitleGeneration: async (threadId) => {
    const existing = get().threads.find((thread) => thread.id === threadId);
    if (!existing || existing.titleState !== 'heuristic') return false;
    const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, titleState: 'generating' as const } : thread);
    set({ threads });
    const thread = threads.find((item) => item.id === threadId);
    if (thread) await persistNow(() => saveThread(thread));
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
    if (thread) await persistNow(() => saveThread(thread));
    return true;
  },

  failTitleGeneration: async (threadId) => {
    const existing = get().threads.find((thread) => thread.id === threadId);
    if (!existing || existing.titleState !== 'generating') return;
    const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, titleState: 'failed' as const } : thread);
    set({ threads });
    const thread = threads.find((item) => item.id === threadId);
    if (thread) await persistNow(() => saveThread(thread));
  },

  togglePin: async (threadId) => {
    const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, pinned: !thread.pinned, updatedAt: Date.now() } : thread);
    set({ threads });
    const thread = threads.find((item) => item.id === threadId);
    if (thread) await persistNow(() => saveThread(thread));
  },

  toggleArchive: async (threadId) => {
    const threads = get().threads.map((thread) => thread.id === threadId ? { ...thread, archived: !thread.archived, updatedAt: Date.now() } : thread);
    set({ threads });
    const thread = threads.find((item) => item.id === threadId);
    if (thread) await persistNow(() => saveThread(thread));
    if (thread?.archived && get().activeThreadId === threadId) {
      const next = nextThreadForWorkspace(threads, thread.workspaceId || get().activeWorkspaceId || DEFAULT_WORKSPACE_ID);
      set({ activeThreadId: next?.id || null, view: 'workspace', compareView: null });
      writeHash(next ? '#/t/' + next.id : '#/');
    }
  },

  deleteThread: async (threadId) => {
    const wasActive = get().activeThreadId === threadId;
    const removedNodes = Object.values(get().nodes).filter((node) => node.threadId === threadId);
    const threads = get().threads.filter((thread) => thread.id !== threadId);
    const nodes = Object.fromEntries(Object.entries(get().nodes).filter(([, node]) => node.threadId !== threadId));
    const references = get().references.filter((reference) => reference.threadId !== threadId);
    const threadTimer = threadSaveTimers.get(threadId);
    if (threadTimer) { clearTimeout(threadTimer); threadSaveTimers.delete(threadId); }
    for (const node of removedNodes) {
      const timer = nodeSaveTimers.get(node.id);
      if (timer) { clearTimeout(timer); nodeSaveTimers.delete(node.id); }
    }
    set({ threads, nodes, references, compareView: get().compareView?.threadId === threadId ? null : get().compareView });
    abortThreadRuns(threadId);
    await persistNow(() => deleteThreadCascade(threadId));
    if (wasActive) {
      const next = nextThreadForWorkspace(threads, get().activeWorkspaceId || DEFAULT_WORKSPACE_ID);
      set({ activeThreadId: next?.id || null });
      writeHash(next ? '#/t/' + next.id : '#/');
    }
  },

  forkThread: async (threadId) => {
    const source = get().threads.find((thread) => thread.id === threadId);
    if (!source) return;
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
      references: [...state.references, ...refs], activeThreadId: newThreadId, activeWorkspaceId, view: 'workspace', compareView: null,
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
    if (thread) await persistNow(() => saveThread(thread));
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
    await persistNow(async () => {
      if (nodes.length) await saveNodes(nodes);
      if (thread) await saveThread(thread);
    });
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
    if (node) await persistNow(() => saveNode(node));
  },

  addReference: async (threadId, title, text) => {
    const now = Date.now();
    const reference: Reference = {
      id: uid('r'), threadId, title: title.trim() || 'Reference', text, enabled: true, createdAt: now, updatedAt: now,
    };
    set((state) => ({ references: [...state.references, reference] }));
    await persistNow(() => saveReference(reference));
    return reference;
  },

  updateReference: async (id, patch) => {
    let updated: Reference | undefined;
    const references = get().references.map((reference) => {
      if (reference.id !== id) return reference;
      updated = { ...reference, ...patch, id: reference.id, threadId: reference.threadId, updatedAt: Date.now() };
      return updated;
    });
    set({ references });
    if (updated) await persistNow(() => saveReference(updated as Reference));
  },

  deleteReference: async (id) => {
    set((state) => ({ references: state.references.filter((reference) => reference.id !== id) }));
    await persistNow(() => dbDeleteReference(id));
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
      for (const thread of changed) await persistNow(() => saveThread(thread));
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
    if (updated) await persistNow(() => saveThread(updated));
  },

  selectWorkspace: (workspaceId) => {
    const state = get();
    if (!state.workspaces.some((workspace) => workspace.id === workspaceId)) return;
    const next = nextThreadForWorkspace(state.threads, workspaceId);
    rememberActiveWorkspace(workspaceId);
    set({
      activeWorkspaceId: workspaceId, activeThreadId: next?.id || null, view: 'workspace',
      compareView: null, compareMode: { enabled: false, modelKeys: [] }, sidebarOpen: false, paletteOpen: false,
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
    const state = get();
    if (state.workspaces.length <= 1) return;
    const workspace = state.workspaces.find((item) => item.id === workspaceId);
    if (!workspace) return;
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

  createFolder: async (workspaceId, name) => {
    const clean = name.trim();
    if (!clean) throw new Error('Folder name is required.');
    if (!get().workspaces.some((workspace) => workspace.id === workspaceId)) throw new Error('Workspace not found.');
    const now = Date.now();
    const folder: Folder = { id: uid('f'), workspaceId, name: clean, createdAt: now, updatedAt: now };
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
    if (!thread || !state.workspaces.some((workspace) => workspace.id === workspaceId)) return;
    const folder = folderId ? state.folders.find((item) => item.id === folderId && item.workspaceId === workspaceId) : null;
    const next: Thread = { ...thread, workspaceId, folderId: folder?.id || null, updatedAt: Date.now() };
    set({ threads: state.threads.map((item) => item.id === threadId ? next : item) });
    if (state.activeThreadId === threadId && state.activeWorkspaceId !== workspaceId) {
      rememberActiveWorkspace(workspaceId);
      set({ activeWorkspaceId: workspaceId });
    }
    await persistNow(() => saveThread(next));
  },

  reloadFromStorage: async () => {
    try {
      const snapshot = await loadDatabaseSnapshot();
      const secrets = await loadAllSecrets(snapshot.connections);
      const githubConfig = loadGitHubConfig();
      const githubToken = await loadGitHubToken(githubConfig);
      const normalized = normalizeSnapshot(snapshot);
      const data = normalized.data;
      if (!snapshot.workspaces?.length) { try { await dbSaveWorkspace(data.workspaces[0]); } catch { /* the default workspace is recreated next time */ } }
      const stored = storedActiveWorkspaceId();
      const activeWorkspaceId = stored && data.workspaces.some((workspace) => workspace.id === stored) ? stored : data.workspaces[0]?.id || DEFAULT_WORKSPACE_ID;
      const candidate = nextThreadForWorkspace(data.threads, activeWorkspaceId);
      rememberActiveWorkspace(activeWorkspaceId);
      set({
        ...data, secrets, githubConfig, githubToken, skills: [], skillsLoaded: false, skillsLoading: false, skillsError: null,
        storageMode: 'idb', storageWarning: null, ready: true,
        activeThreadId: candidate?.id || null, activeWorkspaceId, view: 'workspace', compareView: null,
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
    set({
      threads: [], nodes: {}, references: [], prompts: [], workspaces: [defaultWorkspace], folders: [],
      connections: [], models: {}, modelCache: {},
      modelLoading: {}, modelErrors: {}, secrets: {}, ui, activeThreadId: null, activeWorkspaceId: DEFAULT_WORKSPACE_ID, view: 'workspace',
      githubConfig: defaultGitHubConfig(), githubToken: '', skills: [], skillsLoaded: false, skillsLoading: false, skillsError: null,
      compareMode: { enabled: false, modelKeys: [] }, compareView: null, inspectorOpen: true,
      sidebarOpen: false, modelPickerOpen: false, connectionEditor: { open: false, connectionId: null },
      workspaceEditor: { open: false, workspaceId: null },
      paletteOpen: false, shortcutsOpen: false, settingsSection: 'connections', toasts: [],
    });
    abortAllRuns();
    let clearFailed = false;
    try { await clearAllData(); } catch { clearFailed = true; }
    clearSessionSecrets();
    clearGitHubConfig();
    await clearStoredGitHubToken();
    try { await dbSaveWorkspace(defaultWorkspace); } catch { /* the normalizer recreates it on next boot */ }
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
