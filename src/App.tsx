import { lazy, Suspense, useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';
import { applyUiToDocument, useApp } from './store/app';
import { ThreadSidebar } from './features/chat/ThreadSidebar';
import { Topbar } from './features/chat/Topbar';
import { ChatView } from './features/chat/ChatView';
import { CopyFallbackDialog } from './components/CopyFallbackDialog';
import { ToastViewport } from './components/ToastViewport';
import { PwaNotice } from './components/PwaNotice';

const SettingsView = lazy(() => import('./features/settings/SettingsView').then((module) => ({ default: module.SettingsView })));
const CommandPalette = lazy(() => import('./features/palette/CommandPalette').then((module) => ({ default: module.CommandPalette })));
const ArtifactPanel = lazy(() => import('./features/artifacts/ArtifactPanel').then((module) => ({ default: module.ArtifactPanel })));
const Inspector = lazy(() => import('./features/inspector/Inspector').then((module) => ({ default: module.Inspector })));
const ShareDialog = lazy(() => import('./features/share/ShareDialog').then((module) => ({ default: module.ShareDialog })));
const ShareView = lazy(() => import('./features/share/ShareView').then((module) => ({ default: module.ShareView })));
const ModelPickerDialog = lazy(() => import('./features/connections/ModelPickerDialog').then((module) => ({ default: module.ModelPickerDialog })));
const ConnectionDialog = lazy(() => import('./features/connections/ConnectionDialog').then((module) => ({ default: module.ConnectionDialog })));
const WorkspaceDialog = lazy(() => import('./features/workspaces/WorkspaceDialog').then((module) => ({ default: module.WorkspaceDialog })));
const ShortcutsDialog = lazy(() => import('./features/shortcuts/ShortcutsDialog').then((module) => ({ default: module.ShortcutsDialog })));

function StorageBanner() {
  const warning = useApp((state) => state.storageWarning);
  if (!warning) return null;
  return <div className="storage-banner" role="alert"><AlertTriangle size={16} /><span>{warning}</span></div>;
}

function Workspace() {
  const activeThread = useApp((state) => state.activeThreadId ? state.threads.find((thread) => thread.id === state.activeThreadId) || null : null);
  const inspectorOpen = useApp((state) => state.inspectorOpen);
  const setInspectorOpen = useApp((state) => state.setInspectorOpen);
  const artifactPanelOpen = useApp((state) => state.artifactPanelOpen);
  const closeArtifactPanel = useApp((state) => state.closeArtifactPanel);
  const showArtifact = Boolean(activeThread && artifactPanelOpen);
  const showInspector = Boolean(activeThread && inspectorOpen && !showArtifact);
  const showRail = showArtifact || showInspector;
  return (
    <div className={'workspace' + (showRail ? '' : ' no-inspector')}>
      <ThreadSidebar />
      <div className="main-column">
        <Topbar />
        <ChatView />
      </div>
      {showArtifact ? <Suspense fallback={null}><ArtifactPanel /></Suspense> : showInspector ? <Suspense fallback={null}><Inspector /></Suspense> : null}
      {showRail ? <button type="button" className="inspector-scrim" aria-label="Close panel" onClick={() => { if (showArtifact) closeArtifactPanel(); else setInspectorOpen(false); }} /> : null}
    </div>
  );
}

export default function App() {
  const ready = useApp((state) => state.ready);
  const view = useApp((state) => state.view);
  const paletteOpen = useApp((state) => state.paletteOpen);
  const activeThread = useApp((state) => state.activeThreadId ? state.threads.find((thread) => thread.id === state.activeThreadId) || null : null);
  const shareDialogThreadId = useApp((state) => state.shareDialogThreadId);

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
      {view === 'settings' ? <Suspense fallback={<div className="splash"><div className="splash-brand">Folio<span>.</span></div><p>Opening settings…</p></div>}><SettingsView /></Suspense> : view === 'share' ? <Suspense fallback={<div className="splash"><div className="splash-brand">Folio<span>.</span></div><p>Opening shared snapshot…</p></div>}><ShareView /></Suspense> : <Workspace />}
      <StorageBanner />
      <Suspense fallback={null}><ModelPickerDialog /></Suspense>
      <Suspense fallback={null}><ConnectionDialog /></Suspense>
      <Suspense fallback={null}><WorkspaceDialog /></Suspense>
      {paletteOpen ? <Suspense fallback={null}><CommandPalette /></Suspense> : null}
      {shareDialogThreadId ? <Suspense fallback={null}><ShareDialog /></Suspense> : null}
      <Suspense fallback={null}><ShortcutsDialog /></Suspense>
      <CopyFallbackDialog />
      <ToastViewport />
      <PwaNotice />
    </>
  );
}
