import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseSkillFile } from '../../src/lib/skills/markdown';

const root = process.cwd();
const skillsDir = path.join(root, 'skills');

describe('project chat skills', () => {
  it('ships valid, uniquely named SKILL.md folders', () => {
    const folders = readdirSync(skillsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
    expect(folders).toEqual(['code-review', 'frontend-design', 'web-research']);
    for (const slug of folders) {
      const raw = readFileSync(path.join(skillsDir, slug, 'SKILL.md'), 'utf8');
      const parsed = parseSkillFile(raw, slug);
      expect(parsed.ok, slug).toBe(true);
    }
  });

  it('keeps the upstream license and pinned provenance beside the vendored skill', () => {
    const skillDir = path.join(skillsDir, 'frontend-design');
    expect(existsSync(path.join(skillDir, 'LICENSE.txt'))).toBe(true);
    const license = readFileSync(path.join(skillDir, 'LICENSE.txt'), 'utf8');
    expect(license).toContain('Apache License');
    expect(license).toContain('Version 2.0, January 2004');
    const notices = readFileSync(path.join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8');
    expect(notices).toContain('https://github.com/anthropics/skills');
    expect(notices).toContain('719bc4d770751e89b8937629f83a2f87bcdef070');
    expect(notices).toContain('skills/frontend-design');
  });
});
