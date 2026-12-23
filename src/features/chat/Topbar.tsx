import { ChevronDown, Menu, PanelRight, Settings2 } from 'lucide-react';
import { useApp } from '../../store/app';

export function Topbar() {
  const activeThread = useApp((state) => state.activeThreadId ? state.threads.find((thread) => thread.id === state.activeThreadId) || null : null);
  const models = useApp((state) => state.models);
  const connections = useApp((state) => state.connections);
  const lastModelKey = useApp((state) => state.ui.lastModelKey);
  const openModelPicker = useApp((state) => state.openModelPicker);
  const openSettings = useApp((state) => state.openSettings);
  const setSidebarOpen = useApp((state) => state.setSidebarOpen);
  const setInspectorOpen = useApp((state) => state.setInspectorOpen);
  const inspectorOpen = useApp((state) => state.inspectorOpen);
  const modelKey = activeThread?.currentModelKey || lastModelKey;
  const model = modelKey ? models[modelKey] : undefined;
  const connection = model ? connections.find((item) => item.id === model.connectionId) : undefined;
  return (
    <header className="topbar">
      <button type="button" className="icon-btn mobile-only" onClick={() => setSidebarOpen(true)} aria-label="Open threads"><Menu size={19} /></button>
      <div className="topbar-title">
        <span className="topbar-thread-title">{activeThread ? activeThread.title : 'New thread'}</span>
        {activeThread?.archived ? <span className="topbar-archived">Archived</span> : null}
      </div>
      <div className="topbar-actions">
        <button type="button" className="model-trigger" onClick={openModelPicker} title="Choose a model">
          <span className={'status-dot' + (connection ? ' is-ok' : '')} />
          <span className="model-trigger-text">
            <span className="model-trigger-name">{model ? model.modelId : 'Choose a model'}</span>
            {connection ? <span className="model-trigger-conn">{connection.name}</span> : null}
          </span>
          <ChevronDown size={15} />
        </button>
        {activeThread ? (
          <button type="button" className={'icon-btn topbar-icon' + (inspectorOpen ? ' is-active' : '')} onClick={() => setInspectorOpen(!inspectorOpen)} aria-label={inspectorOpen ? 'Hide inspector' : 'Show inspector'} title="Toggle inspector"><PanelRight size={18} /></button>
        ) : null}
        <button type="button" className="icon-btn topbar-icon" onClick={() => openSettings('connections')} aria-label="Open settings" title="Settings"><Settings2 size={18} /></button>
      </div>
    </header>
  );
}
