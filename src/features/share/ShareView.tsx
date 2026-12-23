import { lazy, Suspense, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, Save, ShieldCheck } from 'lucide-react';
import { useApp } from '../../store/app';
import { Markdown } from '../../components/Markdown';
import { decodeShareFragment } from './codec';

const LazyArtifactPreview = lazy(() => import('../artifacts/ArtifactPreview').then((module) => ({ default: module.ArtifactPreview })));

export function ShareView() {
  const fragment = useApp((state) => state.shareFragment);
  const saveSharedCopy = useApp((state) => state.saveSharedCopy);
  const leaveShare = useApp((state) => state.leaveShare);
  const pushToast = useApp((state) => state.pushToast);
  const [saving, setSaving] = useState(false);
  const decoded = useMemo(() => decodeShareFragment(fragment || ''), [fragment]);

  const save = async () => {
    if (!decoded.ok) return;
    setSaving(true);
    try {
      const id = await saveSharedCopy(decoded.payload);
      if (id) pushToast('Shared conversation saved as a local copy.', 'success');
    } finally { setSaving(false); }
  };

  if (!decoded.ok) {
    return (
      <div className="share-view">
        <header className="share-view-header"><div className="brand">Folio<span className="brand-dot">.</span></div><button type="button" className="btn btn-quiet" onClick={leaveShare}><ArrowLeft size={15} /> Open workspace</button></header>
        <main className="share-error">
          <AlertTriangle size={28} />
          <h1>This share link cannot be opened</h1>
          <p role="alert">{decoded.error}</p>
          <p className="muted-line">Share links are self-contained snapshots. Nothing was imported or saved.</p>
          <button type="button" className="btn btn-primary" onClick={leaveShare}>Open Folio</button>
        </main>
      </div>
    );
  }

  const { payload } = decoded;
  return (
    <div className="share-view">
      <header className="share-view-header">
        <div className="brand">Folio<span className="brand-dot">.</span></div>
        <span className="share-readonly"><ShieldCheck size={15} /> Read-only snapshot</span>
        <div className="share-view-actions">
          <button type="button" className="btn btn-quiet" onClick={leaveShare}><ArrowLeft size={15} /> Open workspace</button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving}><Save size={15} /> {saving ? 'Saving…' : 'Save a copy'}</button>
        </div>
      </header>
      <main className="share-view-main">
        <div className="share-title-block">
          <span className="share-kicker">Shared conversation</span>
          <h1>{payload.title}</h1>
          <p>Saved as a read-only snapshot. Nothing from this snapshot is written to your workspace until you choose <strong>Save a copy</strong>.</p>
        </div>
        <div className="share-messages">
          {payload.messages.map((message, index) => message.role === 'user' ? (
            <article key={index} className="share-message share-message-user">
              <div className="share-message-head"><span>You</span></div>
              <div className="share-user-bubble">{message.text}</div>
              {message.attachmentsOmitted ? <p className="share-omitted">Attachments were not included in this snapshot.</p> : null}
            </article>
          ) : (
            <article key={index} className="share-message share-message-assistant">
              <div className="share-message-head"><span className="assistant-mark" aria-hidden="true">f</span><span>{message.modelId || 'Assistant'}</span></div>
              {message.reasoning ? <details className="share-reasoning"><summary>Reasoning included in this snapshot</summary><div className="share-reasoning-body">{message.reasoning}</div></details> : null}
              <Markdown text={message.text} />
              {message.attachmentsOmitted ? <p className="share-omitted">Attachments were not included in this snapshot.</p> : null}
            </article>
          ))}
        </div>
        {payload.artifacts?.length ? (
          <section className="share-artifacts">
            <h2>Artifacts</h2>
            <p className="muted-line">Artifacts are rendered as static, sanitized previews. Scripts and remote assets cannot run.</p>
            {payload.artifacts.map((artifact, index) => (
              <article key={index} className="share-artifact">
                <div className="share-artifact-head"><h3>{artifact.title}</h3><span>{artifact.kind === 'code' ? artifact.language : artifact.kind}</span></div>
                <Suspense fallback={<p className="muted-line">Loading static preview…</p>}>
                  <LazyArtifactPreview kind={artifact.kind} language={artifact.language} content={artifact.content} title={artifact.title} />
                </Suspense>
              </article>
            ))}
          </section>
        ) : null}
      </main>
    </div>
  );
}
