import {
  MAX_IMAGE_EDGE, MAX_IMAGE_INPUT_BYTES, MAX_IMAGE_OUTPUT_BYTES, MAX_TEXT_ATTACHMENT_BYTES,
  MAX_TEXT_ATTACHMENT_CHARS,
} from '../constants';
import { isTextLikeFile } from '../clipboard/paste';

export class AttachmentError extends Error {
  constructor(message: string) { super(message); this.name = 'AttachmentError'; }
}

export function sniffImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 6) {
    const sig = String.fromCharCode(...bytes.slice(0, 6));
    if (sig === 'GIF87a' || sig === 'GIF89a') return 'image/gif';
  }
  if (bytes.length >= 12) {
    const riff = String.fromCharCode(...bytes.slice(0, 4));
    const webp = String.fromCharCode(...bytes.slice(8, 12));
    if (riff === 'RIFF' && webp === 'WEBP') return 'image/webp';
  }
  return null;
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new AttachmentError('This browser could not prepare the image for sending.'));
    }, type, quality);
  });
}

export interface ProcessedImage {
  blob: Blob;
  mime: string;
  width: number;
  height: number;
  name: string;
}

export async function processImageBlob(blob: Blob, originalName?: string): Promise<ProcessedImage> {
  if (blob.size > MAX_IMAGE_INPUT_BYTES) {
    throw new AttachmentError('That image is larger than ' + Math.round(MAX_IMAGE_INPUT_BYTES / 1024 / 1024) + ' MB. Copy a smaller screenshot or crop it first.');
  }
  const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const sniffed = sniffImageMime(head);
  const declared = (blob.type || '').toLowerCase();
  const sourceMime = sniffed || declared;
  if (declared === 'image/svg+xml' || sourceMime === 'image/svg+xml') {
    throw new AttachmentError('SVG images are not accepted. Copy a raster screenshot instead.');
  }
  if (!sniffed) {
    throw new AttachmentError('That image format is not supported. Paste a PNG, JPEG, WebP, or GIF image.');
  }
  if (typeof createImageBitmap !== 'function') {
    throw new AttachmentError('This browser cannot decode images. Try a current Chromium or Edge browser.');
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    throw new AttachmentError('That image could not be decoded. It may be truncated or corrupt.');
  }
  try {
    const width = bitmap.width;
    const height = bitmap.height;
    if (!width || !height) throw new AttachmentError('That image has no readable dimensions.');
    if (width > 12000 || height > 12000) throw new AttachmentError('That image is too large to decode safely. Crop or resize it first.');
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new AttachmentError('This browser could not prepare the image for sending.');
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    const preferred = sourceMime === 'image/png' ? 'image/png' : 'image/jpeg';
    let output = await canvasToBlob(canvas, preferred, preferred === 'image/jpeg' ? 0.88 : undefined);
    if (output.size > MAX_IMAGE_OUTPUT_BYTES) {
      // PNG screenshots can be large. Fall back to a high-quality JPEG with a white matte.
      const matte = document.createElement('canvas');
      matte.width = targetW;
      matte.height = targetH;
      const mctx = matte.getContext('2d');
      if (!mctx) throw new AttachmentError('This browser could not compress the image.');
      mctx.fillStyle = '#ffffff';
      mctx.fillRect(0, 0, targetW, targetH);
      mctx.drawImage(bitmap, 0, 0, targetW, targetH);
      output = await canvasToBlob(matte, 'image/jpeg', 0.82);
    }
    if (output.size > MAX_IMAGE_OUTPUT_BYTES) {
      throw new AttachmentError('That image is still too large after resizing. Copy a smaller screenshot.');
    }
    const name = (originalName && originalName.trim()) || 'Pasted image.' + (output.type === 'image/png' ? 'png' : 'jpg');
    return { blob: output, mime: output.type, width: targetW, height: targetH, name };
  } finally {
    bitmap.close();
  }
}

export interface ProcessedText {
  blob: Blob;
  mime: string;
  name: string;
  size: number;
  text: string;
}

export async function processTextFile(file: File): Promise<ProcessedText> {
  if (!isTextLikeFile(file)) throw new AttachmentError('Only text-like files can be attached. Copy the content and paste it as text, or paste a screenshot.');
  if (file.size > MAX_TEXT_ATTACHMENT_BYTES) {
    throw new AttachmentError('That text file is larger than ' + Math.round(MAX_TEXT_ATTACHMENT_BYTES / 1024) + ' KB. Split it or paste the relevant section into the message.');
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    throw new AttachmentError('That text file could not be read. Copy its content and paste it instead.');
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.length > MAX_TEXT_ATTACHMENT_CHARS) {
    throw new AttachmentError('That text is longer than ' + MAX_TEXT_ATTACHMENT_CHARS.toLocaleString() + ' characters. Split it into smaller references.');
  }
  if (text.includes('\u0000')) throw new AttachmentError('That file looks binary, not text.');
  return { blob: new Blob([text], { type: 'text/plain' }), mime: 'text/plain', name: file.name || 'Pasted text.txt', size: file.size, text };
}

export function readFileAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read this file.'));
    reader.readAsDataURL(blob);
  });
}

export function blobToBase64(blob: Blob): Promise<{ base64: string; mime: string }> {
  return readFileAsDataUrl(blob).then((url) => {
    const comma = url.indexOf(',');
    return { mime: blob.type || url.slice(5, url.indexOf(';')) || 'application/octet-stream', base64: url.slice(comma + 1) };
  });
}
