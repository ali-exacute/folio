import { ArrowLeft, ChevronRight, Database, Download, FileText, Info, Keyboard, Monitor, Moon, Palette, Plus, RefreshCw, Settings2, Sparkles, Sun, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useApp, type SettingsSection } from '../../store/app';
import { BackupPanel } from '../backup/BackupPanel';
import { PromptLibrary } from '../prompts/PromptLibrary';
import { SkillsPanel } from '../skills/SkillsPanel';
import { APP_VERSION, PROTOCOL_LABELS } from '../../lib/constants';
import { formatCount } from '../../lib/format';
import { promptInstall, usePwaState } from '../../lib/pwa';

const NAV: Array<{ id: SettingsSection; label: string; icon: typeof Settings2 }> = [
  { id: 'connections', label: 'Connections', icon: Settings2 },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'data', label: 'Data & privacy', icon: Database },
  { id: 'prompts', label: 'Prompts', icon: FileText },
  { id: 'skills', label: 'Skills', icon: Sparkles },
  { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard },
  { id: 'about', label: 'About', icon: Info },
];

const SHORTCUTS: Array<[string, string]> = [
  ['Ctrl/Cmd + K', 'Open the command palette'],
  ['Ctrl/Cmd + Shift + O', 'Start a new thread'],
  ['Ctrl/Cmd + Enter', 'Send from the composer'],
  ['Enter', 'Send (Shift + Enter adds a line)'],
  ['Esc', 'Stop or close the current overlay'],
  ['Ctrl/Cmd + V', 'Paste text or an image into the composer'],
];

