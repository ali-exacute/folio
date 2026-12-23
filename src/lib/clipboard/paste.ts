import type { SecretRecord } from '../../types';

export type PasteMode = 'text' | 'files' | 'mixed' | 'html-image' | 'empty';

export interface ClipboardRead {
  text: string;
  files: File[];
  htmlImageDataUrl: string | null;
  mode: PasteMode;
  shouldPreventDefault: boolean;
}

function safeGet(data: DataTransfer, type: string): string {
  try { return data.getData(type) || ''; } catch { return ''; }
}

function fileItems(data: DataTransfer): File[] {
  const files: File[] = [];
  try {
    if (data.items && data.items.length) {
      for (let i = 0; i < data.items.length; i += 1) {
        const item = data.items[i];
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
    }
  } catch { /* fall through to files */ }
  if (files.length > 0) return files;
  try {
    if (data.files) return Array.from(data.files);
  } catch { /* empty */ }
  return [];
}

export function findDataUrlImage(html: string): string | null {
  if (!html) return null;
  try {
    if (typeof DOMParser !== 'undefined') {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const images = Array.from(doc.querySelectorAll('img'));
      for (const img of images) {
        const src = img.getAttribute('src') || '';
        if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(src)) return src;
      }
      return null;
    }
  } catch { /* fall through */ }
  const match = html.match(/src=["'](data:image\/(?:png|jpeg|jpg|webp|gif);base64,[^"']+)["']/i);
  return match ? match[1] : null;
}

export function readClipboard(data: DataTransfer | null): ClipboardRead {
  if (!data) return { text: '', files: [], htmlImageDataUrl: null, mode: 'empty', shouldPreventDefault: false };
  const text = safeGet(data, 'text/plain');
  const files = fileItems(data);
  const htmlImageDataUrl = files.length === 0 ? findDataUrlImage(safeGet(data, 'text/html')) : null;
  const meaningfulText = text.replace(/\uFFFC/g, '').trim().length > 0;
  let mode: PasteMode = 'empty';
  if (files.length > 0 && meaningfulText) mode = 'mixed';
  else if (files.length > 0) mode = 'files';
  else if (htmlImageDataUrl && meaningfulText) mode = 'mixed';
  else if (htmlImageDataUrl) mode = 'html-image';
  else if (meaningfulText || text.length > 0) mode = 'text';
  return {
    text, files, htmlImageDataUrl, mode,
    shouldPreventDefault: mode === 'files' || mode === 'html-image',
  };
}

export function isTextLikeFile(file: File): boolean {
  if (file.type && file.type.startsWith('text/')) return true;
  if (file.type === 'application/json' || file.type === 'application/xml' || file.type === 'application/x-yaml') return true;
  return /\.(md|markdown|txt|json|jsonl|csv|tsv|xml|yaml|yml|log|html?|css|js|jsx|ts|tsx|py|java|c|cpp|h|hpp|cs|go|rs|rb|php|sh|sql|toml|ini|env)$/i.test(file.name || '');
}

export function isImageLikeFile(file: File): boolean {
  return Boolean(file.type && file.type.toLowerCase().startsWith('image/'));
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, body] = dataUrl.split(',');
  const mime = /data:([^;]+)/.exec(header)?.[1] || 'application/octet-stream';
  if (!body) return new Blob([], { type: mime });
  if (/;base64/i.test(header)) {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }
  return new Blob([decodeURIComponent(body)], { type: mime });
}

export function dataUrlToFile(dataUrl: string, name = 'Pasted image'): File {
  const blob = dataUrlToBlob(dataUrl);
  return new File([blob], name, { type: blob.type });
}

export function clipboardTextForSecrets(secret: SecretRecord): string {
  return JSON.stringify({ apiKey: secret.apiKey ? '[redacted]' : '', headers: Object.keys(secret.headers || {}) });
}