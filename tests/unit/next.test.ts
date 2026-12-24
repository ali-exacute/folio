import { describe, expect, it, afterEach, vi } from 'vitest';
import { deflateSync, strToU8 } from 'fflate';
import type { Connection, LoadedSkill, MessageNode, Project, Reference, Thread, Workspace } from '../../src/types';
import { composeThreadContext } from '../../src/lib/chat/request';
import { buildBackup, parseBackup } from '../../src/lib/storage/backup';
import { isSensitiveQueryKey, parseEndpoint, stripSensitiveQueryParams } from '../../src/lib/providers/url';
import { decodeShareFragment, encodeShareFragment, SHARE_MAX_CHARS } from '../../src/features/share/codec';
import { buildStaticPreviewDocument, sanitizeStaticHtml } from '../../src/features/artifacts/sanitize';
import { useApp } from '../../src/store/app';
import { defaultGeneration } from '../../src/lib/constants';
import { getPath } from '../../src/lib/chat/tree';

function thread(overrides: Partial<Thread> = {}): Thread {
  return {
    id: 't1', title: 'Thread', createdAt: 1, updatedAt: 1, pinned: false, archived: false, activeLeafId: null,
    systemPrompt: '', currentModelKey: null, draft: '', generation: defaultGeneration(), ...overrides,
  };
}

