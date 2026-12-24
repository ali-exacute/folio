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

function issueText(web: WebSearchSnapshot): string {
  if (web.status === 'omitted') return 'Web results did not fit this model’s context, so this reply answered without them.';
  if (web.status === 'empty') return 'Mwmbl found no usable results for “' + web.query + '”. The model answered without them.';
  return 'Web search was unavailable. This reply answered without web results.';
}

export function WebSources({ web, searches, pending = false }: { web?: WebSearchSnapshot; searches?: WebSearchSnapshot[]; pending?: boolean }) {
  const items = searches?.length ? searches : web ? [web] : [];
  const searching = pending || items.some((item) => item.status === 'searching');
  const used = items.filter((item) => item.status === 'used' && item.sources.length > 0);
  const issues = items.filter((item) => item.status === 'failed' || item.status === 'empty' || item.status === 'omitted');
  const urls = new Set<string>();
  for (const item of used) for (const source of item.sources) urls.add(source.url);
  return (
    <>
      {searching ? (
        <div className="web-search-status is-searching" role="status"><Globe size={14} aria-hidden="true" /><span>Searching the web with Mwmbl…</span></div>
      ) : null}
      {used.length > 0 ? (
        <details className="web-sources">
          <summary><Globe size={14} aria-hidden="true" /><span>Web sources</span><span className="web-source-count">{urls.size}</span></summary>
          <div className="web-sources-body">
            {used.map((item, index) => (
              <div className="web-search-group" key={item.query + ':' + item.searchedAt + ':' + index}>
                <p className="web-search-query">Mwmbl · “{item.query}”</p>
                <ol>{item.sources.map((source, sourceIndex) => <SourceRow key={source.url + ':' + sourceIndex} source={source} />)}</ol>
              </div>
            ))}
          </div>
        </details>
      ) : null}
      {issues.map((item, index) => (
        <div className="web-search-status" role="status" key={item.status + ':' + item.searchedAt + ':' + index}>
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{issueText(item)}{item.status === 'failed' && item.error ? ' ' + item.error : ''}</span>
        </div>
      ))}
    </>
  );
}
