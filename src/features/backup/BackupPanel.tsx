import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Copy, Download, FileUp, ShieldAlert, Trash2 } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { useApp } from '../../store/app';
import { applyBackup, buildBackup, parseBackup, type BackupPayload } from '../../lib/storage/backup';
import { copyText } from '../../lib/ui/clipboard';
import { formatBytes, formatCount } from '../../lib/format';
import { storageEstimate } from '../../lib/storage/db';

export function BackupPanel() {
  const threads = useApp((state) => state.threads);
  const nodes = useApp((state) => state.nodes);
  const prompts = useApp((state) => state.prompts);
  const connections = useApp((state) => state.connections);
  const storageMode = useApp((state) => state.storageMode);
  const storageWarning = useApp((state) => state.storageWarning);
  const eraseEverything = useApp((state) => state.eraseEverything);
  const pushToast = useApp((state) => state.pushToast);
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [includeImages, setIncludeImages] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importText, setImportText] = useState('');
  const [parsed, setParsed] = useState<{ payload: BackupPayload; counts: { threads: number; messages: number; prompts: number; connections: number; images: number } } | null>(null);
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const [usage, setUsage] = useState<{ usage?: number; quota?: number }>({});
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!exportOpen) return;
    setIncludeSecrets(false);
    setIncludeImages(false);
  }, [exportOpen]);
  useEffect(() => {
    if (!importOpen) return;
    setImportText('');
    setParsed(null);
    setImportError('');
  }, [importOpen]);
  useEffect(() => {
    void storageEstimate().then(setUsage);
  }, [threads.length, nodes, prompts.length, connections.length]);

  const buildPayload = async () => buildBackup({ includeSecrets, includeImages });

  const copyBackup = async () => {
    setExporting(true);
    try {
      const payload = await buildPayload();
      const text = JSON.stringify(payload, null, 2);
      const ok = await copyText(text);
      if (ok) { setExportOpen(false); pushToast('Workspace backup copied to clipboard.', 'success'); }
    } catch (error) { pushToast(error instanceof Error ? error.message : 'Could not build the backup.', 'error'); }
    finally { setExporting(false); }
  };

  const downloadBackup = async () => {
    setExporting(true);
    try {
      const payload = await buildPayload();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'folio-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      pushToast('Download started. If nothing happens, copy the backup instead.', 'info');
    } catch (error) { pushToast(error instanceof Error ? error.message : 'Could not build the backup.', 'error'); }
    finally { setExporting(false); }
  };

  const reviewImport = () => {
    setImportError('');
    setParsed(null);
    const result = parseBackup(importText);
    if (!result.ok) { setImportError(result.error); return; }
    setParsed({ payload: result.payload, counts: result.counts });
  };

  const importBackup = async () => {
    if (!parsed) return;
    if (!window.confirm('Replace the current workspace with this backup? Current threads, prompts, connections, and saved keys will be replaced.')) return;
    setImporting(true);
    try {
      await applyBackup(parsed.payload);
      setImportOpen(false);
      pushToast('Backup imported. The workspace was replaced.', 'success');
    } catch (error) { setImportError(error instanceof Error ? error.message : 'Could not import this backup.'); }
    finally { setImporting(false); }
  };

  const erase = async () => {
    if (!window.confirm('Erase everything? All threads, prompts, connections, and saved keys in this browser will be removed.')) return;
    await eraseEverything();
    pushToast('Everything was erased.', 'info');
  };

  return (
    <>
      <section className="settings-section">
        <h2>Data & privacy</h2>
        <p className="settings-lead">Folio is local-first. There is no account, no server, and no telemetry. Backups are the portable copy.</p>
        {storageWarning ? <div className="inline-error" role="alert"><AlertTriangle size={15} /> {storageWarning}</div> : null}
        <div className="stat-grid">
          <div><span>Threads</span><strong>{formatCount(threads.length)}</strong></div>
          <div><span>Messages</span><strong>{formatCount(Object.keys(nodes).length)}</strong></div>
          <div><span>Prompts</span><strong>{formatCount(prompts.length)}</strong></div>
          <div><span>Connections</span><strong>{formatCount(connections.length)}</strong></div>
        </div>
        <p className="field-hint">{storageMode === 'idb' ? 'Saving to this browser is available.' : 'Saving is unavailable in this tab; changes stay in memory only.'} {usage.usage ? 'Browser storage in use: ' + formatBytes(usage.usage) + (usage.quota ? ' of about ' + formatBytes(usage.quota) : '') + '.' : ''}</p>
      </section>

      <section className="settings-section">
        <h3>Backup and restore</h3>
        <p className="settings-lead">Clipboard is the primary path, because downloads and file pickers are often unavailable in locked-down browsers. JSON includes threads, references, prompts, and connection settings. Images and keys are opt-in.</p>
        <div className="button-row">
          <button type="button" className="btn btn-primary" onClick={() => setExportOpen(true)}><Copy size={15} /> Copy backup</button>
          <button type="button" className="btn" onClick={() => setImportOpen(true)}><FileUp size={15} /> Import backup</button>
        </div>
        <p className="field-hint">Exports exclude API keys and images by default. A backup is a snapshot; it does not sync continuously.</p>
      </section>

      <section className="settings-section danger-zone">
        <h3>Erase this workspace</h3>
        <p className="settings-lead">Removes threads, messages, references, prompts, connections, and saved keys from this browser. Active replies are stopped first.</p>
        <button type="button" className="btn btn-danger" onClick={() => void erase()}><Trash2 size={15} /> Erase everything</button>
      </section>

      <Modal open={exportOpen} onOpenChange={setExportOpen} title="Copy workspace backup" description="The JSON is placed on your clipboard. Paste it somewhere safe." size="md"
        footer={<div className="modal-actions-right"><button type="button" className="btn" onClick={() => setExportOpen(false)}>Cancel</button><button type="button" className="btn btn-primary" onClick={() => void copyBackup()} disabled={exporting}>{exporting ? 'Preparing…' : 'Copy backup JSON'}</button></div>}
      >
        <div className="backup-options">
          <label className="checkbox-row"><input type="checkbox" checked={includeSecrets} onChange={(event) => setIncludeSecrets(event.target.checked)} /><span><strong>Include API keys and custom auth headers</strong><small>Only do this for a backup you will store somewhere safe. The file is plain text.</small></span></label>
          {includeSecrets ? <p className="warning-line"><ShieldAlert size={14} /> This backup will contain working credentials.</p> : null}
          <label className="checkbox-row"><input type="checkbox" checked={includeImages} onChange={(event) => setIncludeImages(event.target.checked)} /><span><strong>Include pasted images</strong><small>Can make the JSON large. Text attachments and transcripts are always included.</small></span></label>
        </div>
        <div className="button-row backup-secondary"><button type="button" className="btn btn-small" onClick={() => void downloadBackup()} disabled={exporting}><Download size={13} /> Download .json instead</button></div>
      </Modal>

      <Modal open={importOpen} onOpenChange={setImportOpen} title="Import a workspace backup" description="Paste a Folio backup JSON, or choose a file if this browser allows it." size="lg"
        footer={<div className="modal-actions-right"><button type="button" className="btn" onClick={() => setImportOpen(false)}>Cancel</button>{parsed ? <button type="button" className="btn btn-primary" onClick={() => void importBackup()} disabled={importing}>{importing ? 'Importing…' : 'Replace workspace'}</button> : <button type="button" className="btn btn-primary" onClick={reviewImport} disabled={!importText.trim()}>Review backup</button>}</div>}
      >
        <label className="field"><span>Backup JSON</span><textarea rows={10} value={importText} onChange={(event) => { setImportText(event.target.value); setParsed(null); setImportError(''); }} placeholder="Paste the backup JSON here" spellCheck={false} /></label>
        <div className="button-row"><button type="button" className="btn btn-small" onClick={() => fileRef.current?.click()}><FileUp size={13} /> Choose a .json file</button><input ref={fileRef} type="file" className="sr-only" accept=".json,application/json" onChange={(event) => { const file = event.target.files?.[0]; if (file) void file.text().then((text) => { setImportText(text); setParsed(null); setImportError(''); }); event.target.value = ''; }} /></div>
        {importError ? <div className="inline-error" role="alert"><AlertTriangle size={15} /> {importError}</div> : null}
        {parsed ? <div className="import-preview"><strong>Ready to import</strong><p>{formatCount(parsed.counts.threads)} threads · {formatCount(parsed.counts.messages)} messages · {formatCount(parsed.counts.prompts)} prompts · {formatCount(parsed.counts.connections)} connections · {formatCount(parsed.counts.images)} images</p><p className="warning-line">Importing replaces the current workspace after you confirm. Copy a backup first if you need it.</p></div> : null}
      </Modal>
    </>
  );
}
