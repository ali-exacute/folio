import { useEffect, useMemo, useState } from 'react';
import type { ArtifactKind } from '../../types';
import { Markdown } from '../../components/Markdown';
import { buildStaticPreviewDocument } from './sanitize';

function fenceFor(content: string): string {
  let max = 0;
  for (const match of content.matchAll(/`+/g)) max = Math.max(max, match[0].length);
  return '`'.repeat(Math.max(3, max + 1));
}

export function ArtifactPreview({ kind, language, content, title }: { kind: ArtifactKind; language: string; content: string; title: string }) {
  const [url, setUrl] = useState('');
  const documentHtml = useMemo(() => (kind === 'html' || kind === 'svg' ? buildStaticPreviewDocument(content, kind) : ''), [kind, content]);
  useEffect(() => {
    if (!documentHtml) { setUrl(''); return; }
    const blob = new Blob([documentHtml], { type: 'text/html' });
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [documentHtml]);

  if (kind === 'html' || kind === 'svg') {
    return (
      <div className="artifact-preview-frame-wrap">
        {url ? <iframe className="artifact-preview-frame" src={url} sandbox="" title={title + ' preview'} referrerPolicy="no-referrer" /> : <div className="artifact-preview-loading">Preparing static preview…</div>}
        <p className="artifact-preview-note">Static preview. Scripts, forms, navigation, and remote assets are blocked. Inline CSS and data: images work.</p>
      </div>
    );
  }
  if (kind === 'markdown') return <div className="artifact-preview-document"><Markdown text={content} /></div>;
  const fence = fenceFor(content);
  const safeLanguage = (language || 'text').replace(/[^A-Za-z0-9+#._-]/g, '').slice(0, 40) || 'text';
  return <div className="artifact-preview-code"><Markdown text={fence + safeLanguage + '\n' + content + '\n' + fence} /></div>;
}
