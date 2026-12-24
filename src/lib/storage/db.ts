import Dexie, { type Table } from 'dexie';
import { DB_NAME, DEFAULT_PROJECT_ID, DEFAULT_WORKSPACE_ID, DEFAULT_WORKSPACE_NAME } from '../constants';
import type {
  Artifact, ArtifactVersion, Attachment, Connection, Folder, MessageNode, ModelCache, ModelProfile, Project, Prompt, Reference, SecretRecord, Thread, Workspace,
} from '../../types';
import { forgetAttachment, getCachedAttachment, rememberAttachment } from './attachmentCache';

export interface StoredSecret extends SecretRecord { id: string }
export interface KeyValueRow { key: string; value: unknown }

export class FolioDB extends Dexie {
  threads!: Table<Thread, string>;
  nodes!: Table<MessageNode, string>;
  attachments!: Table<Attachment, string>;
  references!: Table<Reference, string>;
  prompts!: Table<Prompt, string>;
  workspaces!: Table<Workspace, string>;
  folders!: Table<Folder, string>;
  projects!: Table<Project, string>;
  artifacts!: Table<Artifact, string>;
  artifactVersions!: Table<ArtifactVersion, string>;
  connections!: Table<Connection, string>;
  models!: Table<ModelProfile, string>;
  modelCache!: Table<ModelCache, string>;
  secrets!: Table<StoredSecret, string>;
  kv!: Table<KeyValueRow, string>;

  constructor() {
    super(DB_NAME);
    this.version(1).stores({
      threads: 'id, updatedAt, pinned, archived',
      nodes: 'id, threadId, parentId, createdAt',
      attachments: 'id, createdAt',
      references: 'id, threadId',
      prompts: 'id, updatedAt',
      connections: 'id',
      models: 'key, connectionId',
      modelCache: 'connectionId',
      secrets: 'id',
      kv: 'key',
    });
    this.version(2).stores({
      threads: 'id, updatedAt, pinned, archived, workspaceId, folderId',
      nodes: 'id, threadId, parentId, createdAt',
      attachments: 'id, createdAt',
      references: 'id, threadId',
      prompts: 'id, updatedAt',
      connections: 'id',
      models: 'key, connectionId',
      modelCache: 'connectionId',
      secrets: 'id',
      kv: 'key',
      workspaces: 'id, updatedAt',
      folders: 'id, workspaceId, updatedAt',
    }).upgrade(async (tx) => {
      const existing = await tx.table('workspaces').toArray() as Workspace[];
      if (!existing.length) {
        const now = Date.now();
        await tx.table('workspaces').put({ id: DEFAULT_WORKSPACE_ID, name: DEFAULT_WORKSPACE_NAME, instructions: '', defaultModelKey: null, skillSlugs: [], createdAt: now, updatedAt: now });
      }
      await tx.table('threads').toCollection().modify((thread: Thread) => { if (!thread.workspaceId) thread.workspaceId = DEFAULT_WORKSPACE_ID; });
    });
    this.version(3).stores({
      threads: 'id, updatedAt, pinned, archived, workspaceId, folderId, projectId',
      nodes: 'id, threadId, parentId, createdAt',
      attachments: 'id, createdAt',
      references: 'id, threadId, projectId',
      prompts: 'id, updatedAt',
      connections: 'id',
      models: 'key, connectionId',
      modelCache: 'connectionId',
      secrets: 'id',
      kv: 'key',
      workspaces: 'id, updatedAt',
      folders: 'id, workspaceId, updatedAt',
      projects: 'id, updatedAt',
      artifacts: 'id, threadId, updatedAt',
      artifactVersions: 'id, artifactId, createdAt',
    });
    this.version(4).stores({
      threads: 'id, updatedAt, pinned, archived, workspaceId, folderId, projectId',
      nodes: 'id, threadId, parentId, createdAt',
      attachments: 'id, createdAt',
      references: 'id, threadId, projectId',
      prompts: 'id, updatedAt',
      connections: 'id',
      models: 'key, connectionId',
      modelCache: 'connectionId',
      secrets: 'id',
      kv: 'key',
      workspaces: 'id, updatedAt',
      folders: 'id, workspaceId, projectId, updatedAt',
      projects: 'id, updatedAt',
      artifacts: 'id, threadId, updatedAt',
      artifactVersions: 'id, artifactId, createdAt',
    });
  }
}

