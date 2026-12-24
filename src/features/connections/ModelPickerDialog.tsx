import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, Eye, Plus, RefreshCw, Search, Sparkles, Wrench, X } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { useApp } from '../../store/app';
import { PROTOCOL_LABELS } from '../../lib/constants';
import type { ModelInfo } from '../../types';

function contextLabel(n?: number): string {
  if (!n) return '';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M context';
  if (n >= 1000) return Math.round(n / 1000) + 'k context';
  return n + ' context';
}

export function ModelPickerDialog() {
  const open = useApp((state) => state.modelPickerOpen);
  const close = useApp((state) => state.closeModelPicker);
  const connections = useApp((state) => state.connections);
  const modelCache = useApp((state) => state.modelCache);
  const modelLoading = useApp((state) => state.modelLoading);
  const modelErrors = useApp((state) => state.modelErrors);
  const loadModels = useApp((state) => state.loadModels);
  const ensureModelProfile = useApp((state) => state.ensureModelProfile);
  const selectModel = useApp((state) => state.selectModel);
  const activeThread = useApp((state) => state.activeThreadId ? state.threads.find((thread) => thread.id === state.activeThreadId) || null : null);
  const lastModelKey = useApp((state) => state.ui.lastModelKey);
  const openConnectionEditor = useApp((state) => state.openConnectionEditor);
  const pushToast = useApp((state) => state.pushToast);
  const [search, setSearch] = useState('');
  const [manualId, setManualId] = useState('');
  const [manualConnection, setManualConnection] = useState('');
  const currentKey = activeThread?.currentModelKey || lastModelKey;

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setManualId('');
    setManualConnection(connections[0]?.id || '');
  }, [open, connections]);

  useEffect(() => {
    if (!open) return;
    for (const connection of connections) {
      if (!modelCache[connection.id] && !modelLoading[connection.id] && !modelErrors[connection.id]) {
        void loadModels(connection.id);
      }
    }
  }, [open, connections, modelCache, modelLoading, modelErrors, loadModels]);

  const pick = async (connectionId: string, modelId: string, info?: ModelInfo) => {
    const profile = await ensureModelProfile(connectionId, modelId, info);
    if (!profile) { pushToast('That connection is no longer available.', 'error'); return; }
    await selectModel(profile.key);
    close();
  };

  const manual = async () => {
    const id = manualId.trim();
    if (!manualConnection || !id) return;
    await pick(manualConnection, id);
  };

  const normalizedSearch = search.trim().toLowerCase();
  return (
    <Modal open={open} onOpenChange={(next) => { if (!next) close(); }} title="Choose a model" description="Models come from your endpoints. Type an ID when an endpoint does not expose a model list." size="lg">
      <div className="model-picker-toolbar">
        <div className="search-field">
          <Search size={16} />
          <input autoFocus value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search models" aria-label="Search models" />
          {search ? <button type="button" className="clear-search" onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button> : null}
        </div>
        <button type="button" className="btn" onClick={() => { close(); openConnectionEditor(null); }}><Plus size={15} /> Add connection</button>
      </div>
      {connections.length === 0 ? (
        <div className="empty-panel">
          <h3>No connections yet</h3>
          <p>Add an API URL and key first. Folio never bundles a key or a hosted proxy.</p>
          <button type="button" className="btn btn-primary" onClick={() => { close(); openConnectionEditor(null); }}><Plus size={15} /> Add connection</button>
        </div>
      ) : null}
      <div className="model-groups">
        {connections.map((connection) => {
          const all = modelCache[connection.id] || [];
          const models = normalizedSearch ? all.filter((model) => (model.id + ' ' + (model.name || '')).toLowerCase().includes(normalizedSearch)) : all;
          const shown = models.slice(0, 300);
          const loading = Boolean(modelLoading[connection.id]);
          const error = modelErrors[connection.id];
          return (
            <section key={connection.id} className="model-group">
              <div className="model-group-head">
                <div>
                  <h3>{connection.name}</h3>
                  <p>{PROTOCOL_LABELS[connection.protocol]} · {connection.baseUrl}</p>
                </div>
                <button type="button" className="btn btn-small" onClick={() => void loadModels(connection.id)} disabled={loading}>
                  <RefreshCw size={13} className={loading ? 'spin' : ''} /> {loading ? 'Loading' : all.length ? 'Reload' : 'Load models'}
                </button>
              </div>
              {error ? <div className="inline-error" role="alert">{error}</div> : null}
              {!error && !loading && all.length === 0 ? <p className="muted-line">No models loaded. Use the model ID field below, or check that this endpoint exposes /models.</p> : null}
              {shown.length > 0 ? (
                <div className="model-list">
                  {shown.map((model) => {
                    const key = connection.id + '::' + model.id;
                    const selected = currentKey === key;
                    return (
                      <button key={model.id} type="button" className={'model-row' + (selected ? ' is-selected' : '')} onClick={() => void pick(connection.id, model.id, model)}>
                        <span className="model-check">{selected ? <Check size={14} /> : null}</span>
                        <span className="model-main">
                          <span className="model-id">{model.id}</span>
                          {model.name && model.name !== model.id ? <span className="model-name">{model.name}</span> : null}
                        </span>
                        <span className="model-meta">
                          {model.contextWindow ? <span>{contextLabel(model.contextWindow)}</span> : null}
                          {model.vision ? <span className="meta-with-icon"><Eye size={12} /> vision</span> : null}
                          {model.reasoning ? <span className="meta-with-icon"><Sparkles size={12} /> reasoning</span> : null}
                          {model.tools ? <span className="meta-with-icon"><Wrench size={12} /> tools</span> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {models.length > 300 ? <p className="muted-line">Showing 300 of {models.length}. Type in the search box to narrow the list.</p> : null}
              {normalizedSearch && all.length > 0 && models.length === 0 ? <p className="muted-line">No matches in this connection.</p> : null}
            </section>
          );
        })}
      </div>
      {connections.length > 0 ? (
        <div className="manual-model">
          <div className="section-kicker">Use a model ID</div>
          <div className="manual-row">
            <label className="sr-only" htmlFor="manualConnection">Connection</label>
            <select id="manualConnection" value={manualConnection} onChange={(event) => setManualConnection(event.target.value)}>
              {connections.map((connection) => <option key={connection.id} value={connection.id}>{connection.name}</option>)}
            </select>
            <label className="sr-only" htmlFor="manualModelId">Model ID</label>
            <input id="manualModelId" value={manualId} onChange={(event) => setManualId(event.target.value)} placeholder="e.g. deepseek-chat" onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void manual(); } }} />
            <button type="button" className="btn" onClick={() => void manual()} disabled={!manualId.trim()}>Use model</button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
