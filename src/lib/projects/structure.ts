import type { Folder, Project, Thread, Workspace } from '../../types';
import { DEFAULT_PROJECT_ID, DEFAULT_PROJECT_NAME, DEFAULT_WORKSPACE_ID, DEFAULT_WORKSPACE_NAME } from '../constants';

export interface ProjectStructureInput {
  workspaces: Workspace[];
  projects: Project[];
  folders: Folder[];
  threads: Thread[];
  now?: number;
}

export interface ProjectStructureResult {
  workspaces: Workspace[];
  projects: Project[];
  folders: Folder[];
  threads: Thread[];
  changed: boolean;
}

export function emptyDefaultWorkspace(now = Date.now()): Workspace {
  return { id: DEFAULT_WORKSPACE_ID, name: DEFAULT_WORKSPACE_NAME, instructions: '', defaultModelKey: null, skillSlugs: [], createdAt: now, updatedAt: now };
}

export function makeDefaultProject(now = Date.now(), seed?: Workspace | null): Project {
  return {
    id: DEFAULT_PROJECT_ID, name: DEFAULT_PROJECT_NAME, instructions: seed?.instructions || '',
    defaultModelKey: seed?.defaultModelKey ?? null, skillSlugs: Array.from(new Set(seed?.skillSlugs || [])),
    createdAt: now, updatedAt: now,
  };
}

function unique(values: Array<string | undefined | null>): string[] {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value))));
}

function mergeWorkspace(project: Project, workspace: Workspace | undefined): Project {
  if (!workspace) return project;
  const inherited = workspace.instructions.trim();
  const own = project.instructions.trim();
  const instructions = inherited && !own.includes(inherited) ? [inherited, own].filter(Boolean).join('\n\n') : own;
  return {
    ...project, instructions, defaultModelKey: project.defaultModelKey ?? workspace.defaultModelKey ?? null,
    skillSlugs: unique([...(workspace.skillSlugs || []), ...(project.skillSlugs || [])]),
  };
}

