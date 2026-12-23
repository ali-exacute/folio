import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeBase64Utf8, encodeBase64Utf8 } from '../../src/lib/skills/encoding';
import { normalizeSkillsPath, parseRepoSlug, saveSkill } from '../../src/lib/skills/github';
import { parseSkillFile, serializeSkillFile, slugFromSkillName, validateSkillSlug } from '../../src/lib/skills/markdown';
import { composeBaseInstructions, composeSystemPrompt } from '../../src/lib/chat/request';
import type { LoadedSkill, Reference, Thread, Workspace } from '../../src/types';

afterEach(() => { vi.unstubAllGlobals(); });

describe('skill files', () => {
  it('round-trips frontmatter, unicode, and optional fields', () => {
    const raw = serializeSkillFile({
      slug: 'contract-review',
      description: 'Reviews contracts and flags risky clauses. Use when asked about a lease or agreement.',
      body: '# Steps\n\n- Read the terms\n- Flag risks\n\nKeep it concise — cite the clause.',
      frontmatter: { license: 'MIT', metadata: { author: 'Sam' }, compatibility: 'Works with Folio' },
    });
    expect(raw.startsWith('---\n')).toBe(true);
    const parsed = parseSkillFile(raw, 'contract-review');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skill.name).toBe('contract-review');
    expect(parsed.skill.description).toContain('Reviews contracts');
    expect(parsed.skill.body).toContain('Keep it concise — cite the clause.');
    expect(parsed.skill.frontmatter.license).toBe('MIT');
    expect((parsed.skill.frontmatter.metadata as Record<string, string>).author).toBe('Sam');
  });

  it('rejects invalid names, mismatched folders, and missing descriptions', () => {
    expect(parseSkillFile('no frontmatter').ok).toBe(false);
    expect(parseSkillFile('---\nname: Bad_Name\ndescription: x\n---\nbody', 'Bad_Name').ok).toBe(false);
    expect(parseSkillFile('---\nname: other\ndescription: x\n---\nbody', 'expected').ok).toBe(false);
    expect(parseSkillFile('---\nname: valid-name\n---\nbody', 'valid-name').ok).toBe(false);
    expect(validateSkillSlug('valid-name')).toBeNull();
    expect(validateSkillSlug('two--hyphens')).not.toBeNull();
    expect(slugFromSkillName('Contract Review')).toBe('contract-review');
  });
});

describe('skill GitHub helpers', () => {
  it('encodes unicode safely and normalizes repo/path inputs', () => {
    const value = 'A quiet title — with café and 日本語.';
    expect(decodeBase64Utf8(encodeBase64Utf8(value))).toBe(value);
    expect(parseRepoSlug('https://github.com/owner/repo.git')).toEqual({ owner: 'owner', name: 'repo' });
    expect(() => parseRepoSlug('not-a-repo')).toThrow(/owner\/repo/);
    expect(normalizeSkillsPath('/skills//nested/')).toBe('skills/nested');
  });

  it('commits a skill with its branch, sha, and token header', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ content: { sha: 'new-sha', html_url: 'https://github.com/o/r/blob/main/skills/x/SKILL.md' } }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const saved = await saveSkill({ repo: 'o/r', branch: 'main', skillsPath: 'skills', rememberToken: false }, 'secret-token', {
      slug: 'x', description: 'Does x when needed', body: 'Do the thing.', sha: 'old-sha',
    });
    expect(saved.sha).toBe('new-sha');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.github.com/repos/o/r/contents/skills/x/SKILL.md');
    expect(init.method).toBe('PUT');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret-token');
    const body = JSON.parse(String(init.body));
    expect(body.branch).toBe('main');
    expect(body.sha).toBe('old-sha');
    expect(decodeBase64Utf8(body.content)).toContain('name: x');
    expect(decodeBase64Utf8(body.content)).toContain('Do the thing.');
  });

  it('turns a GitHub conflict into an actionable message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ message: 'sha does not match' }), { status: 409, headers: { 'content-type': 'application/json' } })));
    await expect(saveSkill({ repo: 'o/r', branch: 'main', skillsPath: 'skills', rememberToken: false }, 'token', {
      slug: 'x', description: 'Does x when needed', body: 'Do the thing.', sha: 'old-sha',
    })).rejects.toThrow(/changed on GitHub/);
  });
});

describe('instruction composition', () => {
  it('puts workspace, thread, skills, then references in order', () => {
    const workspace = { id: 'w', name: 'Work', instructions: 'Workspace rule', defaultModelKey: null, skillSlugs: ['a'], createdAt: 1, updatedAt: 1 } as Workspace;
    const thread = { systemPrompt: 'Thread rule', skillSlugs: ['b'] } as unknown as Thread;
    const skills: LoadedSkill[] = [
      { slug: 'a', path: 'skills/a/SKILL.md', sha: '1', name: 'a', description: 'A', body: 'Skill A body', frontmatter: {} },
      { slug: 'b', path: 'skills/b/SKILL.md', sha: '2', name: 'b', description: 'B', body: 'Skill B body', frontmatter: {} },
    ];
    const reference = { id: 'r', threadId: 't', title: 'Brief', text: 'Reference text', enabled: true, createdAt: 1, updatedAt: 1 } as Reference;
    const base = composeBaseInstructions(thread, skills, workspace);
    expect(base.indexOf('Workspace rule')).toBeLessThan(base.indexOf('Thread rule'));
    expect(base.indexOf('Thread rule')).toBeLessThan(base.indexOf('Skill A body'));
    expect(base.indexOf('Skill A body')).toBeLessThan(base.indexOf('Skill B body'));
    const full = composeSystemPrompt(thread, [reference], skills, workspace);
    expect(full.indexOf('Skill B body')).toBeLessThan(full.indexOf('Reference text'));
  });
});
