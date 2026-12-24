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
  /** Undefined means the endpoint did not say; Folio tries tools and falls back if rejected. */
  tools?: boolean;
}

export interface ModelProfile {
  key: string;
  connectionId: string;
  modelId: string;
  contextWindow?: number;
  maxOutput?: number;
  vision?: boolean;
  reasoning?: boolean;
  tools?: boolean;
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

export type WebSearchStatus = 'searching' | 'used' | 'empty' | 'failed' | 'omitted';

export interface WebSource {
  title: string;
  url: string;
  snippet: string;
  source?: string;
}

export interface WebSearchSnapshot {
  status: WebSearchStatus;
  query: string;
  searchedAt: number;
  sources: WebSource[];
  error?: string;
}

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
  /** One snapshot from the manual-search version. Kept for existing data and backups. */
  webSearch?: WebSearchSnapshot;
  /** Model-requested searches made while producing this reply. */
  webSearches?: WebSearchSnapshot[];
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
  projectId?: string | null;
  /** Memory-only: never written to IndexedDB, backups, search, or artifacts. */
  temporary?: boolean;
  /** Absent means on, so Web works without setup. */
  webSearchEnabled?: boolean;
}

export interface Project {
  id: string;
  name: string;
  accent?: string;
  instructions: string;
  defaultModelKey: string | null;
  skillSlugs?: string[];
  createdAt: number;
  updatedAt: number;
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
  projectId: string;
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface Reference {
  id: string;
  threadId?: string;
  projectId?: string;
  title: string;
  text: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export type ArtifactKind = 'html' | 'svg' | 'markdown' | 'code';
export type ArtifactOrigin = 'created' | 'edited' | 'restored' | 'model';

export interface Artifact {
  id: string;
  threadId: string;
  sourceNodeId?: string;
  kind: ArtifactKind;
  language: string;
  title: string;
  createdAt: number;
  updatedAt: number;
}

export interface ArtifactVersion {
  id: string;
  artifactId: string;
  version: number;
  content: string;
  origin: ArtifactOrigin;
  createdAt: number;
}

export interface ShareMessage {
  role: MessageRole;
  text: string;
  modelId?: string;
  reasoning?: string;
  attachmentsOmitted?: boolean;
}

export interface ShareArtifact {
  kind: ArtifactKind;
  language: string;
  title: string;
  content: string;
}

export interface SharePayload {
  v: 1;
  title: string;
  createdAt: string;
  messages: ShareMessage[];
  artifacts?: ShareArtifact[];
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
  reduceTransparency: boolean;
}

export interface CompareView {
  threadId: string;
  parentId: string;
  groupId: string;
}

export type AppView = 'workspace' | 'settings' | 'share';

export interface BackupFile {
  app: 'folio';
  version: number;
  exportedAt: string;
  threads: Thread[];
  nodes: MessageNode[];
  references: Reference[];
  projects?: Project[];
  prompts: Prompt[];
  connections: Connection[];
  models: ModelProfile[];
  attachments?: Array<Attachment & { dataBase64?: string }>;
  secrets?: Record<string, SecretRecord>;
  artifacts?: Artifact[];
  artifactVersions?: ArtifactVersion[];
}
