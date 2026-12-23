export type Protocol = 'openai' | 'anthropic' | 'gemini';
export type AuthKind = 'bearer' | 'x-api-key' | 'x-goog-api-key' | 'api-key' | 'custom' | 'none';

export interface Connection {
  id: string;
  name: string;
  protocol: Protocol;
  baseUrl: string;
  auth: AuthKind;
  authHeaderName: string;
  extraQuery: Record<string, string>;
  modelsPath: string;
  rememberKey: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SecretRecord {
  apiKey: string;
  headers: Record<string, string>;
}

export interface ModelInfo {
  id: string;
  name?: string;
  contextWindow?: number;
  maxOutput?: number;
  vision?: boolean;
  reasoning?: boolean;
}

export interface ModelProfile {
  key: string;
  connectionId: string;
  modelId: string;
  contextWindow?: number;
  maxOutput?: number;
  vision?: boolean;
  reasoning?: boolean;
  inputPrice?: number;
  outputPrice?: number;
  updatedAt: number;
}

export interface ModelCache {
  connectionId: string;
  models: ModelInfo[];
  fetchedAt: number;
}

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  estimated?: boolean;
}

export type ReasoningEffort = 'auto' | 'low' | 'medium' | 'high';

export interface GenerationSettings {
  temperature: number;
  topP: number;
  maxTokens?: number;
  reasoningEffort: ReasoningEffort;
  stream: boolean;
}

export interface ModelSnapshot {
  profileKey: string;
  connectionId: string;
  modelId: string;
  protocol: Protocol;
  connectionName: string;
}

export type NodeStatus = 'complete' | 'streaming' | 'error' | 'stopped';
export type MessageRole = 'user' | 'assistant';
export type TitleState = 'heuristic' | 'generating' | 'model' | 'user' | 'failed';

export interface MessageNode {
  id: string;
  threadId: string;
  parentId: string | null;
  role: MessageRole;
  text: string;
  reasoning?: string;
  attachments: string[];
  status: NodeStatus;
  error?: string;
  createdAt: number;
  updatedAt: number;
  model?: ModelSnapshot;
  usage?: Usage;
  finishReason?: string;
  compareGroupId?: string;
  settingsSnapshot?: GenerationSettings;
}

export interface Thread {
  id: string;
  title: string;
  titleState?: TitleState;
  createdAt: number;
  updatedAt: number;
  pinned: boolean;
  archived: boolean;
  activeLeafId: string | null;
  systemPrompt: string;
  currentModelKey: string | null;
  draft: string;
  generation: GenerationSettings;
  skillSlugs?: string[];
  workspaceId?: string;
  folderId?: string | null;
}

export interface Workspace {
  id: string;
  name: string;
  instructions: string;
  defaultModelKey: string | null;
  skillSlugs: string[];
  createdAt: number;
  updatedAt: number;
}

export interface Folder {
  id: string;
  workspaceId: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface Reference {
  id: string;
  threadId: string;
  title: string;
  text: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Prompt {
  id: string;
  title: string;
  body: string;
  createdAt: number;
  updatedAt: number;
}

export interface GitHubConfig {
  repo: string;
  branch: string;
  skillsPath: string;
  rememberToken: boolean;
}

export interface SkillDraft {
  slug: string;
  description: string;
  body: string;
  frontmatter?: Record<string, unknown>;
  sha?: string;
}

export interface LoadedSkill {
  slug: string;
  path: string;
  sha: string | null;
  htmlUrl?: string;
  name: string;
  description: string;
  body: string;
  frontmatter: Record<string, unknown>;
  error?: string;
  raw?: string;
}

export interface Attachment {
  id: string;
  kind: 'image' | 'text';
  name: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  createdAt: number;
  blob: Blob;
}

export interface AttachmentMeta {
  id: string;
  kind: 'image' | 'text';
  name: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
}

export interface UiSettings {
  theme: 'system' | 'light' | 'dark';
  textSize: 'comfortable' | 'large';
  sendOnEnter: boolean;
  lastModelKey: string | null;
}

export interface CompareView {
  threadId: string;
  parentId: string;
  groupId: string;
}

export type AppView = 'workspace' | 'settings';

export interface BackupFile {
  app: 'folio';
  version: number;
  exportedAt: string;
  threads: Thread[];
  nodes: MessageNode[];
  references: Reference[];
  prompts: Prompt[];
  connections: Connection[];
  models: ModelProfile[];
  attachments?: Array<Attachment & { dataBase64?: string }>;
  secrets?: Record<string, SecretRecord>;
}
