import { describe, expect, it } from 'vitest';
import { normalizeProjectStructure } from '../../src/lib/projects/structure';
import type { Folder, Project, Thread, Workspace } from '../../src/types';
import { defaultGeneration, DEFAULT_PROJECT_ID, DEFAULT_WORKSPACE_ID } from '../../src/lib/constants';

function thread(id: string, overrides: Partial<Thread> = {}): Thread {
  return { id, title: id, createdAt: 1, updatedAt: 1, pinned: false, archived: false, activeLeafId: null, systemPrompt: '', currentModelKey: null, draft: '', generation: defaultGeneration(), ...overrides };
}

describe('project-first structure', () => {
  it('moves legacy workspace defaults into projects and gives every thread a project', () => {
    const workspaces: Workspace[] = [
      { id: DEFAULT_WORKSPACE_ID, name: 'General', instructions: 'Global rule.', defaultModelKey: 'm1', skillSlugs: ['global-skill'], createdAt: 1, updatedAt: 1 },
      { id: 'ws_client', name: 'Client work', instructions: 'Client rule.', defaultModelKey: 'm2', skillSlugs: ['client-skill'], createdAt: 1, updatedAt: 1 },
    ];
    const projects: Project[] = [{ id: 'p1', name: 'Launch', instructions: 'Project rule.', defaultModelKey: null, createdAt: 1, updatedAt: 1 }];
    const folders: Folder[] = [
      { id: 'f_global', workspaceId: DEFAULT_WORKSPACE_ID, projectId: '', name: 'Global folder', createdAt: 1, updatedAt: 1 },
      { id: 'f_client', workspaceId: 'ws_client', projectId: '', name: 'Client folder', createdAt: 1, updatedAt: 1 },
    ];
    const threads = [
      thread('t1', { projectId: 'p1', workspaceId: DEFAULT_WORKSPACE_ID, folderId: 'f_global' }),
      thread('t2', { workspaceId: DEFAULT_WORKSPACE_ID }),
      thread('t3', { workspaceId: 'ws_client' }),
      thread('t4', { workspaceId: 'ws_client', folderId: 'f_client' }),
    ];
    const result = normalizeProjectStructure({ workspaces, projects, folders, threads, now: 10 });
    expect(result.changed).toBe(true);
    expect(result.workspaces).toEqual([{ id: DEFAULT_WORKSPACE_ID, name: 'General', instructions: '', defaultModelKey: null, skillSlugs: [], createdAt: 10, updatedAt: 10 }]);
    const defaultProject = result.projects.find((project) => project.id === DEFAULT_PROJECT_ID);
    expect(defaultProject).toMatchObject({ name: 'General', instructions: 'Global rule.', defaultModelKey: 'm1', skillSlugs: ['global-skill'] });
    const launch = result.projects.find((project) => project.id === 'p1');
    expect(launch?.instructions).toBe('Global rule.\n\nProject rule.');
    expect(launch?.skillSlugs).toEqual(expect.arrayContaining(['global-skill']));
    const client = result.projects.find((project) => project.name === 'Client work');
    expect(client).toMatchObject({ instructions: 'Client rule.', defaultModelKey: 'm2', skillSlugs: ['client-skill'] });
    expect(result.threads.find((item) => item.id === 't1')).toMatchObject({ projectId: 'p1', workspaceId: DEFAULT_WORKSPACE_ID, folderId: 'f_global' });
    expect(result.threads.find((item) => item.id === 't2')?.projectId).toBe(DEFAULT_PROJECT_ID);
    expect(result.threads.find((item) => item.id === 't3')?.projectId).toBe(client?.id);
    expect(result.threads.find((item) => item.id === 't4')?.projectId).toBe(client?.id);
    expect(result.folders.find((folder) => folder.id === 'f_global')?.projectId).toBe('p1');
    expect(result.folders.find((folder) => folder.id === 'f_client')?.projectId).toBe(client?.id);
    const second = normalizeProjectStructure(result);
    expect(second.changed).toBe(false);
  });

  it('always supplies General and clears folders from other projects', () => {
    const folder: Folder = { id: 'f1', workspaceId: DEFAULT_WORKSPACE_ID, projectId: 'p1', name: 'Drafts', createdAt: 1, updatedAt: 1 };
    const project: Project = { id: 'p1', name: 'Other', instructions: '', defaultModelKey: null, createdAt: 1, updatedAt: 1 };
    const result = normalizeProjectStructure({ workspaces: [], projects: [project], folders: [folder], threads: [thread('t1', { projectId: 'missing', folderId: 'f1' })] });
    expect(result.projects.map((item) => item.id)).toEqual([DEFAULT_PROJECT_ID, 'p1']);
    expect(result.threads[0].projectId).toBe(DEFAULT_PROJECT_ID);
    expect(result.threads[0].folderId).toBeNull();
    expect(result.folders[0].projectId).toBe('p1');
  });
});
