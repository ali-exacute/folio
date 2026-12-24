import { useMemo } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, Layers, Menu, PanelRight, Settings2, X } from 'lucide-react';
import { useApp } from '../../store/app';

export function Topbar() {
  const activeThread = useApp((state) => state.activeThreadId ? state.threads.find((thread) => thread.id === state.activeThreadId) || null : null);
  const activeProjectId = useApp((state) => state.activeProjectId);
  const projects = useApp((state) => state.projects);
  const folders = useApp((state) => state.folders);
  const artifacts = useApp((state) => state.artifacts);
  const models = useApp((state) => state.models);
  const connections = useApp((state) => state.connections);
  const lastModelKey = useApp((state) => state.ui.lastModelKey);
  const openModelPicker = useApp((state) => state.openModelPicker);
  const openSettings = useApp((state) => state.openSettings);
  const setSidebarOpen = useApp((state) => state.setSidebarOpen);
  const setInspectorOpen = useApp((state) => state.setInspectorOpen);
  const inspectorOpen = useApp((state) => state.inspectorOpen);
  const artifactPanelOpen = useApp((state) => state.artifactPanelOpen);
  const activeArtifactId = useApp((state) => state.activeArtifactId);
  const openArtifact = useApp((state) => state.openArtifact);
  const closeArtifactPanel = useApp((state) => state.closeArtifactPanel);
  const newThread = useApp((state) => state.newThread);
  const threadArtifacts = useMemo(() => activeThread ? artifacts.filter((artifact) => artifact.threadId === activeThread.id) : [], [artifacts, activeThread]);
  const project = (activeThread?.projectId || activeProjectId) ? projects.find((item) => item.id === (activeThread?.projectId || activeProjectId)) : null;
  const folder = activeThread?.folderId ? folders.find((item) => item.id === activeThread.folderId) : null;
  const modelKey = activeThread?.currentModelKey || lastModelKey;
  const model = modelKey ? models[modelKey] : undefined;
  const connection = model ? connections.find((item) => item.id === model.connectionId) : undefined;
  const toggleInspector = () => {
    if (artifactPanelOpen) { closeArtifactPanel(); setInspectorOpen(true); return; }
    setInspectorOpen(!inspectorOpen);
  };
  return (
    <>
      <header className="topbar">
        <button type="button" className="icon-btn mobile-only" onClick={() => setSidebarOpen(true)} aria-label="Open threads"><Menu size={19} /></button>
        <div className="topbar-title">
          {project && activeThread ? <span className="topbar-project">{project.name}{folder ? ' / ' + folder.name : ''}</span> : null}
          <span className="topbar-thread-title">{activeThread ? activeThread.title : project ? project.name : 'New thread'}</span>
          {activeThread?.temporary ? <span className="temporary-pill">Temporary</span> : null}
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
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button type="button" className={'btn btn-small topbar-artifacts-btn' + (artifactPanelOpen ? ' is-active' : '')} aria-label="Artifacts"><Layers size={15} /><span className="topbar-artifacts-label">Artifacts</span>{threadArtifacts.length ? <span className="topbar-artifact-count">{threadArtifacts.length}</span> : null}</button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="menu-content artifacts-menu" align="end" sideOffset={6}>
                <div className="menu-heading">Thread artifacts</div>
                {threadArtifacts.length ? threadArtifacts.map((artifact) => (
                  <DropdownMenu.Item key={artifact.id} className="menu-item" onSelect={() => openArtifact(artifact.id)}>
                    <Layers size={15} /><span className="menu-item-main">{artifact.title}</span><span className="menu-item-meta">{artifact.kind === 'code' ? artifact.language : artifact.kind}</span>
                    {artifact.id === activeArtifactId && artifactPanelOpen ? <span className="menu-current">Open</span> : null}
                  </DropdownMenu.Item>
                )) : <div className="menu-empty">No artifacts yet. Use Open as artifact on a completed code block.</div>}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        ) : null}
        {activeThread?.temporary ? <button type="button" className="icon-btn topbar-icon" onClick={newThread} aria-label="Close temporary chat" title="Close temporary chat"><X size={17} /></button> : null}
        {activeThread ? (
          <button type="button" className={'icon-btn topbar-icon' + (inspectorOpen && !artifactPanelOpen ? ' is-active' : '')} onClick={toggleInspector} aria-label={inspectorOpen && !artifactPanelOpen ? 'Hide inspector' : 'Show inspector'} title="Toggle inspector"><PanelRight size={18} /></button>
        ) : null}
        <button type="button" className="icon-btn topbar-icon" onClick={() => openSettings('connections')} aria-label="Open settings" title="Settings"><Settings2 size={18} /></button>
        </div>
      </header>
      {activeThread?.temporary ? <div className="temporary-notice" role="status">Temporary chat · Not saved. Closing or reloading discards it.</div> : null}
    </>
  );
}
