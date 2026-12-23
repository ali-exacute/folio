import { LARGE_PASTE_CHARS } from './constants';

export function hasMeaningfulText(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.replace(/\uFFFC/g, '').trim().length > 0;
}

export function isLargePaste(value: string): boolean {
  return value.length > LARGE_PASTE_CHARS;
}

export function titleFromText(text: string, hasImages = false): string {
  const first = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[#>*\-\s]+/, '').trim())
    .find((line) => line.length > 0);
  if (!first) return hasImages ? 'Image prompt' : 'New thread';
  const clean = first.replace(/\s+/g, ' ').replace(/[\x60*_~]/g, '').trim();
  return clean.length > 64 ? clean.slice(0, 63).trimEnd() + '…' : clean;
}

export function normalizeGeneratedTitle(raw: string): string | null {
  let value = raw.trim();
  if (!value) return null;
  const fence = /```[^\n]*\n([\s\S]*?)```/.exec(value);
  if (fence) value = fence[1].trim();
  if (value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value) as { title?: unknown };
      if (typeof parsed.title === 'string') value = parsed.title;
    } catch { /* not JSON */ }
  }
  const line = value.split(/\r?\n/).map((part) => part.trim()).find(Boolean) || '';
  let title = line.replace(/\*\*/g, '').replace(/`/g, '').replace(/^#+\s*/, '').replace(/^[-*]\s+/, '').trim();
  title = title.replace(/^(?:title|name)\s*:\s*/i, '').replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').replace(/\s+/g, ' ').trim();
  title = title.replace(/[.。]+$/, '').trim();
  if (!title) return null;
  return title.length > 80 ? title.slice(0, 79).trimEnd() + '…' : title;
}

export function truncateMiddle(value: string, max = 48): string {
  if (value.length <= max) return value;
  const head = Math.ceil((max - 1) / 2);
  const tail = Math.floor((max - 1) / 2);
  return value.slice(0, head) + '…' + value.slice(-tail);
}

export function countWords(value: string): number {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function stripCodeFence(value: string): string {
  return value.replace(/^\x60\x60\x60[^\n]*\n?/, '').replace(/\n?\x60\x60\x60$/, '');
}

export function extractPromptVariables(body: string): string[] {
  const names: string[] = [];
  const re = /\{\{\s*([^{}]+?)\s*\}\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(body))) {
    const name = match[1].trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

export function fillPromptVariables(body: string, values: Record<string, string>): string {
  return body.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_all, raw: string) => values[raw.trim()] ?? '');
}
