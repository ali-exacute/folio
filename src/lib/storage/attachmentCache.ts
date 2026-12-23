import type { Attachment } from '../../types';

const cache = new Map<string, Attachment>();

export function rememberAttachment(attachment: Attachment): void {
  cache.set(attachment.id, attachment);
}

export function forgetAttachment(id: string): void {
  cache.delete(id);
}

export function getCachedAttachment(id: string): Attachment | undefined {
  return cache.get(id);
}

export function clearAttachmentCache(): void {
  cache.clear();
}
