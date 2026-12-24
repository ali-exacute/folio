import { AlertTriangle, ExternalLink, Globe } from 'lucide-react';
import type { WebSearchSnapshot, WebSource } from '../types';

function safeUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}

function SourceRow({ source }: { source: WebSource }) {
  const href = safeUrl(source.url);
  if (!href) return null;
  let host = '';
  try { host = new URL(href).hostname.replace(/^www\./, ''); } catch { /* the URL was checked above */ }
  return (
    <li className="web-source-row">
      <a href={href} target="_blank" rel="noopener noreferrer">
        <span className="web-source-title">{source.title}<ExternalLink size={12} aria-hidden="true" /></span>
        <span className="web-source-host">{host}{source.source ? ' · ' + source.source : ''}</span>
        {source.snippet ? <span className="web-source-snippet">{source.snippet}</span> : null}
      </a>
    </li>
  );
}

export function WebSources({ web, pending = false }: { web?: WebSearchSnapshot; pending?: boolean }) {
  if (!web && pending) {
    return <div className="web-search-status is-searching" role="status"><Globe size={14} aria-hidden="true" /><span>Searching the web with Mwmbl…</span></div>;
  }
  if (!web) return null;
  if (web.status === 'used' && web.sources.length) {
    return (
      <details className="web-sources">
        <summary><Globe size={14} aria-hidden="true" /><span>Web sources</span><span className="web-source-count">{web.sources.length}</span></summary>
        <div className="web-sources-body">
          <p className="web-search-query">Mwmbl · “{web.query}”</p>
          <ol>{web.sources.map((source, index) => <SourceRow key={source.url + ':' + index} source={source} />)}</ol>
        </div>
      </details>
    );
  }
  const message = web.status === 'omitted'
    ? 'Web results did not fit this model’s context, so this reply answered without them.'
    : web.status === 'empty'
      ? 'Mwmbl found no usable results. This reply answered without web results.'
      : 'Web search was unavailable. This reply answered without web results.';
  return (
    <div className="web-search-status" role="status">
      <AlertTriangle size={14} aria-hidden="true" />
      <span>{message}{web.status === 'failed' && web.error ? ' ' + web.error : ''}</span>
    </div>
  );
}

