import type { MessageNode, Reference, Thread } from '../../types';
import { getPath } from './tree';

function quote(text: string): string {
  return text.split('\n').map((line) => '> ' + line).join('\n');
}

export function threadToMarkdown(thread: Thread, nodes: Record<string, MessageNode>, references: Reference[] = []): string {
  const path = getPath(nodes, thread.activeLeafId);
  const lines: string[] = ['# ' + thread.title, '', '_Exported from Folio on ' + new Date().toLocaleString() + '._', ''];
  if (thread.systemPrompt.trim()) lines.push('## Instructions', '', thread.systemPrompt.trim(), '');
  const enabledRefs = references.filter((reference) => reference.threadId === thread.id && reference.enabled);
  if (enabledRefs.length) {
    lines.push('## References', '');
    for (const reference of enabledRefs) lines.push('### ' + reference.title, '', reference.text, '');
  }
  for (const node of path) {
    if (node.role === 'user') {
      lines.push('## You', '');
      if (node.text.trim()) lines.push(node.text, '');
      if (node.attachments.length) lines.push('_Attachments: ' + node.attachments.length + '_', '');
    } else {
      lines.push('## Assistant' + (node.model ? ' · ' + node.model.modelId : ''), '');
      if (node.reasoning?.trim()) lines.push('**Reasoning**', '', quote(node.reasoning.trim()), '');
      if (node.status === 'error') lines.push('_Reply failed: ' + (node.error || 'Unknown error') + '_', '');
      else if (node.text.trim()) lines.push(node.text, '');
      if (node.status === 'stopped') lines.push('_Stopped before completion._', '');
    }
  }
  return lines.join('\n').trimEnd() + '\n';
}
