import { useState } from 'react';
import { AlertCircle, Check, ChevronLeft, ChevronRight, Copy, GitBranch, Pencil, RefreshCw, RotateCcw, Square } from 'lucide-react';
import type { MessageNode } from '../../types';
import { useApp } from '../../store/app';
import { Markdown } from '../../components/Markdown';
import { ReasoningPanel } from '../../components/Reasoning';
import { AttachmentList } from '../../components/AttachmentView';
import { siblingInfo } from '../../lib/chat/tree';
import { regenerateNode, retryNode, stopNode } from '../../lib/chat/runtime';
import { copyText } from '../../lib/ui/clipboard';
import { formatDateTime } from '../../lib/format';

function finishNotice(reason?: string): string | null {
  if (!reason) return null;
  const value = reason.toLowerCase();
  if (value === 'length' || value === 'max_tokens' || value === 'max_output_tokens') return 'Stopped at the output limit. Increase Max output in Generation, then regenerate.';
  if (value === 'content_filter' || value === 'safety' || value === 'recitation' || value === 'blocklist' || value === 'prohibited_content') return 'The provider ended this reply with its safety filter.';
  return null;
}

export function Message({ node, onEdit, onBranch }: {
  node: MessageNode;
  onEdit?: (node: MessageNode) => void;
  onBranch?: (node: MessageNode) => void;
}) {
  const nodes = useApp((state) => state.nodes);
  const switchSibling = useApp((state) => state.switchSibling);
  const pushToast = useApp((state) => state.pushToast);
  const [copied, setCopied] = useState(false);
  const siblings = siblingInfo(nodes, node);
  const notice = node.role === 'assistant' ? finishNotice(node.finishReason) : null;
  const streaming = node.status === 'streaming';

  const copy = async () => {
    const ok = await copyText(node.text || node.reasoning || '');
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
      pushToast('Copied to clipboard.', 'success');
    } else pushToast('Clipboard was blocked. Use the copy dialog.', 'error');
  };

  const branchNav = siblings.count > 1 ? (
    <div className="branch-nav" aria-label="Message versions">
      <button type="button" className="branch-btn" onClick={() => void switchSibling(node.id, -1)} aria-label="Previous version"><ChevronLeft size={14} /></button>
      <span>{siblings.index + 1} / {siblings.count}</span>
      <button type="button" className="branch-btn" onClick={() => void switchSibling(node.id, 1)} aria-label="Next version"><ChevronRight size={14} /></button>
    </div>
  ) : null;

  if (node.role === 'user') {
    return (
      <article className="message message-user">
        <div className="message-head user-head">
          <span className="message-author">You</span>
          <time className="message-time" dateTime={new Date(node.createdAt).toISOString()}>{formatDateTime(node.createdAt)}</time>
          {branchNav}
        </div>
        <div className="user-bubble">
          <AttachmentList ids={node.attachments} />
          {node.text ? <div className="user-text">{node.text}</div> : null}
        </div>
        <div className="message-actions user-actions">
          <button type="button" className="action-btn" onClick={() => void copy()} title="Copy message" aria-label="Copy message">{copied ? <Check size={14} /> : <Copy size={14} />}</button>
          {onEdit ? <button type="button" className="action-btn" onClick={() => onEdit(node)} title="Edit and branch" aria-label="Edit and branch"><Pencil size={14} /></button> : null}
          {onBranch ? <button type="button" className="action-btn" onClick={() => onBranch(node)} title="Branch from here" aria-label="Branch from here"><GitBranch size={14} /></button> : null}
        </div>
      </article>
    );
  }

  return (
    <article className={'message message-assistant' + (streaming ? ' is-streaming' : '')}>
      <div className="message-head">
        <span className="assistant-mark" aria-hidden="true">f</span>
        <span className="message-author">{node.model?.modelId || 'Assistant'}</span>
        {node.model?.connectionName ? <span className="message-connection">{node.model.connectionName}</span> : null}
        <time className="message-time" dateTime={new Date(node.createdAt).toISOString()}>{formatDateTime(node.createdAt)}</time>
        {branchNav}
      </div>
      <ReasoningPanel reasoning={node.reasoning} streaming={streaming} hasText={Boolean(node.text)} />
      {streaming && !node.text && !node.reasoning ? <div className="thinking-line"><span className="thinking-dots" aria-hidden="true"><i /><i /><i /></span> Waiting for the first token…</div> : null}
      {node.text ? <Markdown text={node.text} className={streaming ? 'is-streaming' : ''} /> : null}
      {streaming && node.text ? <span className="stream-caret" aria-hidden="true" /> : null}
      {node.status === 'error' ? (
        <div className="error-box" role="alert">
          <AlertCircle size={17} />
          <div><strong>Reply failed</strong><p>{node.error || 'The request failed.'}</p></div>
          <button type="button" className="btn btn-small" onClick={() => void retryNode(node.id)}><RotateCcw size={13} /> Retry</button>
        </div>
      ) : null}
      {node.status === 'stopped' ? <div className="status-note">Stopped before completion. Regenerate for a complete reply.</div> : null}
      {notice && node.status !== 'error' ? <div className="status-note">{notice}</div> : null}
      <div className="message-actions">
        {streaming ? <button type="button" className="action-btn" onClick={() => stopNode(node.id)} title="Stop" aria-label="Stop generating"><Square size={13} fill="currentColor" /></button> : null}
        {!streaming ? <button type="button" className="action-btn" onClick={() => void copy()} title="Copy reply" aria-label="Copy reply">{copied ? <Check size={14} /> : <Copy size={14} />}</button> : null}
        {!streaming && node.status !== 'error' ? <button type="button" className="action-btn" onClick={() => void regenerateNode(node.id)} title="Regenerate" aria-label="Regenerate reply"><RefreshCw size={14} /></button> : null}
        {node.status === 'error' ? <button type="button" className="action-btn" onClick={() => void retryNode(node.id)} title="Retry" aria-label="Retry reply"><RotateCcw size={14} /></button> : null}
        {onBranch ? <button type="button" className="action-btn" onClick={() => onBranch(node)} title="Branch from here" aria-label="Branch from here"><GitBranch size={14} /></button> : null}
      </div>
    </article>
  );
}
