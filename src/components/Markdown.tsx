import { lazy, Suspense } from 'react';

const LazyRenderer = lazy(() => import('./MarkdownRenderer').then((module) => ({ default: module.MarkdownRenderer })));

export function Markdown({ text, className = '' }: { text: string; className?: string }) {
  return (
    <Suspense fallback={<div className={'markdown ' + className}><p>{text}</p></div>}>
      <LazyRenderer text={text} className={className} />
    </Suspense>
  );
}
