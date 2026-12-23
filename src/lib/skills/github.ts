import type { GitHubConfig, LoadedSkill, SkillDraft } from '../../types';
import { decodeBase64Utf8, encodeBase64Utf8 } from './encoding';
import { parseSkillFile, serializeSkillFile, validateSkillDescription, validateSkillSlug } from './markdown';

const API = 'https://api.github.com';
const MAX_SKILL_BYTES = 256 * 1024;

export class GitHubError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

interface GitHubContentItem {
  name: string;
  path: string;
  sha: string;
  type: 'file' | 'dir' | string;
  size?: number;
  html_url?: string;
  content?: string;
  encoding?: string;
}

export interface GitHubRepoInfo {
  default_branch?: string;
  private?: boolean;
  html_url?: string;
  full_name?: string;
  permissions?: { push?: boolean; admin?: boolean; maintain?: boolean };
}

export function parseRepoSlug(repo: string): { owner: string; name: string } {
  const clean = repo.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  const parts = clean.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new GitHubError('Enter a GitHub repository as owner/repo.');
  return { owner: parts[0], name: parts[1] };
}

export function normalizeSkillsPath(value: string): string {
  const clean = value.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/');
  if (!clean) return 'skills';
  if (clean.split('/').some((part) => !part || part === '.' || part === '..')) return 'skills';
  return clean;
}

function encodePath(path: string): string {
  return path.split('/').filter(Boolean).map((part) => encodeURIComponent(part)).join('/');
}

function repoPath(config: GitHubConfig): string {
  const { owner, name } = parseRepoSlug(config.repo);
  return '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(name);
}

function apiHeaders(token?: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: 'Bearer ' + token } : {}),
  };
}

function errorMessageFor(status: number, message: string, remaining: string | null, reset: string | null): string {
  if (status === 401) return 'GitHub rejected the token. Check that it is valid and not expired.';
  if (status === 403 && remaining === '0') {
    const when = reset ? new Date(Number(reset) * 1000).toLocaleTimeString() : 'later';
    return 'GitHub rate limit reached. Try again after ' + when + '.';
  }
  if (status === 403) return 'GitHub denied this action. The token needs Contents read/write access to this repository.';
  if (status === 404) return 'GitHub could not find that repository, branch, or path. Check the settings and token access.';
  if (status === 409) return 'The file changed on GitHub. Refresh the skill list and reapply your edit.';
  if (status === 422) return 'GitHub rejected the change: ' + (message || 'the file could not be saved.');
  return 'GitHub returned ' + status + (message ? ': ' + message : '.');
}

async function request<T>(path: string, init: RequestInit, token: string | undefined, label: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API + path, {
      ...init,
      headers: { ...apiHeaders(token), ...(init.headers || {}) },
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw new GitHubError('Could not reach GitHub. Check your connection and try again.');
  }
  if (!response.ok) {
    let message = '';
    try { const body = await response.json() as { message?: string }; message = typeof body.message === 'string' ? body.message : ''; } catch { /* ignore */ }
    throw new GitHubError(errorMessageFor(response.status, message, response.headers.get('x-ratelimit-remaining'), response.headers.get('x-ratelimit-reset')), response.status);
  }
  if (response.status === 204) return undefined as T;
  try { return await response.json() as T; } catch { throw new GitHubError(label + ' returned an unreadable response from GitHub.'); }
}

export async function getRepoInfo(config: GitHubConfig, token?: string): Promise<GitHubRepoInfo> {
  return request<GitHubRepoInfo>(repoPath(config), { method: 'GET' }, token, 'GitHub');
}

