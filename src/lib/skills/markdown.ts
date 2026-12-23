import { parse, stringify } from 'yaml';

export const SKILL_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SKILL_NAME_MAX = 64;
export const SKILL_DESCRIPTION_MAX = 1024;

export function validateSkillSlug(slug: string): string | null {
  if (!slug) return 'Skill name is required.';
  if (slug.length > SKILL_NAME_MAX) return 'Skill name must be 64 characters or fewer.';
  if (!SKILL_SLUG_RE.test(slug)) return 'Use lowercase letters, numbers, and single hyphens only.';
  return null;
}

export function validateSkillDescription(description: string): string | null {
  const clean = description.trim();
  if (!clean) return 'Describe what the skill does and when to use it.';
  if (clean.length > SKILL_DESCRIPTION_MAX) return 'The description must be 1024 characters or fewer.';
  return null;
}

export function slugFromSkillName(name: string): string {
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-').slice(0, SKILL_NAME_MAX).replace(/-+$/g, '');
}

export interface ParsedSkill {
  name: string;
  description: string;
  body: string;
  frontmatter: Record<string, unknown>;
}

export function parseSkillFile(raw: string, expectedSlug?: string): { ok: true; skill: ParsedSkill } | { ok: false; error: string } {
  const text = raw.replace(/^\uFEFF/, '');
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!match) return { ok: false, error: 'SKILL.md must start with YAML frontmatter between --- lines.' };
  let frontmatter: unknown;
  try { frontmatter = parse(match[1]); } catch (error) {
    return { ok: false, error: 'The frontmatter is not valid YAML: ' + (error instanceof Error ? error.message : 'parse error') };
  }
  if (!frontmatter || typeof frontmatter !== 'object' || Array.isArray(frontmatter)) return { ok: false, error: 'The frontmatter must be a YAML mapping.' };
  const data = frontmatter as Record<string, unknown>;
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  const description = typeof data.description === 'string' ? data.description.trim() : '';
  const slugError = validateSkillSlug(name);
  if (slugError) return { ok: false, error: 'Frontmatter name: ' + slugError };
  if (expectedSlug && name !== expectedSlug) return { ok: false, error: 'The frontmatter name must match its folder (' + expectedSlug + ').' };
  const descriptionError = validateSkillDescription(description);
  if (descriptionError) return { ok: false, error: 'Frontmatter description: ' + descriptionError };
  return { ok: true, skill: { name, description, body: match[2].trim(), frontmatter: data } };
}

export function serializeSkillFile(draft: { slug: string; description: string; body: string; frontmatter?: Record<string, unknown> }): string {
  const rest = { ...(draft.frontmatter || {}) };
  delete rest.name;
  delete rest.description;
  const data = { name: draft.slug, description: draft.description.trim(), ...rest };
  let yaml = stringify(data, { lineWidth: 0 }).trimEnd();
  if (yaml.startsWith('---\n')) yaml = yaml.slice(4);
  if (yaml.endsWith('\n...')) yaml = yaml.slice(0, -4);
  return '---\n' + yaml + '\n---\n\n' + draft.body.trim() + '\n';
}