describe('project and thread request composition', () => {
  it('orders workspace, project, thread, skills, then project and thread references with deduplication', () => {
    const workspace = { id: 'w', name: 'Work', instructions: 'Workspace rule', defaultModelKey: null, skillSlugs: [], createdAt: 1, updatedAt: 1 } as Workspace;
    const project = { id: 'p', name: 'Launch', instructions: 'Project rule', defaultModelKey: null, createdAt: 1, updatedAt: 1 } as Project;
    const active = thread({ id: 't', projectId: 'p', systemPrompt: 'Thread rule', skillSlugs: ['s'] });
    const skills: LoadedSkill[] = [{ slug: 's', path: 'skills/s/SKILL.md', sha: '1', name: 'S', description: 'Skill', body: 'Skill body', frontmatter: {} }];
    const refs: Reference[] = [
      { id: 'thread-ref', threadId: 't', title: 'Thread brief', text: 'Thread reference text', enabled: true, createdAt: 1, updatedAt: 1 },
      { id: 'project-ref', projectId: 'p', title: 'Project brief', text: 'Project reference text', enabled: true, createdAt: 1, updatedAt: 1 },
      { id: 'off', projectId: 'p', title: 'Disabled', text: 'Do not include', enabled: false, createdAt: 1, updatedAt: 1 },
    ];
    const context = composeThreadContext({ thread: active, references: refs, skills, workspace, project });
    const order = ['Workspace rule', 'Project rule', 'Thread rule', 'Skill body', 'Project reference text', 'Thread reference text'];
    const positions = order.map((value) => context.systemPrompt.indexOf(value));
    expect(positions.every((value) => value >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(context.references.map((reference) => reference.id)).toEqual(['project-ref', 'thread-ref']);
    expect(context.systemPrompt).not.toContain('Do not include');
  });
});

describe('backup v1 migration and v2 extensions', () => {
  const connection: Connection = { id: 'c1', name: 'Mock', protocol: 'openai', baseUrl: 'https://example.com/v1', auth: 'bearer', authHeaderName: 'Authorization', extraQuery: {}, modelsPath: '', rememberKey: false, createdAt: 1, updatedAt: 1 };
  const node: MessageNode = { id: 'n1', threadId: 't1', parentId: null, role: 'user', text: 'hello', attachments: [], status: 'complete', createdAt: 1, updatedAt: 1 };
  const base = {
    app: 'folio', exportedAt: '2026-01-01T00:00:00.000Z', threads: [thread({ activeLeafId: 'n1' })], nodes: [node],
    references: [{ id: 'r1', threadId: 't1', title: 'Ref', text: 'text', enabled: true, createdAt: 1, updatedAt: 1 }],
    prompts: [], connections: [connection], models: [],
  };
  it('accepts a v1 backup without workspaces, projects, or artifacts', () => {
    const parsed = parseBackup(JSON.stringify({ ...base, version: 1 }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payload.projects).toHaveLength(1);
    expect(parsed.payload.projects[0]).toMatchObject({ id: 'project_default', name: 'General' });
    expect(parsed.payload.threads[0].projectId).toBe('project_default');
    expect(parsed.payload.artifacts).toEqual([]);
    expect(parsed.payload.artifactVersions).toEqual([]);
    expect(parsed.payload.references[0].threadId).toBe('t1');
  });
  it('keeps v2 projects and artifacts valid and moves threads with missing projects to General', () => {
    const raw = {
      ...base, version: 2,
      threads: [{ ...thread({ activeLeafId: 'n1' }), projectId: 'missing' }],
      projects: [{ id: 'p1', name: 'Launch', instructions: 'Be concise', defaultModelKey: null, createdAt: 1, updatedAt: 1 }],
      references: [{ id: 'r1', threadId: 't1', projectId: 'p1', title: 'Ref', text: 'text', enabled: true, createdAt: 1, updatedAt: 1 }],
      artifacts: [{ id: 'a1', threadId: 't1', kind: 'html', language: 'html', title: 'Page', createdAt: 1, updatedAt: 1 }],
      artifactVersions: [{ id: 'av1', artifactId: 'a1', version: 1, content: '<h1>Hi</h1>', origin: 'created', createdAt: 1 }],
    };
    const parsed = parseBackup(JSON.stringify(raw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payload.threads[0].projectId).toBe('project_default');
    expect(parsed.payload.projects.map((project) => project.id)).toEqual(['project_default', 'p1']);
    expect(parsed.payload.references[0]).toMatchObject({ threadId: 't1', projectId: undefined });
    expect(parsed.payload.artifacts).toHaveLength(1);
    expect(parsed.payload.artifactVersions).toHaveLength(1);
  });
  it('drops nodes whose parent belongs to another thread', () => {
    const other = { ...node, id: 'n2', threadId: 't2', text: 'other' };
    const child = { ...node, id: 'n3', threadId: 't1', parentId: 'n2', text: 'cross-thread' };
    const raw = { ...base, version: 2, threads: [thread({ id: 't1', activeLeafId: 'n3' }), thread({ id: 't2', activeLeafId: 'n2' })], nodes: [node, other, child] };
    const parsed = parseBackup(JSON.stringify(raw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payload.nodes.map((item) => item.id)).not.toContain('n3');
  });
  it('keeps web search snapshots and the per-thread Web preference', () => {
    const assistant = {
      ...node, id: 'n2', parentId: 'n1', role: 'assistant' as const, text: 'Grounded reply',
      webSearch: { status: 'used' as const, query: 'example', searchedAt: 10, sources: [{ title: 'Example', url: 'https://example.org/note', snippet: 'Excerpt' }] },
      webSearches: [
        { status: 'used' as const, query: 'example', searchedAt: 10, sources: [{ title: 'Example', url: 'https://example.org/note', snippet: 'Excerpt' }] },
        { status: 'searching' as const, query: 'interrupted', searchedAt: 11, sources: [] },
      ],
    };
    const raw = { ...base, version: 2, threads: [thread({ activeLeafId: 'n2', webSearchEnabled: false })], nodes: [node, assistant] };
    const parsed = parseBackup(JSON.stringify(raw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.payload.threads[0].webSearchEnabled).toBe(false);
    expect(parsed.payload.nodes[1].webSearch?.sources[0].url).toBe('https://example.org/note');
    expect(parsed.payload.nodes[1].webSearches?.[0].query).toBe('example');
    expect(parsed.payload.nodes[1].webSearches?.[1]).toMatchObject({ status: 'failed', query: 'interrupted' });
  });
  it('strips credential-looking query parameters from non-secret backups', async () => {
    expect(isSensitiveQueryKey('apiKey')).toBe(true);
    expect(isSensitiveQueryKey('accessToken')).toBe(true);
    expect(isSensitiveQueryKey('clientSecret')).toBe(true);
    expect(isSensitiveQueryKey('api-version')).toBe(false);
    expect(() => parseEndpoint('https://example.com/v1?accessToken=secret')).toThrow(/credential/i);
    expect(stripSensitiveQueryParams('https://example.com/v1?accessToken=secret&api-version=2024-10-21')).not.toContain('secret');
    useApp.setState({ storageMode: 'memory', threads: [], nodes: {}, connections: [{ ...connection, baseUrl: 'https://example.com/v1?apiKey=secret', extraQuery: { accessToken: 'secret', 'api-version': '2024-10-21' } }], models: {}, secrets: {}, artifacts: [], artifactVersions: {}, projects: [], workspaces: [], folders: [] });
    const payload = await buildBackup({ includeSecrets: false, includeImages: false });
    expect(JSON.stringify(payload)).not.toContain('secret');
    expect(payload.connections[0].extraQuery).toEqual({ 'api-version': '2024-10-21' });
  });
});

describe('share codec', () => {
  const payload = {
    v: 1 as const, title: 'Shared note', createdAt: '2026-01-01T00:00:00.000Z',
    messages: [{ role: 'user' as const, text: 'Hello' }, { role: 'assistant' as const, text: 'World', modelId: 'mock-model' }],
  };
  it('round-trips a versioned payload through the fragment', () => {
    const fragment = encodeShareFragment(payload);
    expect(fragment.startsWith('#/s/')).toBe(true);
    expect(fragment.slice(4)).not.toContain('+');
    expect(fragment.slice(4)).not.toContain('/');
    const decoded = decodeShareFragment(fragment);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.payload).toEqual(payload);
  });
  it('rejects invalid, truncated, tampered, oversized, and decompression-bomb links', () => {
    const fragment = encodeShareFragment(payload);
    expect(decodeShareFragment('#/s/not-valid!!!').ok).toBe(false);
    expect(decodeShareFragment(fragment.slice(0, -8)).ok).toBe(false);
    const tampered = fragment.slice(0, -1) + (fragment.endsWith('A') ? 'B' : 'A');
    expect(decodeShareFragment(tampered).ok).toBe(false);
    expect(decodeShareFragment('#/s/' + 'A'.repeat(SHARE_MAX_CHARS + 1)).ok).toBe(false);
    const bomb = JSON.stringify({ ...payload, messages: [{ role: 'user', text: 'x'.repeat(1100000) }] });
    const compressed = deflateSync(strToU8(bomb));
    const bombFragment = '#/s/' + Buffer.from(compressed).toString('base64url');
    expect(decodeShareFragment(bombFragment)).toMatchObject({ ok: false });
  });
  it('rejects a share artifact language that could break a code fence', () => {
    expect(() => encodeShareFragment({ ...payload, artifacts: [{ kind: 'code', language: 'js\n```\n[link](https://evil.test)', title: 'Bad', content: 'x' }] })).toThrow();
  });
});

describe('static artifact sanitization', () => {
  it('removes scripts, handlers, forms, meta/base/link, remote media, and links but keeps inline CSS and data images', () => {
    const html = '<div onclick="alert(1)" style="color:red"><script>alert(1)</script><form><input></form><meta http-equiv="refresh"><base href="https://evil.test"><link rel="stylesheet" href="https://evil.test/a.css"><a href="javascript:alert(1)">link</a><img src="https://evil.test/remote.png" onerror="alert(2)"><img src="data:image/png;base64,AAAA"><p>Safe text</p></div>';
    const clean = sanitizeStaticHtml(html);
    expect(clean).toContain('Safe text');
    expect(clean).toContain('color:red');
    expect(clean).toContain('data:image/png;base64,AAAA');
    expect(clean).not.toMatch(/<script|onclick|onerror|<form|<input|<meta|<base|<link|<a\b|evil\.test/i);
    const doc = buildStaticPreviewDocument(html, 'html');
    expect(doc).toContain('Content-Security-Policy');
    expect(doc).toContain("script-src 'none'");
    expect(doc).toContain('img-src data:');
  });
});

describe('artifact versioning actions', () => {
  afterEach(() => {
    useApp.setState({ threads: [], artifacts: [], artifactVersions: {}, activeArtifactId: null, artifactPanelOpen: false, pendingArtifactRevision: null, storageMode: 'memory' });
  });
  it('creates immutable versions on save and restore, then deletes the artifact and its versions', async () => {
    const temporary = thread({ id: 't-temp', temporary: true });
    useApp.setState({ storageMode: 'memory', threads: [temporary], artifacts: [], artifactVersions: {}, activeArtifactId: null, artifactPanelOpen: false, pendingArtifactRevision: null });
    const store = useApp.getState();
    const artifact = await store.createArtifactFromCode('t-temp', 'n1', 'html', '<h1>One</h1>');
    expect(artifact).not.toBeNull();
    if (!artifact) return;
    let versions = useApp.getState().artifactVersions[artifact.id];
    expect(versions).toHaveLength(1);
    expect(versions[0]).toMatchObject({ version: 1, origin: 'created', content: '<h1>One</h1>' });
    const second = await useApp.getState().saveArtifactContent(artifact.id, '<h1>Two</h1>', 'edited');
    expect(second).toMatchObject({ version: 2, origin: 'edited' });
    const restored = await useApp.getState().restoreArtifactVersion(artifact.id, versions[0].id);
    expect(restored).toMatchObject({ version: 3, origin: 'restored', content: '<h1>One</h1>' });
    versions = useApp.getState().artifactVersions[artifact.id];
    expect(versions.map((version) => version.version)).toEqual([1, 2, 3]);
    expect(versions[0].content).toBe('<h1>One</h1>');
    expect(versions[1].content).toBe('<h1>Two</h1>');
    await useApp.getState().deleteArtifact(artifact.id);
    expect(useApp.getState().artifacts).toHaveLength(0);
    expect(useApp.getState().artifactVersions[artifact.id]).toBeUndefined();
  });
  it('discards a temporary chat and its memory-only rows when opening another thread', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const temp = thread({ id: 't-temp', temporary: true, activeLeafId: 'n-temp' });
    const regular = thread({ id: 't-regular', title: 'Saved' });
    useApp.setState({
      storageMode: 'memory', threads: [temp, regular],
      nodes: { 'n-temp': { id: 'n-temp', threadId: 't-temp', parentId: null, role: 'user', text: 'temporary', attachments: [], status: 'complete', createdAt: 1, updatedAt: 1 } },
      references: [{ id: 'r-temp', threadId: 't-temp', title: 'Temp ref', text: 'x', enabled: true, createdAt: 1, updatedAt: 1 }],
      artifacts: [{ id: 'a-temp', threadId: 't-temp', kind: 'code', language: 'text', title: 'Temp artifact', createdAt: 1, updatedAt: 1 }],
      artifactVersions: { 'a-temp': [{ id: 'av-temp', artifactId: 'a-temp', version: 1, content: 'x', origin: 'created', createdAt: 1 }] },
      activeThreadId: 't-temp', activeArtifactId: 'a-temp', artifactPanelOpen: true, projects: [],
    });
    useApp.getState().openThread('t-regular');
    const state = useApp.getState();
    expect(state.activeThreadId).toBe('t-regular');
    expect(state.threads.map((item) => item.id)).toEqual(['t-regular']);
    expect(state.nodes).toEqual({});
    expect(state.references).toEqual([]);
    expect(state.artifacts).toEqual([]);
    expect(state.artifactVersions).toEqual({});
    expect(state.artifactPanelOpen).toBe(false);
    confirm.mockRestore();
  });
});

describe('tree boundary hardening', () => {
  it('stops a path when a parent belongs to a different thread', () => {
    const nodes: Record<string, MessageNode> = {
      other: { id: 'other', threadId: 't2', parentId: null, role: 'user', text: 'other', attachments: [], status: 'complete', createdAt: 1, updatedAt: 1 },
      child: { id: 'child', threadId: 't1', parentId: 'other', role: 'assistant', text: 'child', attachments: [], status: 'complete', createdAt: 2, updatedAt: 2 },
    };
    expect(getPath(nodes, 'child').map((item) => item.id)).toEqual(['child']);
  });
});
