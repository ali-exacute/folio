interface ActiveRun {
  controller: AbortController;
  threadId: string;
}

const runs = new Map<string, ActiveRun>();

export function registerRun(nodeId: string, threadId: string, controller: AbortController): void {
  const previous = runs.get(nodeId);
  if (previous) previous.controller.abort();
  runs.set(nodeId, { controller, threadId });
}

export function unregisterRun(nodeId: string): void {
  runs.delete(nodeId);
}

export function abortRun(nodeId: string): boolean {
  const run = runs.get(nodeId);
  if (!run) return false;
  run.controller.abort();
  return true;
}

export function abortThreadRuns(threadId: string): void {
  for (const [nodeId, run] of Array.from(runs.entries())) {
    if (run.threadId === threadId) {
      run.controller.abort();
      runs.delete(nodeId);
    }
  }
}

export function abortAllRuns(): void {
  for (const run of runs.values()) run.controller.abort();
  runs.clear();
}

export function runningCount(): number {
  return runs.size;
}

export function isNodeRunning(nodeId: string): boolean {
  return runs.has(nodeId);
}
