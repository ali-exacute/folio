import { lazy, Suspense, useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { applyUiToDocument, useApp } from './store/app';
import { ThreadSidebar } from './features/chat/ThreadSidebar';
import { Topbar } from './features/chat/Topbar';
import { ChatView } from './features/chat/ChatView';
import { Inspector } from './features/inspector/Inspector';
import { ModelPickerDialog } from './features/connections/ModelPickerDialog';
import { ConnectionDialog } from './features/connections/ConnectionDialog';
import { WorkspaceDialog } from './features/workspaces/WorkspaceDialog';
import { ShortcutsDialog } from './features/shortcuts/ShortcutsDialog';
import { CopyFallbackDialog } from './components/CopyFallbackDialog';
import { ToastViewport } from './components/ToastViewport';

const SettingsView = lazy(() => import('./features/settings/SettingsView').then((module) => ({ default: module.SettingsView })));
const CommandPalette = lazy(() => import('./features/palette/CommandPalette').then((module) => ({ default: module.CommandPalette })));

function StorageBanner() {
  const warning = useApp((state) => state.storageWarning);
  if (!warning) return null;
  return <div className="storage-banner" role="alert"><AlertTriangle size={16} /><span>{warning}</span></div>;
}

function Workspace() {
  const activeThread = useApp((state) => state.activeThreadId ? state.threads.find((thread) => thread.id === state.activeThreadId) || null : null);
  const inspectorOpen = useApp((state) => state.inspectorOpen);
  const setInspectorOpen = useApp((state) => state.setInspectorOpen);
  const showInspector = Boolean(activeThread && inspectorOpen);
  return (
    <div className={'workspace' + (showInspector ? '' : ' no-inspector')}>
      <ThreadSidebar />
      <div className="main-column">
        <Topbar />
        <ChatView />
      </div>
      {showInspector ? <Inspector /> : null}
      {showInspector ? <button type="button" className="inspector-scrim" aria-label="Close inspector" onClick={() => setInspectorOpen(false)} /> : null}
    </div>
  );
}

export default function App() {
  const ready = useApp((state) => state.ready);
  const view = useApp((state) => state.view);
  const paletteOpen = useApp((state) => state.paletteOpen);
  const activeThread = useApp((state) => state.activeThreadId ? state.threads.find((thread) => thread.id === state.activeThreadId) || null : null);

  useEffect(() => {
    void useApp.getState().init();
    const onHash = () => useApp.getState().syncFromHash();
    window.addEventListener('hashchange', onHash);
    if (window.innerWidth < 1180) useApp.getState().setInspectorOpen(false);
    const onResize = () => { if (window.innerWidth < 1180 && useApp.getState().inspectorOpen) useApp.getState().setInspectorOpen(false); };
    window.addEventListener('resize', onResize);
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onMedia = () => applyUiToDocument(useApp.getState().ui);
    media.addEventListener?.('change', onMedia);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('resize', onResize);
      media.removeEventListener?.('change', onMedia);
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        useApp.getState().setPaletteOpen(true);
      } else if (mod && event.shiftKey && event.key.toLowerCase() === 'o') {
        event.preventDefault();
        useApp.getState().newThread();
      } else if (mod && event.key === '/') {
        event.preventDefault();
        useApp.getState().setShortcutsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    document.title = activeThread && activeThread.title !== 'New thread' ? activeThread.title + ' · Folio' : 'Folio';
  }, [activeThread?.title]);

  if (!ready) {
    return <div className="splash"><div className="splash-brand">Folio<span>.</span></div><p>Opening your desk…</p></div>;
  }

  return (
    <>
      {view === 'settings' ? <Suspense fallback={<div className="splash"><div className="splash-brand">Folio<span>.</span></div><p>Opening settings…</p></div>}><SettingsView /></Suspense> : <Workspace />}
      <StorageBanner />
      <ModelPickerDialog />
      <ConnectionDialog />
      <WorkspaceDialog />
      {paletteOpen ? <Suspense fallback={null}><CommandPalette /></Suspense> : null}
      <ShortcutsDialog />
      <CopyFallbackDialog />
      <ToastViewport />
    </>
  );
}