function ConnectionsPanel() {
  const connections = useApp((state) => state.connections);
  const secrets = useApp((state) => state.secrets);
  const modelCache = useApp((state) => state.modelCache);
  const modelLoading = useApp((state) => state.modelLoading);
  const modelErrors = useApp((state) => state.modelErrors);
  const loadModels = useApp((state) => state.loadModels);
  const openConnectionEditor = useApp((state) => state.openConnectionEditor);
  const openModelPicker = useApp((state) => state.openModelPicker);
  return (
    <>
      <section className="settings-section">
        <div className="settings-section-head">
          <div><h2>Connections</h2><p className="settings-lead">Each connection is one API URL and its key. Folio sends requests straight from this browser to that URL.</p></div>
          <button type="button" className="btn btn-primary" onClick={() => openConnectionEditor(null)}><Plus size={15} /> Add connection</button>
        </div>
        {connections.length === 0 ? <div className="empty-panel"><h3>No connections</h3><p>Add an OpenAI-compatible, Anthropic, or Google Gemini endpoint to begin.</p><button type="button" className="btn btn-primary" onClick={() => openConnectionEditor(null)}><Plus size={15} /> Add connection</button></div> : (
          <div className="connection-list">
            {connections.map((connection) => {
              const secret = secrets[connection.id];
              const count = modelCache[connection.id]?.length || 0;
              const loading = Boolean(modelLoading[connection.id]);
              const error = modelErrors[connection.id];
              return (
                <div key={connection.id} className="connection-row">
                  <div className="connection-main">
                    <div className="connection-title-line"><h3>{connection.name}</h3><span className="connection-protocol">{PROTOCOL_LABELS[connection.protocol]}</span></div>
                    <p className="connection-url">{connection.baseUrl}</p>
                    <p className="connection-meta">{secret?.apiKey ? 'Key present' : connection.auth === 'none' ? 'No key needed' : 'No key saved'} · {connection.rememberKey ? 'Remembered on this device' : 'This tab only'} · {count ? count + ' models cached' : 'Models not loaded'}</p>
                    {error ? <div className="inline-error" role="alert">{error}</div> : null}
                  </div>
                  <div className="connection-actions">
                    <button type="button" className="btn btn-small" onClick={() => void loadModels(connection.id)} disabled={loading}><RefreshCw size={13} className={loading ? 'spin' : ''} /> {loading ? 'Loading' : 'Load models'}</button>
                    <button type="button" className="btn btn-small" onClick={openModelPicker}>Use</button>
                    <button type="button" className="btn btn-small" onClick={() => openConnectionEditor(connection.id)}>Edit</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      <section className="settings-section">
        <h3>About browser access</h3>
        <p className="settings-lead">GitHub Pages can only serve files; it cannot proxy requests or hide a key. If an endpoint refuses browser requests, configure it or a gateway to allow this page's origin, including the Authorization or x-api-key header. The connection dialog's Test button shows the provider's error without spending chat tokens.</p>
      </section>
    </>
  );
}

function AppearancePanel() {
  const ui = useApp((state) => state.ui);
  const updateUi = useApp((state) => state.updateUi);
  return (
    <>
      <section className="settings-section">
        <h2>Appearance</h2>
        <p className="settings-lead">System typography, a calm canvas, and translucent structural layers. No font or asset comes from a CDN.</p>
        <h3>Theme</h3>
        <div className="choice-grid" role="group" aria-label="Theme">
          {[
            { value: 'system', label: 'System', icon: Monitor },
            { value: 'light', label: 'Light', icon: Sun },
            { value: 'dark', label: 'Dark', icon: Moon },
          ].map((choice) => {
            const Icon = choice.icon;
            const active = ui.theme === choice.value;
            return <button key={choice.value} type="button" className={'choice-card' + (active ? ' is-active' : '')} aria-pressed={active} onClick={() => updateUi({ theme: choice.value as typeof ui.theme })}><Icon size={20} /><span>{choice.label}</span></button>;
          })}
        </div>
        <h3>Text size</h3>
        <div className="choice-grid two" role="group" aria-label="Text size">
          {[{ value: 'comfortable', label: 'Comfortable' }, { value: 'large', label: 'Large' }].map((choice) => (
            <button key={choice.value} type="button" className={'choice-card text-choice' + (ui.textSize === choice.value ? ' is-active' : '')} aria-pressed={ui.textSize === choice.value} onClick={() => updateUi({ textSize: choice.value as typeof ui.textSize })}><span>{choice.label}</span></button>
          ))}
        </div>
      </section>
      <section className="settings-section">
        <h3>Composer</h3>
        <label className="checkbox-row"><input type="checkbox" checked={ui.sendOnEnter} onChange={(event) => updateUi({ sendOnEnter: event.target.checked })} /><span><strong>Enter sends</strong><small>When off, Enter adds a line and Ctrl/Cmd + Enter sends. Shift + Enter always adds a line.</small></span></label>
      </section>
      <section className="settings-section">
        <h3>Transparency</h3>
        <label className="checkbox-row"><input type="checkbox" checked={ui.reduceTransparency} onChange={(event) => updateUi({ reduceTransparency: event.target.checked })} /><span><strong>Reduce transparency</strong><small>Use solid surfaces instead of blurred glass. Folio also honors the system reduced-transparency preference automatically.</small></span></label>
      </section>
    </>
  );
}

function ShortcutsPanel() {
  return (
    <section className="settings-section">
      <h2>Keyboard shortcuts</h2>
      <p className="settings-lead">Everything essential also has a visible control. Shortcuts are an accelerator, not the only path.</p>
      <div className="shortcut-table">
        {SHORTCUTS.map(([keys, description]) => <div key={keys} className="shortcut-row"><kbd>{keys}</kbd><span>{description}</span></div>)}
      </div>
    </section>
  );
}

function AboutPanel() {
  const pwa = usePwaState();
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [installing, setInstalling] = useState(false);
  const install = async () => {
    if (!pwa.installAvailable) { setShowInstallHelp(true); return; }
    setInstalling(true);
    try {
      const accepted = await promptInstall();
      if (!accepted) setShowInstallHelp(true);
    } finally { setInstalling(false); }
  };
  return (
    <section className="settings-section about-panel">
      <div className="about-brand">Folio<span>.</span></div>
      <h2>A quiet AI workspace for your own models.</h2>
      <p className="settings-lead">Version {APP_VERSION}. Static files, a browser, and the endpoint you choose. No accounts, analytics, trackers, remote fonts, or bundled API keys.</p>
      <div className="install-card">
        <div><h3>Install app</h3><p>Install Folio for a standalone window and offline app shell. Stored chats remain in this browser.</p></div>
        <button type="button" className="btn btn-primary" onClick={() => void install()} disabled={pwa.installed || installing}><Download size={15} /> {pwa.installed ? 'Installed' : installing ? 'Opening installer…' : 'Install app'}</button>
        {showInstallHelp && !pwa.installed ? <p className="field-hint install-help">If your browser does not show an install prompt, open its menu and choose <strong>Install app</strong>, <strong>Install Folio</strong>, or <strong>Add to Home Screen</strong>. On iPhone or iPad, use Share → Add to Home Screen.</p> : null}
      </div>
      <div className="about-grid">
        <div><h3>Where your data lives</h3><p>Threads, projects, artifacts and their versions, references, prompts, workspaces, folders, attachments, and connection settings are stored in this browser's IndexedDB. Non-secret appearance and repository preferences use localStorage. Keys stay in the tab unless you explicitly remember them. Skills live in your GitHub repository; the GitHub token is never included in a backup.</p></div>
        <div><h3>What leaves the browser</h3><p>When you send a message or generate a title, Folio calls the configured model API with your prompt, the active branch, composed instructions and enabled references, active skills, and attached images. With Web on, the model may call a search tool; each query it writes is sent to Mwmbl and up to five excerpts come back to the model as untrusted evidence. It can search more than once per reply. Turn Web off in the composer to prevent any search request. If you configure Skills, Folio also calls GitHub's API. Share snapshots are packed into the link fragment and never uploaded.</p></div>
        <div><h3>What a static site cannot do</h3><p>It cannot hide an API key from someone with access to this browser, fix a provider's CORS policy, or run a proxy. Use scoped keys, a CORS-enabled gateway, and sensible workplace data rules.</p></div>
        <div><h3>What Folio is not</h3><p>No autonomous agents, arbitrary tool execution, full-page browsing, code execution, cloud sync, or OCR. The only model-chosen tool is a bounded Mwmbl search returning excerpts, not page navigation. Skills are instructions only; their scripts are not run. Artifact previews are static and cannot execute scripts or fetch remote assets.</p></div>
      </div>
    </section>
  );
}

export function SettingsView() {
  const section = useApp((state) => state.settingsSection);
  const setSection = useApp((state) => state.setSettingsSection);
  const closeSettings = useApp((state) => state.closeSettings);
  return (
    <div className="settings-view">
      <header className="settings-header">
        <button type="button" className="btn btn-quiet" onClick={closeSettings}><ArrowLeft size={16} /> Back to workspace</button>
        <div className="settings-brand">Folio<span>.</span></div>
        <span className="settings-header-note">Local-first</span>
      </header>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {NAV.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} type="button" className={'settings-nav-item' + (section === item.id ? ' is-active' : '')} onClick={() => setSection(item.id)}>
                <Icon size={16} /><span>{item.label}</span><ChevronRight size={14} className="settings-nav-chevron" />
              </button>
            );
          })}
        </nav>
        <main className="settings-content">
          {section === 'connections' ? <ConnectionsPanel /> : null}
          {section === 'appearance' ? <AppearancePanel /> : null}
          {section === 'data' ? <BackupPanel /> : null}
          {section === 'prompts' ? <PromptLibrary /> : null}
          {section === 'skills' ? <SkillsPanel /> : null}
          {section === 'shortcuts' ? <ShortcutsPanel /> : null}
          {section === 'about' ? <AboutPanel /> : null}
        </main>
      </div>
    </div>
  );
}
