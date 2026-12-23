import { lazy, Suspense, useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Code2, Copy, Download, Eye, History, RotateCcw, Send, Sparkles, Trash2, X } from 'lucide-react';
import { useApp } from '../../store/app';
import { copyText } from '../../lib/ui/clipboard';
import { formatDateTime } from '../../lib/format';
import type { ArtifactKind, ArtifactOrigin } from '../../types';

const LazyPreview = lazy(() => import('./ArtifactPreview').then((module) => ({ default: module.ArtifactPreview })));

const ORIGIN_LABELS: Record<ArtifactOrigin, string> = {
  created: 'Created', edited: 'Edited', restored: 'Restored', model: 'Model revision',
};

function extensionFor(kind: ArtifactKind, language: string): string {
  if (kind === 'html') return 'html';
  if (kind === 'svg') return 'svg';
  if (kind === 'markdown') return 'md';
  return (language || 'txt').replace(/[^a-z0-9]/gi, '') || 'txt';
}

function filenameFor(title: string, kind: ArtifactKind, language: string): string {
  const stem = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'artifact';
  return stem + '.' + extensionFor(kind, language);
}

export function ArtifactPanel() {
  const artifactId = useApp((state) => state.activeArtifactId);
  const artifact = useApp((state) => state.artifacts.find((item) => item.id === state.activeArtifactId) || null);
  const versions = useApp((state) => artifactId ? state.artifactVersions[artifactId] || [] : []);
  const loading = useApp((state) => artifactId ? Boolean(state.artifactVersionsLoading[artifactId]) : false);
  const closeArtifactPanel = useApp((state) => state.closeArtifactPanel);
  const ensureArtifactVersions = useApp((state) => state.ensureArtifactVersions);
  const updateArtifactTitle = useApp((state) => state.updateArtifactTitle);
  const saveArtifactContent = useApp((state) => state.saveArtifactContent);
  const restoreArtifactVersion = useApp((state) => state.restoreArtifactVersion);
  const deleteArtifact = useApp((state) => state.deleteArtifact);
  const startArtifactRevision = useApp((state) => state.startArtifactRevision);
  const pushToast = useApp((state) => state.pushToast);

  const [mode, setMode] = useState<'preview' | 'source'>('preview');
  const [titleDraft, setTitleDraft] = useState('');
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [instruction, setInstruction] = useState('');
  const reducedMotion = useReducedMotion();
  const [isSheet, setIsSheet] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 1180px)').matches);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 1180px)');
    const onChange = () => setIsSheet(media.matches);
    onChange();
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, []);

  const sorted = [...versions].sort((a, b) => b.version - a.version);
  const latest = sorted[0] || null;

  useEffect(() => { setTitleDraft(artifact?.title || ''); setMode('preview'); setRevisionOpen(false); setInstruction(''); }, [artifact?.id]);
  useEffect(() => { if (artifact) void ensureArtifactVersions(artifact.id); }, [artifact?.id, ensureArtifactVersions]);
  useEffect(() => { setDraft(latest?.content || ''); }, [latest?.id]);

  if (!artifact) {
    return (
      <motion.aside
        className="inspector artifact-panel"
        aria-label="Artifact"
        initial={isSheet ? (reducedMotion ? { opacity: 0 } : { x: 40, opacity: 0 }) : false}
        animate={isSheet && reducedMotion ? { opacity: 1 } : { x: 0, opacity: 1 }}
        transition={isSheet && !reducedMotion ? { type: 'spring', bounce: 0, duration: 0.35 } : { duration: isSheet ? 0.12 : 0 }}
        drag={isSheet && !reducedMotion ? 'x' : false}
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.08}
        dragTransition={{ bounceStiffness: 500, bounceDamping: 35 }}
        onDragEnd={(_event, info) => { if (isSheet && !reducedMotion && (info.offset.x > 90 || info.velocity.x > 500)) closeArtifactPanel(); }}
      >
        <div className="inspector-head"><h2>Artifacts</h2><button type="button" className="icon-btn" onClick={closeArtifactPanel} aria-label="Close artifacts"><X size={18} /></button></div>
        <p className="muted-line artifact-empty">No artifact selected. Use Artifacts in the top bar to open one from this thread.</p>
      </motion.aside>
    );
  }

  const commitTitle = () => {
    if (titleDraft.trim() && titleDraft !== artifact.title) void updateArtifactTitle(artifact.id, titleDraft);
    else setTitleDraft(artifact.title);
  };

  const save = async () => {
    if (!latest || draft === latest.content) return;
    setSaving(true);
    try {
      const version = await saveArtifactContent(artifact.id, draft, 'edited');
      if (version) pushToast('Saved version ' + version.version + '.', 'success');
    } finally { setSaving(false); }
  };

  const restore = async (versionId: string) => {
    const version = await restoreArtifactVersion(artifact.id, versionId);
    if (version) pushToast('Restored as version ' + version.version + '.', 'success');
  };

  const copy = async () => {
    if (!latest) return;
    const ok = await copyText(latest.content);
    pushToast(ok ? 'Artifact copied.' : 'Clipboard was blocked. Use the copy dialog.', ok ? 'success' : 'error');
  };

  const download = () => {
    if (!latest) return;
    const type = artifact.kind === 'html' ? 'text/html' : artifact.kind === 'svg' ? 'image/svg+xml' : artifact.kind === 'markdown' ? 'text/markdown' : 'text/plain';
    const blob = new Blob([latest.content], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filenameFor(artifact.title, artifact.kind, artifact.language);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    pushToast('Download started. If nothing happens, copy the content instead.', 'info');
  };

  const remove = async () => {
    if (!window.confirm('Delete "' + artifact.title + '" and all its versions?')) return;
    await deleteArtifact(artifact.id);
    pushToast('Artifact deleted.', 'info');
  };

  const sendRevision = async () => {
    if (!instruction.trim()) return;
    const ok = await startArtifactRevision(artifact.id, instruction);
    if (!ok) { pushToast('Could not prepare a revision request.', 'error'); return; }
    setRevisionOpen(false);
    setInstruction('');
    pushToast('Revision message added to the composer.', 'success');
    requestAnimationFrame(() => { (document.querySelector('.composer textarea') as HTMLTextAreaElement | null)?.focus(); });
  };

  return (
    <motion.aside
      className="inspector artifact-panel"
      aria-label="Artifact"
      initial={isSheet ? (reducedMotion ? { opacity: 0 } : { x: 40, opacity: 0 }) : false}
      animate={isSheet && reducedMotion ? { opacity: 1 } : { x: 0, opacity: 1 }}
      transition={isSheet && !reducedMotion ? { type: 'spring', bounce: 0, duration: 0.35 } : { duration: isSheet ? 0.12 : 0 }}
      drag={isSheet && !reducedMotion ? 'x' : false}
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.08}
      dragTransition={{ bounceStiffness: 500, bounceDamping: 35 }}
      onDragEnd={(_event, info) => { if (isSheet && !reducedMotion && (info.offset.x > 90 || info.velocity.x > 500)) closeArtifactPanel(); }}
    >
      <div className="inspector-head artifact-head">
        <div className="artifact-heading">
          <span className="artifact-kind">{artifact.kind === 'code' ? artifact.language : artifact.kind} · artifact</span>
          <input className="artifact-title-input" value={titleDraft} onChange={(event) => setTitleDraft(event.target.value)} onBlur={commitTitle} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} aria-label="Artifact title" maxLength={160} />
        </div>
        <button type="button" className="icon-btn" onClick={closeArtifactPanel} aria-label="Close artifact"><X size={18} /></button>
      </div>

      <div className="artifact-toolbar">
        <div className="segmented" role="group" aria-label="Artifact view">
          <button type="button" className={mode === 'preview' ? 'is-active' : ''} aria-pressed={mode === 'preview'} onClick={() => setMode('preview')}><Eye size={14} /> Preview</button>
          <button type="button" className={mode === 'source' ? 'is-active' : ''} aria-pressed={mode === 'source'} onClick={() => setMode('source')}><Code2 size={14} /> Source</button>
        </div>
        <div className="artifact-toolbar-actions">
          <button type="button" className="icon-btn" onClick={() => void copy()} aria-label="Copy artifact" title="Copy artifact"><Copy size={15} /></button>
          <button type="button" className="icon-btn" onClick={download} aria-label="Download artifact" title="Download artifact"><Download size={15} /></button>
          <button type="button" className="icon-btn danger-icon" onClick={() => void remove()} aria-label="Delete artifact" title="Delete artifact"><Trash2 size={15} /></button>
        </div>
      </div>

      <div className="artifact-body">
        {!latest && loading ? <p className="muted-line artifact-empty">Loading versions…</p> : null}
        {latest && mode === 'preview' ? (
          <Suspense fallback={<p className="muted-line artifact-empty">Loading preview…</p>}>
            <LazyPreview kind={artifact.kind} language={artifact.language} content={latest.content} title={artifact.title} />
          </Suspense>
        ) : null}
        {latest && mode === 'source' ? (
          <div className="artifact-source-wrap">
            <textarea className="artifact-source" aria-label="Artifact source" value={draft} onChange={(event) => setDraft(event.target.value)} spellCheck={false} rows={18} />
            <div className="artifact-save-row">
              <span className="field-hint">Editing creates a new immutable version. Version {latest.version} stays available.</span>
              <button type="button" className="btn btn-small btn-primary" disabled={saving || draft === latest.content} onClick={() => void save()}>{saving ? 'Saving…' : 'Save new version'}</button>
            </div>
          </div>
        ) : null}
        {!latest && !loading ? <p className="muted-line artifact-empty">This artifact has no saved version yet.</p> : null}

        <section className="artifact-section">
          <div className="artifact-section-head"><div><h3>Ask model to revise</h3><p>Adds the current version and your instruction to the composer as a normal message.</p></div><Sparkles size={15} aria-hidden="true" /></div>
          {!revisionOpen ? <button type="button" className="btn btn-small" disabled={!latest} onClick={() => setRevisionOpen(true)}><Sparkles size={13} /> Ask model to revise</button> : (
            <div className="artifact-revision">
              <textarea aria-label="Revision instruction" rows={3} value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="e.g. Make the layout responsive and tighten the copy." />
              <div className="button-row"><button type="button" className="btn btn-small btn-primary" disabled={!instruction.trim()} onClick={() => void sendRevision()}><Send size={13} /> Send revision request</button><button type="button" className="btn btn-small btn-quiet" onClick={() => setRevisionOpen(false)}>Cancel</button></div>
            </div>
          )}
        </section>

        <section className="artifact-section">
          <div className="artifact-section-head"><div><h3>Version history</h3><p>{versions.length} version{versions.length === 1 ? '' : 's'}. Restoring creates a new version.</p></div><History size={15} aria-hidden="true" /></div>
          <div className="version-list">
            {sorted.map((version) => (
              <div key={version.id} className={'version-row' + (version.id === latest?.id ? ' is-current' : '')}>
                <div className="version-main"><strong>Version {version.version}</strong><span>{ORIGIN_LABELS[version.origin]} · {formatDateTime(version.createdAt)}</span></div>
                {version.id === latest?.id ? <span className="version-current">Current</span> : <button type="button" className="btn btn-small btn-quiet" onClick={() => void restore(version.id)} aria-label={'Restore version ' + version.version}><RotateCcw size={13} /> Restore</button>}
              </div>
            ))}
          </div>
        </section>
      </div>
    </motion.aside>
  );
}
