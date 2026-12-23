import type { MessageNode, Thread } from '../../types';

export function nodesForThread(nodes: Record<string, MessageNode>, threadId: string): MessageNode[] {
  return Object.values(nodes).filter((node) => node.threadId === threadId);
}

export function getPath(nodes: Record<string, MessageNode>, leafId: string | null | undefined): MessageNode[] {
  if (!leafId) return [];
  const path: MessageNode[] = [];
  const seen = new Set<string>();
  let current: MessageNode | undefined = nodes[leafId];
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.push(current);
    const parent: MessageNode | undefined = current.parentId ? nodes[current.parentId] : undefined;
    current = parent && parent.threadId === current.threadId ? parent : undefined;
  }
  return path.reverse();
}

export function getChildren(nodes: Record<string, MessageNode>, parentId: string | null, threadId: string): MessageNode[] {
  return Object.values(nodes)
    .filter((node) => node.threadId === threadId && node.parentId === parentId)
    .sort((a, b) => a.createdAt - b.createdAt);
}

export function getSiblings(nodes: Record<string, MessageNode>, node: MessageNode): MessageNode[] {
  return getChildren(nodes, node.parentId, node.threadId);
}

export function latestDescendant(nodes: Record<string, MessageNode>, nodeId: string): string {
  let current = nodeId;
  for (let i = 0; i < 1000; i += 1) {
    const threadId = nodes[current]?.threadId;
    const children = Object.values(nodes).filter((node) => node.parentId === current && node.threadId === threadId);
    if (children.length === 0) return current;
    children.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    current = children[children.length - 1].id;
  }
  return current;
}

export function siblingInfo(nodes: Record<string, MessageNode>, node: MessageNode): { index: number; count: number; siblings: MessageNode[] } {
  const siblings = getSiblings(nodes, node);
  return { index: Math.max(0, siblings.findIndex((n) => n.id === node.id)), count: siblings.length, siblings };
}

export function hasStreamingNode(nodes: Record<string, MessageNode>, threadId: string): boolean {
  return Object.values(nodes).some((node) => node.threadId === threadId && node.status === 'streaming');
}

export function activePath(thread: Thread, nodes: Record<string, MessageNode>): MessageNode[] {
  return getPath(nodes, thread.activeLeafId);
}

export function validateTree(threadId: string, nodes: Record<string, MessageNode>): string[] {
  const errors: string[] = [];
  for (const node of Object.values(nodes)) {
    if (node.threadId !== threadId) continue;
    if (node.parentId && (!nodes[node.parentId] || nodes[node.parentId].threadId !== node.threadId)) errors.push('Missing parent for ' + node.id);
    const seen = new Set<string>();
    let current: MessageNode | undefined = node;
    while (current) {
      if (seen.has(current.id)) {
        errors.push('Cycle at ' + current.id);
        break;
      }
      seen.add(current.id);
      current = current.parentId ? nodes[current.parentId] : undefined;
    }
  }
  return errors;
}

export function pathText(path: MessageNode[]): string {
  return path.map((node) => node.text).join('\n');
}