/** Moves legacy workspace settings into projects and guarantees a default project. */
export function normalizeProjectStructure(input: ProjectStructureInput): ProjectStructureResult {
  const now = input.now ?? Date.now();
  const workspacesIn = input.workspaces.length ? input.workspaces : [emptyDefaultWorkspace(now)];
  const defaultWorkspace = workspacesIn.find((workspace) => workspace.id === DEFAULT_WORKSPACE_ID) || workspacesIn[0];
  const workspaceIds = new Set(workspacesIn.map((workspace) => workspace.id));
  const workspaceById = new Map(workspacesIn.map((workspace) => [workspace.id, workspace]));
  const workspaces = workspacesIn.map((workspace) => ({ ...workspace, skillSlugs: Array.isArray(workspace.skillSlugs) ? workspace.skillSlugs : [] }));
  let projects: Project[] = input.projects.map((project) => ({ ...project, instructions: project.instructions || '', defaultModelKey: project.defaultModelKey ?? null, skillSlugs: unique(project.skillSlugs || []) }));
  let threads = input.threads.map((thread) => ({ ...thread }));
  let folders = input.folders.map((folder) => ({ ...folder }));

  const workspaceHasSettings = (workspace: Workspace): boolean => Boolean(workspace.instructions.trim() || workspace.defaultModelKey || (workspace.skillSlugs && workspace.skillSlugs.length));
  const migrating = !projects.some((project) => project.id === DEFAULT_PROJECT_ID)
    || workspacesIn.some((workspace) => workspace.id !== DEFAULT_WORKSPACE_ID)
    || workspaceHasSettings(defaultWorkspace);
  const folderFallback = new Map<string, string>();

  if (migrating) {
    const workspaceForProject = new Map<string, Workspace>();
    const counts = new Map<string, Map<string, number>>();
    for (const thread of threads) {
      if (!thread.projectId) continue;
      const byWorkspace = counts.get(thread.projectId) || new Map<string, number>();
      const workspaceId = thread.workspaceId && workspaceIds.has(thread.workspaceId) ? thread.workspaceId : defaultWorkspace.id;
      byWorkspace.set(workspaceId, (byWorkspace.get(workspaceId) || 0) + 1);
      counts.set(thread.projectId, byWorkspace);
    }
    for (const [projectId, byWorkspace] of counts) {
      const winner = [...byWorkspace.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
      const workspace = winner ? workspaceById.get(winner) : defaultWorkspace;
      if (workspace) workspaceForProject.set(projectId, workspace);
    }

    if (!projects.some((project) => project.id === DEFAULT_PROJECT_ID)) projects.unshift(makeDefaultProject(now, defaultWorkspace));
    projects = projects.map((project) => project.id === DEFAULT_PROJECT_ID ? project : mergeWorkspace(project, workspaceForProject.get(project.id) || defaultWorkspace));

    const projectForWorkspace = new Map<string, string>();
    projectForWorkspace.set(defaultWorkspace.id, DEFAULT_PROJECT_ID);
    const usedIds = new Set(projects.map((project) => project.id));
    for (const workspace of workspaces) {
      if (workspace.id === defaultWorkspace.id) continue;
      const baseId = 'project_ws_' + workspace.id.replace(/[^a-zA-Z0-9_-]/g, '_');
      let projectId = baseId;
      const existing = projects.find((project) => project.id === baseId);
      if (!existing) while (usedIds.has(projectId)) projectId += '_1';
      if (!existing) {
        projects.push(makeDefaultProject(now, workspace));
        const created = projects[projects.length - 1];
        created.id = projectId;
        created.name = workspace.name.trim() || 'Project';
        usedIds.add(projectId);
      } else {
        projects = projects.map((project) => project.id === projectId ? mergeWorkspace(project, workspace) : project);
      }
      projectForWorkspace.set(workspace.id, projectId);
    }

    for (const thread of threads) {
      const workspaceId = thread.workspaceId && workspaceIds.has(thread.workspaceId) ? thread.workspaceId : defaultWorkspace.id;
      if (!thread.projectId) thread.projectId = projectForWorkspace.get(workspaceId) || DEFAULT_PROJECT_ID;
      thread.workspaceId = DEFAULT_WORKSPACE_ID;
    }
    for (const folder of folders) {
      if (!folder.projectId) folderFallback.set(folder.id, projectForWorkspace.get(folder.workspaceId) || DEFAULT_PROJECT_ID);
      folder.workspaceId = DEFAULT_WORKSPACE_ID;
    }
  } else {
    if (!projects.some((project) => project.id === DEFAULT_PROJECT_ID)) projects.unshift(makeDefaultProject(now, defaultWorkspace));
    for (const thread of threads) thread.workspaceId = DEFAULT_WORKSPACE_ID;
    for (const folder of folders) folder.workspaceId = DEFAULT_WORKSPACE_ID;
  }

  projects = projects.map((project) => ({ ...project, skillSlugs: unique(project.skillSlugs || []) }));
  const projectIds = new Set(projects.map((project) => project.id));
  for (const thread of threads) {
    if (!thread.projectId || !projectIds.has(thread.projectId)) thread.projectId = DEFAULT_PROJECT_ID;
  }

  const projectByThread = new Map(threads.map((thread) => [thread.id, thread.projectId || DEFAULT_PROJECT_ID]));
  folders = folders.map((folder) => {
    if (folder.projectId && projectIds.has(folder.projectId)) return folder;
    const counts = new Map<string, number>();
    for (const thread of threads) {
      if (thread.folderId !== folder.id) continue;
      const projectId = projectByThread.get(thread.id) || DEFAULT_PROJECT_ID;
      counts.set(projectId, (counts.get(projectId) || 0) + 1);
    }
    const winner = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    return { ...folder, projectId: winner || folderFallback.get(folder.id) || DEFAULT_PROJECT_ID };
  });

  const folderById = new Map(folders.map((folder) => [folder.id, folder]));
  threads = threads.map((thread) => {
    const folder = thread.folderId ? folderById.get(thread.folderId) : undefined;
    if (!folder || folder.projectId !== thread.projectId) return { ...thread, folderId: null };
    return thread;
  });

  const outputWorkspaces = migrating ? [emptyDefaultWorkspace(now)] : workspaces;
  const changed = migrating
    || JSON.stringify(outputWorkspaces) !== JSON.stringify(input.workspaces)
    || JSON.stringify(projects) !== JSON.stringify(input.projects)
    || JSON.stringify(folders) !== JSON.stringify(input.folders)
    || JSON.stringify(threads) !== JSON.stringify(input.threads);
  return { workspaces: outputWorkspaces, projects, folders, threads, changed };
}
