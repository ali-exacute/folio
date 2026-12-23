import { Command } from 'cmdk';
import { BookOpen, Clock, Database, FolderKanban, Keyboard, Layers, MessageSquarePlus, Moon, PanelRight, Search, Settings2, Sparkles, Sun } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { useApp } from '../../store/app';
import { copyText } from '../../lib/ui/clipboard';
import { threadToMarkdown } from '../../lib/chat/export';

export function CommandPalette() {
  const open = useApp((state) => state.paletteOpen);
  const setOpen = useApp((state) => state.setPaletteOpen);
  const threads = useApp((state) => state.threads);
  const nodes = useApp((state) => state.nodes);
  const references = useApp((state) => state.references);
  const activeThreadId = useApp((state) => state.activeThreadId);
  const activeWorkspaceId = useApp((state) => state.activeWorkspaceId);
  const workspaces = useApp((state) => state.workspaces);
  const newThread = useApp((state) => state.newThread);
  const newTemporaryThread = useApp((state) => state.newTemporaryThread);
  const projects = useApp((state) => state.projects);
  const openProject = useApp((state) => state.openProject);
  const createProject = useApp((state) => state.createProject);
  const openThread = useApp((state) => state.openThread);
  const openSettings = useApp((state) => state.openSettings);
  const openModelPicker = useApp((state) => state.openModelPicker);
  const openWorkspaceEditor = useApp((state) => state.openWorkspaceEditor);
  const setShortcutsOpen = useApp((state) => state.setShortcutsOpen);
  const setInspectorOpen = useApp((state) => state.setInspectorOpen);
  const updateUi = useApp((state) => state.updateUi);
  const pushToast = useApp((state) => state.pushToast);

  const activeThread = activeThreadId ? threads.find((thread) => thread.id === activeThreadId) : null;
  const activeWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceId) || workspaces[0] || null;
  const sortedThreads = [...threads].filter((thread) => !thread.archived && !thread.temporary).sort((a, b) => b.updatedAt - a.updatedAt);

  const close = () => setOpen(false);
  const run = (fn: () => void | Promise<void>) => () => { close(); void fn(); };
  const toggleTheme = () => {
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    updateUi({ theme: current === 'dark' ? 'light' : 'dark' });
  };
  const copyTranscript = async () => {
    if (!activeThread) { pushToast('Open a thread first.', 'info'); return; }
    const ok = await copyText(threadToMarkdown(activeThread, nodes, references));
    pushToast(ok ? 'Transcript copied as Markdown.' : 'Clipboard was blocked. Use the copy dialog.', ok ? 'success' : 'error');
  };

  return (
    <Modal open={open} onOpenChange={setOpen} title="Command palette" size="md" className="palette-modal">
      <Command label="Command palette" className="cmdk">
        <div className="palette-input-wrap"><Search size={17} /><Command.Input autoFocus placeholder="Search threads or actions…" /></div>
        <Command.List>
          <Command.Empty>No matches.</Command.Empty>
          <Command.Group heading="Actions">
            <Command.Item value="new thread start chat" onSelect={run(newThread)}><MessageSquarePlus size={16} /><span>New thread</span><kbd>Ctrl Shift O</kbd></Command.Item>
            <Command.Item value="new temporary chat memory only" onSelect={run(newTemporaryThread)}><Clock size={16} /><span>New temporary chat</span></Command.Item>
            <Command.Item value="new project instructions sources" onSelect={run(async () => { await createProject({ name: 'New project' }); })}><FolderKanban size={16} /><span>New project</span></Command.Item>
            <Command.Item value="new workspace project folder" onSelect={run(() => openWorkspaceEditor(null))}><Layers size={16} /><span>New workspace</span></Command.Item>
            {activeWorkspace ? <Command.Item value="workspace settings project instructions" onSelect={run(() => openWorkspaceEditor(activeWorkspace.id))}><Layers size={16} /><span>Workspace settings</span></Command.Item> : null}
            <Command.Item value="choose model picker" onSelect={run(openModelPicker)}><Settings2 size={16} /><span>Choose a model</span></Command.Item>
            <Command.Item value="connections add endpoint api key" onSelect={run(() => openSettings('connections'))}><Settings2 size={16} /><span>Connections</span></Command.Item>
            <Command.Item value="prompt library saved prompts" onSelect={run(() => openSettings('prompts'))}><BookOpen size={16} /><span>Prompt library</span></Command.Item>
            <Command.Item value="skills github agent skills" onSelect={run(() => openSettings('skills'))}><Sparkles size={16} /><span>Skills</span></Command.Item>
            <Command.Item value="data backup privacy import export" onSelect={run(() => openSettings('data'))}><Database size={16} /><span>Data and privacy</span></Command.Item>
            <Command.Item value="toggle theme dark light" onSelect={run(toggleTheme)}>{document.documentElement.getAttribute('data-theme') === 'dark' ? <Sun size={16} /> : <Moon size={16} />}<span>Toggle light / dark theme</span></Command.Item>
            {activeThread ? <Command.Item value="toggle inspector panel context" onSelect={run(() => setInspectorOpen(!useApp.getState().inspectorOpen))}><PanelRight size={16} /><span>Toggle inspector</span></Command.Item> : null}
            {activeThread ? <Command.Item value="copy transcript markdown" onSelect={run(copyTranscript)}><BookOpen size={16} /><span>Copy transcript as Markdown</span></Command.Item> : null}
            <Command.Item value="keyboard shortcuts help" onSelect={run(() => setShortcutsOpen(true))}><Keyboard size={16} /><span>Keyboard shortcuts</span></Command.Item>
          </Command.Group>
          {projects.length ? (
            <Command.Group heading="Projects">
              {projects.map((project) => <Command.Item key={project.id} value={project.name + ' project ' + project.id} onSelect={run(() => openProject(project.id))}><FolderKanban size={16} /><span>{project.name}</span></Command.Item>)}
            </Command.Group>
          ) : null}
          <Command.Group heading="Threads">
            {sortedThreads.map((thread) => (
              <Command.Item key={thread.id} value={thread.title + ' ' + thread.id} onSelect={run(() => openThread(thread.id))}>
                <span className="palette-thread-icon">#</span><span>{thread.title}</span>
              </Command.Item>
            ))}
          </Command.Group>
        </Command.List>
      </Command>
    </Modal>
  );
}