async function readSkill(config: GitHubConfig, token: string | undefined, slug: string, path: string, sha: string | null, htmlUrl?: string): Promise<LoadedSkill> {
  const filePath = path;
  let item: GitHubContentItem;
  try {
    item = await request<GitHubContentItem>(repoPath(config) + '/contents/' + encodePath(filePath) + '?ref=' + encodeURIComponent(config.branch), { method: 'GET' }, token, 'GitHub');
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) {
      return { slug, path: filePath, sha, htmlUrl, name: slug, description: '', body: '', frontmatter: {}, error: 'Missing SKILL.md.' };
    }
    throw error;
  }
  const resolvedSha = item.sha || sha;
  const resolvedHtmlUrl = item.html_url || htmlUrl;
  if (item.type !== 'file') return { slug, path: filePath, sha: resolvedSha, htmlUrl: resolvedHtmlUrl, name: slug, description: '', body: '', frontmatter: {}, error: 'SKILL.md is not a file.' };
  if ((item.size || 0) > MAX_SKILL_BYTES) return { slug, path: filePath, sha: resolvedSha, htmlUrl: resolvedHtmlUrl, name: slug, description: '', body: '', frontmatter: {}, error: 'SKILL.md is larger than 256 KB.' };
  if (typeof item.content !== 'string') return { slug, path: filePath, sha: resolvedSha, htmlUrl: resolvedHtmlUrl, name: slug, description: '', body: '', frontmatter: {}, error: 'GitHub did not return the file text.' };
  const raw = decodeBase64Utf8(item.content);
  const parsed = parseSkillFile(raw, slug);
  if (!parsed.ok) return { slug, path: filePath, sha: resolvedSha, htmlUrl: resolvedHtmlUrl, name: slug, description: '', body: '', frontmatter: {}, error: parsed.error, raw };
  return { slug, path: filePath, sha: resolvedSha, htmlUrl: resolvedHtmlUrl, ...parsed.skill, raw };
}

export async function listSkills(config: GitHubConfig, token?: string): Promise<LoadedSkill[]> {
  if (!config.repo.trim()) return [];
  const dir = normalizeSkillsPath(config.skillsPath);
  let listing: GitHubContentItem[] | GitHubContentItem;
  try {
    listing = await request<GitHubContentItem[] | GitHubContentItem>(repoPath(config) + '/contents/' + encodePath(dir) + '?ref=' + encodeURIComponent(config.branch), { method: 'GET' }, token, 'GitHub');
  } catch (error) {
    if (error instanceof GitHubError && error.status === 404) return [];
    throw error;
  }
  if (!Array.isArray(listing)) throw new GitHubError('The skills path must be a folder.');
  const dirs = listing.filter((item) => item.type === 'dir');
  const skills = await Promise.all(dirs.map((item) => readSkill(config, token, item.name, dir + '/' + item.name + '/SKILL.md', null, item.html_url)));
  return skills.sort((a, b) => a.slug.localeCompare(b.slug));
}

export async function saveSkill(config: GitHubConfig, token: string | undefined, draft: SkillDraft): Promise<LoadedSkill> {
  if (!token) throw new GitHubError('Add a GitHub token to save skills.', 401);
  const slugError = validateSkillSlug(draft.slug);
  if (slugError) throw new GitHubError(slugError);
  const descriptionError = validateSkillDescription(draft.description);
  if (descriptionError) throw new GitHubError(descriptionError);
  if (!draft.body.trim()) throw new GitHubError('Add some instructions to the skill.');
  const text = serializeSkillFile(draft);
  if (new TextEncoder().encode(text).length > MAX_SKILL_BYTES) throw new GitHubError('SKILL.md must be 256 KB or smaller.');
  const dir = normalizeSkillsPath(config.skillsPath);
  const path = dir + '/' + draft.slug + '/SKILL.md';
  const payload: Record<string, unknown> = {
    message: (draft.sha ? 'folio: update skill ' : 'folio: add skill ') + draft.slug,
    content: encodeBase64Utf8(text),
    branch: config.branch,
  };
  if (draft.sha) payload.sha = draft.sha;
  const response = await request<{ content?: { sha?: string; html_url?: string } }>(repoPath(config) + '/contents/' + encodePath(path), {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  }, token, 'GitHub');
  return { slug: draft.slug, path, sha: response.content?.sha || draft.sha || null, htmlUrl: response.content?.html_url, name: draft.slug, description: draft.description.trim(), body: draft.body.trim(), frontmatter: { ...(draft.frontmatter || {}), name: draft.slug, description: draft.description.trim() }, raw: text };
}

export async function deleteSkill(config: GitHubConfig, token: string | undefined, skill: Pick<LoadedSkill, 'slug' | 'path' | 'sha'>): Promise<void> {
  if (!token) throw new GitHubError('Add a GitHub token to delete skills.', 401);
  if (!skill.sha) throw new GitHubError('This skill file has no GitHub revision to delete.');
  await request<unknown>(repoPath(config) + '/contents/' + encodePath(skill.path), {
    method: 'DELETE', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'folio: remove skill ' + skill.slug, sha: skill.sha, branch: config.branch }),
  }, token, 'GitHub');
}

export function githubErrorMessage(error: unknown): string {
  if (error instanceof GitHubError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'GitHub request failed.';
}
