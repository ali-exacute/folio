import { lazy, Suspense } from 'react';
import type { NodeStatus } from '../types';

const LazyRenderer = lazy(() => import('./MarkdownRenderer').then((module) => ({ default: module.MarkdownRenderer })));

export interface ArtifactBlockContext { threadId: string; nodeId: string; status: NodeStatus }

export function Markdown({ text, className = '', artifactContext }: { text: string; className?: string; artifactContext?: ArtifactBlockContext }) {
  return (
    <Suspense fallback={<div className={'markdown ' + className}><p>{text}</p></div>}>
      <LazyRenderer text={text} className={className} artifactContext={artifactContext} />
    </Suspense>
  );
}