export const db = new FolioDB();

export interface DatabaseSnapshot {
  threads: Thread[];
  nodes: MessageNode[];
  references: Reference[];
  prompts: Prompt[];
  workspaces: Workspace[];
  folders: Folder[];
  projects: Project[];
  artifacts: Artifact[];
  connections: Connection[];
  models: ModelProfile[];
  modelCache: ModelCache[];
}

export async function loadDatabaseSnapshot(): Promise<DatabaseSnapshot> {
  await db.open();
  const [threads, nodes, references, prompts, connections, models, modelCache, workspaces, folders, projects, artifacts] = await Promise.all([
    db.threads.toArray(), db.nodes.toArray(), db.references.toArray(), db.prompts.toArray(),
    db.connections.toArray(), db.models.toArray(), db.modelCache.toArray(), db.workspaces.toArray(), db.folders.toArray(),
    db.projects.toArray(), db.artifacts.toArray(),
  ]);
  return { threads, nodes, references, prompts, connections, models, modelCache, workspaces, folders, projects, artifacts };
}

export async function saveThread(thread: Thread): Promise<void> {
  await db.threads.put(thread);
}

export async function saveNode(node: MessageNode): Promise<void> {
  await db.nodes.put(node);
}

export async function saveNodes(nodes: MessageNode[]): Promise<void> {
  await db.nodes.bulkPut(nodes);
}

export async function saveReference(reference: Reference): Promise<void> {
  await db.references.put(reference);
}

export async function deleteReference(id: string): Promise<void> {
  await db.references.delete(id);
}

export async function savePrompt(prompt: Prompt): Promise<void> {
  await db.prompts.put(prompt);
}

export async function deletePrompt(id: string): Promise<void> {
  await db.prompts.delete(id);
}

export async function saveWorkspace(workspace: Workspace): Promise<void> {
  await db.workspaces.put(workspace);
}

export async function saveFolder(folder: Folder): Promise<void> {
  await db.folders.put(folder);
}

export async function saveProject(project: Project): Promise<void> {
  await db.projects.put(project);
}

export async function deleteProjectCascade(projectId: string): Promise<void> {
  await db.transaction('rw', db.projects, db.folders, db.threads, db.references, async () => {
    await db.threads.where('projectId').equals(projectId).modify((thread: Thread) => { thread.projectId = DEFAULT_PROJECT_ID; thread.folderId = null; });
    await db.folders.where('projectId').equals(projectId).delete();
    await db.references.where('projectId').equals(projectId).delete();
    await db.projects.delete(projectId);
  });
}

export async function saveArtifact(artifact: Artifact): Promise<void> {
  await db.artifacts.put(artifact);
}

export async function saveArtifactVersion(version: ArtifactVersion): Promise<void> {
  await db.artifactVersions.put(version);
}

export async function getArtifactVersions(artifactId: string): Promise<ArtifactVersion[]> {
  return db.artifactVersions.where('artifactId').equals(artifactId).sortBy('version');
}

export async function deleteArtifactCascade(artifactId: string): Promise<void> {
  await db.transaction('rw', db.artifacts, db.artifactVersions, async () => {
    await db.artifactVersions.where('artifactId').equals(artifactId).delete();
    await db.artifacts.delete(artifactId);
  });
}

export async function saveConnection(connection: Connection): Promise<void> {
  await db.connections.put(connection);
}

export async function deleteConnectionRow(id: string): Promise<void> {
  await db.transaction('rw', db.connections, db.models, db.modelCache, db.secrets, async () => {
    await db.connections.delete(id);
    await db.models.where('connectionId').equals(id).delete();
    await db.modelCache.delete(id);
    await db.secrets.delete(id);
  });
}

export async function saveModelProfile(profile: ModelProfile): Promise<void> {
  await db.models.put(profile);
}

