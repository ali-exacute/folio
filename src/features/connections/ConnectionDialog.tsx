import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { useApp } from '../../store/app';
import { AUTH_LABELS, CONNECTION_PRESETS, PROTOCOL_LABELS } from '../../lib/constants';
import { uid } from '../../lib/id';
import type { AuthKind, Connection, Protocol, SecretRecord } from '../../types';
import { getAdapter, parseEndpoint } from '../../lib/providers';

function parseJsonObject(value: string, label: string): Record<string, string> {
  const trimmed = value.trim();
  if (!trimmed) return {};
  const parsed = JSON.parse(trimmed) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(label + ' must be a JSON object.');
  const out: Record<string, string> = {};
  for (const [key, inner] of Object.entries(parsed as Record<string, unknown>)) out[key] = String(inner);
  return out;
}

export function ConnectionDialog() {
  const editor = useApp((state) => state.connectionEditor);
  const close = useApp((state) => state.closeConnectionEditor);
  const connections = useApp((state) => state.connections);
  const secrets = useApp((state) => state.secrets);
  const saveConnection = useApp((state) => state.saveConnection);
  const deleteConnection = useApp((state) => state.deleteConnection);
  const loadModels = useApp((state) => state.loadModels);
  const openModelPicker = useApp((state) => state.openModelPicker);
  const pushToast = useApp((state) => state.pushToast);
  const existing = useMemo(() => editor.connectionId ? connections.find((item) => item.id === editor.connectionId) || null : null, [editor.connectionId, connections]);
  const originalSecret = useMemo<SecretRecord>(() => editor.connectionId ? secrets[editor.connectionId] || { apiKey: '', headers: {} } : { apiKey: '', headers: {} }, [editor.connectionId, secrets]);

  const [presetId, setPresetId] = useState('custom');
  const [name, setName] = useState('My endpoint');
  const [protocol, setProtocol] = useState<Protocol>('openai');
  const [baseUrl, setBaseUrl] = useState('');
  const [auth, setAuth] = useState<AuthKind>('bearer');
  const [authHeaderName, setAuthHeaderName] = useState('Authorization');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [rememberKey, setRememberKey] = useState(false);
  const [headersJson, setHeadersJson] = useState('{}');
  const [queryJson, setQueryJson] = useState('{}');
  const [modelsPath, setModelsPath] = useState('');
  const [error, setError] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editor.open) return;
    setError('');
    setTestResult(null);
    setTesting(false);
    setSaving(false);
    setShowKey(false);
    if (existing) {
      setName(existing.name);
      setProtocol(existing.protocol);
      setBaseUrl(existing.baseUrl);
      setAuth(existing.auth);
      setAuthHeaderName(existing.authHeaderName || 'Authorization');
      setApiKey(originalSecret.apiKey || '');
      setRememberKey(existing.rememberKey);
      setHeadersJson(JSON.stringify(originalSecret.headers || {}, null, 2));
      setQueryJson(JSON.stringify(existing.extraQuery || {}, null, 2));
      setModelsPath(existing.modelsPath || '');
      const preset = CONNECTION_PRESETS.find((item) => item.id !== 'custom' && item.protocol === existing.protocol && item.baseUrl === existing.baseUrl && item.auth === existing.auth);
      setPresetId(preset?.id || 'custom');
    } else {
      setPresetId('custom');
      setName('My endpoint');
      setProtocol('openai');
      setBaseUrl('');
      setAuth('bearer');
      setAuthHeaderName('Authorization');
      setApiKey('');
      setRememberKey(false);
      setHeadersJson('{}');
      setQueryJson('{}');
      setModelsPath('');
    }
  }, [editor.open, editor.connectionId]);

  const endpointChanged = Boolean(existing && (existing.protocol !== protocol || existing.baseUrl.trim() !== baseUrl.trim() || existing.auth !== auth || existing.authHeaderName !== authHeaderName));

  const applyPreset = (id: string) => {
    setPresetId(id);
    const preset = CONNECTION_PRESETS.find((item) => item.id === id);
    if (!preset) return;
    if (id !== presetId) {
      setApiKey('');
      setHeadersJson('{}');
      setTestResult(null);
    }
    setName(preset.name);
    setProtocol(preset.protocol);
    setBaseUrl(preset.baseUrl);
    setAuth(preset.auth);
    setAuthHeaderName('Authorization');
  };

  const makeDraft = (): { connection: Connection; secret: SecretRecord; headers: Record<string, string>; query: Record<string, string> } => {
    const headers = parseJsonObject(headersJson, 'Extra headers');
    const query = parseJsonObject(queryJson, 'Extra query parameters');
    parseEndpoint(baseUrl);
    const connection: Connection = {
      id: existing?.id || uid('c'), name: name.trim() || 'Untitled connection', protocol, baseUrl: baseUrl.trim(), auth,
      authHeaderName: authHeaderName.trim() || 'Authorization', extraQuery: query, modelsPath: modelsPath.trim(),
      rememberKey, createdAt: existing?.createdAt || Date.now(), updatedAt: Date.now(),
    };
    return { connection, secret: { apiKey: apiKey.trim(), headers }, headers, query };
  };

  const test = async () => {
    setError('');
    setTestResult(null);
    let draft: ReturnType<typeof makeDraft>;
    try { draft = makeDraft(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); return; }
    setTesting(true);
    try {
      const models = await getAdapter(draft.connection.protocol).listModels(draft.connection, draft.secret);
      setTestResult({ ok: true, message: models.length ? 'Connected. Found ' + models.length + ' model' + (models.length === 1 ? '' : 's') + '.' : 'Connected, but the endpoint returned no models. You can still enter a model ID by hand.' });
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : 'Could not reach the endpoint.' });
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    setError('');
    let draft: ReturnType<typeof makeDraft>;
    try { draft = makeDraft(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); return; }
    if (endpointChanged) {
      const sameKey = draft.secret.apiKey === originalSecret.apiKey;
      const sameHeaders = JSON.stringify(draft.secret.headers) === JSON.stringify(originalSecret.headers || {});
      if (sameKey) draft.secret.apiKey = '';
      if (sameHeaders) draft.secret.headers = {};
    }
    setSaving(true);
    const ok = await saveConnection(draft.connection, draft.secret);
    setSaving(false);
    if (!ok) {
      setError('Could not save the connection. Check the URL and try again.');
      return;
    }
    close();
    pushToast('Connection saved' + (endpointChanged ? '. The endpoint changed, so the old key was cleared.' : '.'), 'success');
    if (!existing) {
      const models = await loadModels(draft.connection.id);
      if (models && models.length > 0) openModelPicker();
      else pushToast('Next, load models or type a model ID in the model picker.', 'info');
    }
  };

  const remove = async () => {
    if (!existing) return;
    if (!window.confirm('Delete "' + existing.name + '"? Models and its saved key will be removed. Threads that used it will need a new model.')) return;
    await deleteConnection(existing.id);
    pushToast('Connection deleted.', 'info');
  };

  const keyPlaceholder = auth === 'none' ? 'No key needed' : 'Paste the key for this endpoint';
  return (
    <Modal
      open={editor.open}
      onOpenChange={(next) => { if (!next) close(); }}
      title={existing ? 'Edit connection' : 'Add a connection'}
      description="Keys go only to the endpoint you enter. They stay in this tab unless you choose to remember them."
      size="lg"
      footer={(
        <div className="modal-actions">
          {existing ? <button type="button" className="btn btn-danger-ghost" onClick={() => void remove()}><Trash2 size={15} /> Delete</button> : <span />}
          <div className="modal-actions-right">
            <button type="button" className="btn" onClick={close}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : existing ? 'Save changes' : 'Save connection'}</button>
          </div>
        </div>
      )}
    >
      <div className="form-grid">
        <label className="field">
          <span>Preset</span>
          <select value={presetId} onChange={(event) => applyPreset(event.target.value)}>
            {CONNECTION_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Connection name</span>
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Work gateway" />
        </label>
        <label className="field field-wide">
          <span>API URL</span>
          <input value={baseUrl} onChange={(event) => { setBaseUrl(event.target.value); setTestResult(null); }} placeholder="https://api.example.com/v1" spellCheck={false} autoComplete="off" />
          <small>Paste a base URL, an API root, or a full chat endpoint. Never put a key in the URL.</small>
        </label>
        <label className="field">
          <span>Protocol</span>
          <select value={protocol} onChange={(event) => { setProtocol(event.target.value as Protocol); setTestResult(null); }}>
            {(Object.keys(PROTOCOL_LABELS) as Protocol[]).map((key) => <option key={key} value={key}>{PROTOCOL_LABELS[key]}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Authentication</span>
          <select value={auth} onChange={(event) => { setAuth(event.target.value as AuthKind); setTestResult(null); }}>
            {(Object.keys(AUTH_LABELS) as AuthKind[]).map((key) => <option key={key} value={key}>{AUTH_LABELS[key]}</option>)}
          </select>
        </label>
        {auth === 'custom' ? (
          <label className="field field-wide">
            <span>Custom header name</span>
            <input value={authHeaderName} onChange={(event) => setAuthHeaderName(event.target.value)} placeholder="Authorization" spellCheck={false} />
          </label>
        ) : null}
        <label className="field field-wide">
          <span>API key</span>
          <div className="secret-field">
            <input type={showKey ? 'text' : 'password'} value={apiKey} onChange={(event) => { setApiKey(event.target.value); setTestResult(null); }} placeholder={keyPlaceholder} spellCheck={false} autoComplete="off" disabled={auth === 'none'} />
            <button type="button" className="icon-btn" onClick={() => setShowKey((value) => !value)} aria-label={showKey ? 'Hide key' : 'Show key'} disabled={auth === 'none'}>{showKey ? <EyeOff size={16} /> : <Eye size={16} />}</button>
          </div>
        </label>
        <label className="checkbox-row field-wide">
          <input type="checkbox" checked={rememberKey} onChange={(event) => setRememberKey(event.target.checked)} />
          <span><strong>Remember this key on this device</strong><small>Off: kept only for this browser tab. On: saved in this browser's local storage without encryption.</small></span>
        </label>
        {endpointChanged ? <p className="form-note field-wide"><AlertCircle size={14} /> The endpoint changed. The old key and custom headers will be cleared; paste the new endpoint's key if it needs one.</p> : null}
        <details className="advanced field-wide">
          <summary>Advanced request settings</summary>
          <div className="form-grid advanced-grid">
            <label className="field">
              <span>Models path override</span>
              <input value={modelsPath} onChange={(event) => setModelsPath(event.target.value)} placeholder="/models" spellCheck={false} />
              <small>Useful for gateways that hide or move /models.</small>
            </label>
            <div className="field" />
            <label className="field field-wide">
              <span>Extra headers (JSON)</span>
              <textarea rows={3} value={headersJson} onChange={(event) => setHeadersJson(event.target.value)} spellCheck={false} placeholder='{"X-Tenant":"analytics"}' />
              <small>Treated as secret and sent only to this endpoint.</small>
            </label>
            <label className="field field-wide">
              <span>Extra query parameters (JSON)</span>
              <textarea rows={3} value={queryJson} onChange={(event) => setQueryJson(event.target.value)} spellCheck={false} placeholder='{"api-version":"2024-10-21"}' />
            </label>
          </div>
        </details>
      </div>
      {error ? <div className="inline-error" role="alert"><AlertCircle size={15} /> {error}</div> : null}
      {testResult ? <div className={'test-result ' + (testResult.ok ? 'is-ok' : 'is-bad')} role="status">{testResult.ok ? <CheckCircle2 size={15} /> : <AlertCircle size={15} />}<span>{testResult.message}</span></div> : null}
      <div className="connection-foot">
        <button type="button" className="btn" onClick={() => void test()} disabled={testing || !baseUrl.trim()}>{testing ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />} {testing ? 'Testing…' : 'Test connection'}</button>
        <p>Browser requests go directly to this URL. If it refuses CORS, use a gateway that allows this page's origin.</p>
      </div>
    </Modal>
  );
}
