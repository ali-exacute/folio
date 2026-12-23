import type { GitHubConfig } from '../../types';
import { db } from './db';
import { normalizeSkillsPath } from '../skills/github';

const CONFIG_KEY = 'folio.github.v1';
const SESSION_TOKEN_KEY = 'folio.github.token.session.v1';
const PERSIST_TOKEN_KEY = 'github.token';

export function defaultGitHubConfig(): GitHubConfig {
  const repo = (import.meta.env.VITE_GITHUB_REPO || '').trim();
  const branch = (import.meta.env.VITE_GITHUB_BRANCH || 'main').trim() || 'main';
  const skillsPath = normalizeSkillsPath(import.meta.env.VITE_GITHUB_SKILLS_PATH || 'skills');
  return { repo, branch, skillsPath, rememberToken: false };
}

export function loadGitHubConfig(): GitHubConfig {
  const fallback = defaultGitHubConfig();
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<GitHubConfig>;
    return {
      repo: typeof parsed.repo === 'string' && parsed.repo.trim() ? parsed.repo.trim() : fallback.repo,
      branch: typeof parsed.branch === 'string' && parsed.branch.trim() ? parsed.branch.trim() : fallback.branch,
      skillsPath: typeof parsed.skillsPath === 'string' ? normalizeSkillsPath(parsed.skillsPath) : fallback.skillsPath,
      rememberToken: typeof parsed.rememberToken === 'boolean' ? parsed.rememberToken : fallback.rememberToken,
    };
  } catch { return fallback; }
}

export function saveGitHubConfig(config: GitHubConfig): void {
  try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); } catch { /* config is optional to persist */ }
}

export function clearGitHubConfig(): void {
  try { localStorage.removeItem(CONFIG_KEY); } catch { /* ignore */ }
}

export async function loadGitHubToken(config: GitHubConfig): Promise<string> {
  if (config.rememberToken) {
    try {
      const row = await db.kv.get(PERSIST_TOKEN_KEY);
      if (typeof row?.value === 'string') return row.value;
    } catch { /* fall back to the session copy */ }
  }
  try { return sessionStorage.getItem(SESSION_TOKEN_KEY) || ''; } catch { return ''; }
}

export async function saveGitHubToken(token: string, remember: boolean): Promise<void> {
  if (!token) {
    try { sessionStorage.removeItem(SESSION_TOKEN_KEY); } catch { /* ignore */ }
    try { await db.kv.delete(PERSIST_TOKEN_KEY); } catch { /* ignore */ }
    return;
  }
  if (remember) {
    try {
      await db.kv.put({ key: PERSIST_TOKEN_KEY, value: token });
      try { sessionStorage.removeItem(SESSION_TOKEN_KEY); } catch { /* ignore */ }
      return;
    } catch { /* fall back to this tab */ }
  }
  try { sessionStorage.setItem(SESSION_TOKEN_KEY, token); } catch { /* ignore */ }
  try { await db.kv.delete(PERSIST_TOKEN_KEY); } catch { /* ignore */ }
}

export async function clearGitHubToken(): Promise<void> {
  try { sessionStorage.removeItem(SESSION_TOKEN_KEY); } catch { /* ignore */ }
  try { await db.kv.delete(PERSIST_TOKEN_KEY); } catch { /* ignore */ }
}
