import { AlertCircle, Check, ChevronRight, Square } from 'lucide-react';
import { useApp } from '../../store/app';
import type { MessageNode } from '../../types';
import { Markdown } from '../../components/Markdown';
import { ReasoningPanel } from '../../components/Reasoning';
import { WebSources } from '../../components/WebSources';
import { getChildren } from '../../lib/chat/tree';
import { stopThread } from '../../lib/chat/runtime';

export function ComparePanel({ threadId, parentId, groupId }: { threadId: string; parentId: string; groupId: string }) {
  const nodes = useApp((state) => state.nodes);
  const setActiveLeaf = useApp((state) => state.setActiveLeaf);
  const setCompareView = useApp((state) => state.setCompareView);
  const selectModel = useApp((state) => state.selectModel);
  const thread = useApp((state) => state.threads.find((item) => item.id === threadId));
  const columns: MessageNode[] = getChildren(nodes, parentId, threadId).filter((node) => node.compareGroupId === groupId);
  const anyStreaming = columns.some((node) => node.status === 'streaming');

  const keep = async (node: MessageNode) => {
    await setActiveLeaf(threadId, node.id);
    if (node.model?.profileKey) await selectModel(node.model.profileKey);
    setCompareView(null);
  };

  return (
    <section className="compare-panel" aria-label="Model comparison">
      <div className="compare-head">
        <div>
          <h2>Compare responses</h2>
          <p>{columns.length} models answered the same prompt. Keep the one that should stay on the active branch.</p>
        </div>
        <div className="compare-head-actions">
          {anyStreaming ? <button type="button" className="btn btn-small" onClick={() => stopThread(threadId)}><Square size={12} fill="currentColor" /> Stop all</button> : null}
          <button type="button" className="btn btn-small" onClick={() => setCompareView(null)}>Close comparison</button>
        </div>
      </div>
      <div className="compare-grid">
        {columns.map((node) => {
          const streaming = node.status === 'streaming';
          const webSearching = Boolean(node.webSearches?.some((item) => item.status === 'searching'));
          const isActive = thread?.activeLeafId === node.id;
          return (
            <article key={node.id} className={'compare-column' + (isActive ? ' is-active' : '') + (streaming ? ' is-streaming' : '')}>
              <header className="compare-column-head">
                <div>
                  <h3>{node.model?.modelId || 'Model'}</h3>
                  <span>{node.model?.connectionName}</span>
                </div>
                {isActive ? <span className="compare-current"><Check size={13} /> Active</span> : null}
              </header>
              <ReasoningPanel reasoning={node.reasoning} streaming={streaming} hasText={Boolean(node.text)} />
              <WebSources web={node.webSearch} searches={node.webSearches} />
              {streaming && !node.text && !node.reasoning && !webSearching ? <div className="thinking-line"><span className="thinking-dots" aria-hidden="true"><i /><i /><i /></span> Waiting for the first token…</div> : null}
              {node.text ? <Markdown text={node.text} className={streaming ? 'is-streaming' : ''} /> : null}
              {node.status === 'error' ? <div className="error-box" role="alert"><AlertCircle size={16} /><div><strong>Reply failed</strong><p>{node.error}</p></div></div> : null}
              {node.status === 'stopped' ? <div className="status-note">Stopped before completion.</div> : null}
              <footer className="compare-column-foot">
                <button type="button" className="btn btn-small" onClick={() => void keep(node)} disabled={streaming || node.status === 'error'}>
                  Keep this response <ChevronRight size={14} />
                </button>
              </footer>
            </article>
          );
        })}
      </div>
    </section>
  );
}
