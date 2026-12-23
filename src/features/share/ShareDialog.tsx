import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Copy, Link2, ShieldCheck } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { useApp } from '../../store/app';
import { getPath } from '../../lib/chat/tree';
import { copyText } from '../../lib/ui/clipboard';
import { formatCount } from '../../lib/format';
import type { ShareArtifact, SharePayload } from '../../types';
import { buildShareUrl, SHARE_MAX_CHARS } from './codec';

export function ShareDialog() {
  const threadId = useApp((state) => state.shareDialogThreadId);
  const thread = useApp((state) => state.shareDialogThreadId ? state.threads.find((item) => item.id === state.shareDialogThreadId) || null : null);
  const nodes = useApp((state) => state.nodes);
  const artifacts = useApp((state) => state.artifacts);
  const artifactVersions = useApp((state) => state.artifactVersions);
  const ensureArtifactVersions = useApp((state) => state.ensureArtifactVersions);
  const closeShareDialog = useApp((state) => state.closeShareDialog);
  const pushToast = useApp((state) => state.pushToast);

  const [startIndex, setStartIndex] = useState(0);
  const [includeReasoning, setIncludeReasoning] = useState(false);
  const [includeArtifacts, setIncludeArtifacts] = useState(false);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const [building, setBuilding] = useState(false);

  const path = useMemo(() => thread ? getPath(nodes, thread.activeLeafId) : [], [thread, nodes]);
  const threadArtifacts = useMemo(() => thread ? artifacts.filter((artifact) => artifact.threadId === thread.id) : [], [artifacts, thread]);
  const selected = path.slice(Math.min(startIndex, Math.max(0, path.length - 1)));
  const hasAttachments = selected.some((node) => node.attachments.length > 0);
  const over = link.length > SHARE_MAX_CHARS;
  const percent = Math.min(100, Math.round((link.length / SHARE_MAX_CHARS) * 100));

  useEffect(() => {
    setStartIndex(0);
    setIncludeReasoning(false);
    setIncludeArtifacts(false);
    setLink('');
    setError('');
  }, [threadId, thread?.activeLeafId]);

  useEffect(() => {
    if (!thread) return;
    let cancelled = false;
    const build = async () => {
      setBuilding(true);
      try {
        const activePath = getPath(nodes, thread.activeLeafId);
        const included = activePath.slice(Math.min(startIndex, Math.max(0, activePath.length - 1)));
        const messages = included.map((node) => ({
          role: node.role,
          text: node.text,
          ...(node.role === 'assistant' && node.model?.modelId ? { modelId: node.model.modelId } : {}),
          ...(includeReasoning && node.reasoning ? { reasoning: node.reasoning } : {}),
          ...(node.attachments.length ? { attachmentsOmitted: true } : {}),
        })).filter((message) => message.text.trim() || message.attachmentsOmitted);
        if (!messages.length) {
          if (!cancelled) { setLink(''); setError('Choose a message with visible text to share.'); }
          return;
        }
        let sharedArtifacts: ShareArtifact[] | undefined;
        if (includeArtifacts) {
          const list = artifacts.filter((artifact) => artifact.threadId === thread.id);
          for (const artifact of list) await ensureArtifactVersions(artifact.id);
          const current = useApp.getState();
          const built: ShareArtifact[] = [];
          for (const artifact of list) {
            const versions = current.artifactVersions[artifact.id] || [];
            const latest = [...versions].sort((a, b) => b.version - a.version)[0];
            if (latest) built.push({ kind: artifact.kind, language: artifact.language, title: artifact.title, content: latest.content });
          }
          if (built.length) sharedArtifacts = built;
        }
        const payload: SharePayload = {
          v: 1, title: thread.title, createdAt: new Date().toISOString(), messages,
          ...(sharedArtifacts ? { artifacts: sharedArtifacts } : {}),
        };
        const url = buildShareUrl(payload, window.location.href.split('#')[0]);
        if (!cancelled) { setLink(url); setError(''); }
      } catch (buildError) {
        if (!cancelled) { setLink(''); setError(buildError instanceof Error ? buildError.message : 'Could not build the share link.'); }
      } finally {
        if (!cancelled) setBuilding(false);
      }
    };
    void build();
    return () => { cancelled = true; };
  }, [thread, nodes, artifacts, artifactVersions, ensureArtifactVersions, startIndex, includeReasoning, includeArtifacts]);

  const copyLink = async () => {
    if (!link || over) return;
    const ok = await copyText(link);
    pushToast(ok ? 'Share link copied.' : 'Clipboard was blocked. Use the copy dialog.', ok ? 'success' : 'error');
  };

  return (
    <Modal
      open={Boolean(threadId)}
      onOpenChange={(open) => { if (!open) closeShareDialog(); }}
      title="Share a read-only snapshot"
      description="The snapshot is packed into this link's fragment. It never enters an HTTP request or a server."
      size="lg"
      footer={<div className="modal-actions-right"><button type="button" className="btn" onClick={closeShareDialog}>Cancel</button><button type="button" className="btn btn-primary" onClick={() => void copyLink()} disabled={!link || over || building}><Copy size={15} /> {building ? 'Building…' : 'Copy link'}</button></div>}
    >
      {!thread ? <p className="muted-line">This thread is no longer available.</p> : (
        <div className="share-dialog">
          <div className="form-grid">
            <label className="field field-wide"><span>Starting message</span><select value={Math.min(startIndex, Math.max(0, path.length - 1))} onChange={(event) => setStartIndex(Number(event.target.value))} disabled={!path.length}>{path.map((node, index) => <option key={node.id} value={index}>{index + 1}. {node.role === 'user' ? 'You' : 'Assistant'}: {(node.text || '(attachment)').replace(/\s+/g, ' ').slice(0, 78)}</option>)}</select></label>
          </div>
          <div className="share-options">
            <label className="checkbox-row"><input type="checkbox" checked={includeReasoning} onChange={(event) => setIncludeReasoning(event.target.checked)} /><span><strong>Include reasoning</strong><small>Off by default. Reasoning is excluded unless you explicitly select it.</small></span></label>
            <label className="checkbox-row"><input type="checkbox" checked={includeArtifacts} disabled={!threadArtifacts.length} onChange={(event) => setIncludeArtifacts(event.target.checked)} /><span><strong>Include artifacts</strong><small>{threadArtifacts.length ? 'Includes the latest version of each artifact in this thread. Artifacts stay static and sanitized when opened.' : 'This thread has no artifacts.'}</small></span></label>
          </div>
          {hasAttachments ? <div className="inline-warning"><AlertTriangle size={15} /><span>Some selected messages have attachments. Attachments are never included in a share link.</span></div> : null}
          <div className="share-preview" aria-label="Snapshot preview">
            <div className="share-preview-head"><Link2 size={15} /><span>{selected.length} message{selected.length === 1 ? '' : 's'} from the active branch</span></div>
            {selected.map((node) => <div key={node.id} className="share-preview-message"><span className="share-role">{node.role === 'user' ? 'You' : node.role === 'assistant' ? node.model?.modelId || 'Assistant' : 'Assistant'}</span><span>{node.text.replace(/\s+/g, ' ').slice(0, 220) || '(attachment only)'}</span></div>)}
          </div>
          <div className="share-privacy"><ShieldCheck size={15} /><p>Only the selected visible text{includeReasoning ? ', reasoning' : ''}{includeArtifacts ? ', and artifact content' : ''}, model ids, and the thread title are included. Keys, auth headers, connection details, instructions, references, and attachments are excluded.</p></div>
          <div className="share-meter">
            <div className="share-meter-head"><span>Link length</span><span className={over ? 'is-over' : ''}>{formatCount(link.length)} / {formatCount(SHARE_MAX_CHARS)} characters</span></div>
            <div className="budget-bar"><span className={over ? 'is-over' : ''} style={{ width: percent + '%' }} /></div>
            {over ? <p className="warning-line"><AlertTriangle size={14} /> This link is over the 24,000 character limit. Choose a later starting message or turn off reasoning or artifacts.</p> : <p className="field-hint">The full link is capped at 24,000 characters. There is no upload fallback.</p>}
          </div>
          {error ? <div className="inline-error" role="alert"><AlertTriangle size={15} /> {error}</div> : null}
          {link ? <label className="field"><span>Share link</span><textarea className="share-link-text" rows={2} readOnly value={link} onFocus={(event) => event.currentTarget.select()} aria-label="Share link" /></label> : null}
        </div>
      )}
    </Modal>
  );
}
