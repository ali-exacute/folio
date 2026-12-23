import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import { z } from 'zod';
import type { SharePayload } from '../../types';

export const SHARE_MAX_CHARS = 24000;
export const SHARE_MAX_COMPRESSED_BYTES = 18000;
export const SHARE_MAX_DECOMPRESSED_BYTES = 1000000;

const shareMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().max(200000),
  modelId: z.string().max(200).optional(),
  reasoning: z.string().max(200000).optional(),
  attachmentsOmitted: z.boolean().optional(),
}).strict();

const shareArtifactSchema = z.object({
  kind: z.enum(['html', 'svg', 'markdown', 'code']),
  language: z.string().max(40).regex(/^[A-Za-z0-9+#._-]*$/),
  title: z.string().max(200),
  content: z.string().max(300000),
}).strict();

export const sharePayloadSchema = z.object({
  v: z.literal(1),
  title: z.string().max(200),
  createdAt: z.string(),
  messages: z.array(shareMessageSchema).min(1).max(200),
  artifacts: z.array(shareArtifactSchema).max(50).optional(),
}).strict();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(value: string): Uint8Array {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('invalid base64url');
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function encodeShareFragment(payload: SharePayload): string {
  const valid = sharePayloadSchema.parse(payload);
  const compressed = deflateSync(strToU8(JSON.stringify(valid)), { level: 9 });
  return '#/s/' + bytesToBase64Url(compressed);
}

export function buildShareUrl(payload: SharePayload, baseUrl: string): string {
  return baseUrl.split('#')[0] + encodeShareFragment(payload);
}

export type ShareDecodeResult = { ok: true; payload: SharePayload } | { ok: false; error: string };

export function decodeShareFragment(fragment: string): ShareDecodeResult {
  const hash = fragment.startsWith('#') ? fragment : '#' + fragment;
  if (!hash.startsWith('#/s/')) return { ok: false, error: 'This is not a Folio share link.' };
  const encoded = hash.slice(4);
  if (!encoded) return { ok: false, error: 'This share link is missing its snapshot.' };
  if (encoded.length > SHARE_MAX_CHARS) return { ok: false, error: 'This share link is too large. The limit is 24,000 characters.' };
  let bytes: Uint8Array;
  try { bytes = base64UrlToBytes(encoded); }
  catch { return { ok: false, error: 'This share link is damaged or truncated. Ask for a fresh copy.' }; }
  if (bytes.length > SHARE_MAX_COMPRESSED_BYTES) return { ok: false, error: 'This share link is too large. The limit is 24,000 characters.' };
  let output: Uint8Array;
  try {
    output = inflateSync(bytes, { out: new Uint8Array(SHARE_MAX_DECOMPRESSED_BYTES + 1) });
  } catch {
    return { ok: false, error: 'This share link is damaged, truncated, or was changed after it was copied.' };
  }
  if (output.length > SHARE_MAX_DECOMPRESSED_BYTES) return { ok: false, error: 'This shared conversation is too large to open safely.' };
  let raw: unknown;
  try { raw = JSON.parse(strFromU8(output)); }
  catch { return { ok: false, error: 'This share link is damaged, truncated, or was changed after it was copied.' }; }
  const parsed = sharePayloadSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'This share link does not contain a valid Folio snapshot.' };
  return { ok: true, payload: parsed.data as SharePayload };
}