export async function saveModelCache(cache: ModelCache): Promise<void> {
  await db.modelCache.put(cache);
}

export async function saveAttachment(attachment: Attachment): Promise<void> {
  rememberAttachment(attachment);
  await db.attachments.put(attachment);
}

export async function getAttachment(id: string): Promise<Attachment | undefined> {
  const cached = getCachedAttachment(id);
  if (cached) return cached;
  try {
    const stored = await db.attachments.get(id);
    if (stored) rememberAttachment(stored);
    return stored;
  } catch {
    return undefined;
  }
}

export async function getAttachments(ids: string[]): Promise<Attachment[]> {
  if (ids.length === 0) return [];
  const result: Attachment[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const cached = getCachedAttachment(id);
    if (cached) result.push(cached);
    else missing.push(id);
  }
  if (missing.length) {
    try {
      const found = await db.attachments.bulkGet(missing);
      for (const item of found) {
        if (item) { rememberAttachment(item); result.push(item); }
      }
    } catch { /* cache is enough */ }
  }
  return result;
}

export async function deleteAttachments(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  for (const id of ids) forgetAttachment(id);
  await db.attachments.bulkDelete(ids);
}

export async function deleteThreadCascade(threadId: string): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    const nodes = await db.nodes.where('threadId').equals(threadId).toArray();
    const refs = await db.references.where('threadId').equals(threadId).toArray();
    const artifacts = await db.artifacts.where('threadId').equals(threadId).toArray();
    const candidateIds = Array.from(new Set(nodes.flatMap((node) => node.attachments)));
    await db.references.bulkDelete(refs.map((r) => r.id));
    if (artifacts.length) {
      await db.artifactVersions.where('artifactId').anyOf(artifacts.map((artifact) => artifact.id)).delete();
      await db.artifacts.bulkDelete(artifacts.map((artifact) => artifact.id));
    }
    await db.nodes.bulkDelete(nodes.map((n) => n.id));
    await db.threads.delete(threadId);
    const remainingNodes = await db.nodes.toArray();
    const stillUsed = new Set(remainingNodes.flatMap((node) => node.attachments));
    const orphanIds = candidateIds.filter((id) => !stillUsed.has(id));
    if (orphanIds.length) {
      for (const id of orphanIds) forgetAttachment(id);
      await db.attachments.bulkDelete(orphanIds);
    }
  });
}

export async function clearAllData(): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((table) => table.clear()));
  });
}

export async function replaceAllData(snapshot: Partial<DatabaseSnapshot> & { attachments?: Attachment[]; secrets?: StoredSecret[]; artifactVersions?: ArtifactVersion[] }): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((table) => table.clear()));
    if (snapshot.threads?.length) await db.threads.bulkPut(snapshot.threads);
    if (snapshot.nodes?.length) await db.nodes.bulkPut(snapshot.nodes);
    if (snapshot.references?.length) await db.references.bulkPut(snapshot.references);
    if (snapshot.prompts?.length) await db.prompts.bulkPut(snapshot.prompts);
    if (snapshot.workspaces?.length) await db.workspaces.bulkPut(snapshot.workspaces);
    if (snapshot.folders?.length) await db.folders.bulkPut(snapshot.folders);
    if (snapshot.projects?.length) await db.projects.bulkPut(snapshot.projects);
    if (snapshot.artifacts?.length) await db.artifacts.bulkPut(snapshot.artifacts);
    if (snapshot.artifactVersions?.length) await db.artifactVersions.bulkPut(snapshot.artifactVersions);
    if (snapshot.connections?.length) await db.connections.bulkPut(snapshot.connections);
    if (snapshot.models?.length) await db.models.bulkPut(snapshot.models);
    if (snapshot.modelCache?.length) await db.modelCache.bulkPut(snapshot.modelCache);
    if (snapshot.attachments?.length) await db.attachments.bulkPut(snapshot.attachments);
    if (snapshot.secrets?.length) await db.secrets.bulkPut(snapshot.secrets);
  });
}

export async function storageEstimate(): Promise<{ usage?: number; quota?: number }> {
  try {
    if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate();
  } catch { /* storage estimates are optional */ }
  return {};
}
