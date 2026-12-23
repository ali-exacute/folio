import { useEffect, useMemo, useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { motion, useReducedMotion } from 'motion/react';
import { Archive, ArchiveRestore, Check, ChevronDown, ChevronRight, Copy, Folder as FolderIcon, FolderPlus, GitFork, MoreHorizontal, Pencil, Pin, PinOff, Plus, Search, Share2, Trash2, X } from 'lucide-react';
import { useApp } from '../../store/app';
import { Modal } from '../../components/Modal';
import { copyText } from '../../lib/ui/clipboard';
import { threadToMarkdown } from '../../lib/chat/export';
import { latestDescendant } from '../../lib/chat/tree';
import { formatRelative } from '../../lib/format';
import { DEFAULT_WORKSPACE_ID } from '../../lib/constants';
import type { Folder, MessageNode, Thread } from '../../types';

function findMatchNode(nodes: Record<string, MessageNode>, threadId: string, query: string): MessageNode | null {
  const lower = query.toLowerCase();
  let best: MessageNode | null = null;
  for (const node of Object.values(nodes)) {
    if (node.threadId !== threadId) continue;
    if ((node.text + ' ' + (node.reasoning || '')).toLowerCase().includes(lower)) {
      if (!best || node.createdAt > best.createdAt) best = node;
    }
  }
  return best;
}

function snippetFor(node: MessageNode | null, query: string): string {
  if (!node || !query.trim()) return '';
  const source = node.text || node.reasoning || '';
  const at = source.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0) return '';
  const start = Math.max(0, at - 34);
  const end = Math.min(source.length, at + query.length + 70);
  return (start > 0 ? '…' : '') + source.slice(start, end).replace(/\s+/g, ' ').trim() + (end < source.length ? '…' : '');
}

interface ThreadGroup { key: string; label: string; items: Thread[]; folder?: Folder }

export function ThreadSidebar() {
  const threads = useApp((state) => state.threads);
  const nodes = useApp((state) => state.nodes);
  const references = useApp((state) => state.references);
  const models = useApp((state) => state.models);
  const activeThreadId = useApp((state) => state.activeThreadId);
  const activeWorkspaceId = useApp((state) => state.activeWorkspaceId);
  const workspaces = useApp((state) => state.workspaces);
  const folders = useApp((state) => state.folders);
  const sidebarOpen = useApp((state) => state.sidebarOpen);
  const setSidebarOpen = useApp((state) => state.setSidebarOpen);
  const openThread = useApp((state) => state.openThread);
  const newThread = useApp((state) => state.newThread);
  const setActiveLeaf = useApp((state) => state.setActiveLeaf);
  const renameThread = useApp((state) => state.renameThread);
  const togglePin = useApp((state) => state.togglePin);
  const toggleArchive = useApp((state) => state.toggleArchive);
  const deleteThread = useApp((state) => state.deleteThread);
  const forkThread = useApp((state) => state.forkThread);
  const openSettings = useApp((state) => state.openSettings);
  const connections = useApp((state) => state.connections);
  const pushToast = useApp((state) => state.pushToast);
  const selectWorkspace = useApp((state) => state.selectWorkspace);
  const openWorkspaceEditor = useApp((state) => state.openWorkspaceEditor);
  const createFolder = useApp((state) => state.createFolder);
  const updateFolder = useApp((state) => state.updateFolder);
  const deleteFolder = useApp((state) => state.deleteFolder);
  const moveThread = useApp((state) => state.moveThread);
  const projects = useApp((state) => state.projects);
  const activeProjectId = useApp((state) => state.activeProjectId);
  const openProject = useApp((state) => state.openProject);
  const createProject = useApp((state) => state.createProject);
  const newTemporaryThread = useApp((state) => state.newTemporaryThread);
  const moveThreadToProject = useApp((state) => state.moveThreadToProject);
  const openShareDialog = useApp((state) => state.openShareDialog);

  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [renameTarget, setRenameTarget] = useState<Thread | null>(null);
  const [renameText, setRenameText] = useState('');
  const [collapsedFolders, setCollapsedFolders] = useState<string[]>([]);
  const [folderDialog, setFolderDialog] = useState<{ mode: 'new' } | { mode: 'rename'; folder: Folder } | null>(null);
  const [folderName, setFolderName] = useState('');
  const [moveTarget, setMoveTarget] = useState<Thread | null>(null);
  const [moveWorkspaceId, setMoveWorkspaceId] = useState('');
  const [moveFolderId, setMoveFolderId] = useState('');
  const reducedMotion = useReducedMotion();
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 900px)');
    const onChange = () => setIsMobile(media.matches);
    onChange();
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, []);

  const query = search.trim();
  const lowerQuery = query.toLowerCase();
  const activeWorkspaceKey = activeWorkspaceId || DEFAULT_WORKSPACE_ID;
  const activeWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceKey) || workspaces[0] || null;
  const workspaceThreads = useMemo(() => threads.filter((thread) => !thread.temporary && (thread.workspaceId || DEFAULT_WORKSPACE_ID) === activeWorkspaceKey), [threads, activeWorkspaceKey]);
  const workspaceFolders = useMemo(() => folders.filter((folder) => folder.workspaceId === activeWorkspaceKey).sort((a, b) => a.createdAt - b.createdAt), [folders, activeWorkspaceKey]);
  const archivedCount = workspaceThreads.filter((thread) => thread.archived).length;
  const projectById = useMemo(() => new Map(projects.map((project) => [project.id, project])), [projects]);
  const searchProjectMatches = useMemo(() => query ? projects.filter((project) => project.name.toLowerCase().includes(lowerQuery)) : [], [projects, query, lowerQuery]);

  const rows = useMemo(() => {
    const list = query ? threads.filter((thread) => !thread.temporary) : workspaceThreads.filter((thread) => (showArchived ? true : !thread.archived));
    const filtered = query ? list.filter((thread) => {
      if (thread.title.toLowerCase().includes(lowerQuery)) return true;
      const project = thread.projectId ? projectById.get(thread.projectId) : null;
      if (project?.name.toLowerCase().includes(lowerQuery)) return true;
      return Boolean(findMatchNode(nodes, thread.id, query));
    }) : list;
    return [...filtered].sort((a, b) => {
      if (a.archived !== b.archived) return a.archived ? 1 : -1;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }, [workspaceThreads, threads, nodes, query, lowerQuery, showArchived, projectById]);

  const openRow = async (thread: Thread) => {
    if (query) {
      const match = findMatchNode(nodes, thread.id, query);
      if (match) await setActiveLeaf(thread.id, latestDescendant(nodes, match.id));
    }
    openThread(thread.id);
  };

  const copyThread = async (thread: Thread) => {
    const markdown = threadToMarkdown(thread, nodes, references);
    const ok = await copyText(markdown);
    pushToast(ok ? 'Transcript copied as Markdown.' : 'Clipboard was blocked. Use the copy dialog.', ok ? 'success' : 'error');
  };

  const confirmDelete = async (thread: Thread) => {
    if (!window.confirm('Delete "' + thread.title + '"? Its messages and references will be removed.')) return;
    await deleteThread(thread.id);
    pushToast('Thread deleted.', 'info');
  };

  const pinned = rows.filter((thread) => thread.pinned && !thread.archived);
  const rest = rows.filter((thread) => !(thread.pinned && !thread.archived));
  const groups: ThreadGroup[] = query ? [{ key: 'results', label: 'Thread results', items: rows }] : [
    ...(pinned.length ? [{ key: 'pinned', label: 'Pinned', items: pinned }] : []),
    ...workspaceFolders.map((folder) => ({ key: 'folder-' + folder.id, label: folder.name, folder, items: rest.filter((thread) => thread.folderId === folder.id) })),
    ...(() => {
      const unfiled = rest.filter((thread) => !thread.folderId || !workspaceFolders.some((folder) => folder.id === thread.folderId));
      return unfiled.length ? [{ key: 'unfiled', label: 'Unfiled', items: unfiled }] : [];
    })(),
  ];
  const visibleGroups = groups.filter((group) => group.folder || group.items.length > 0);

  const openMove = (thread: Thread) => {
    setMoveTarget(thread);
    setMoveWorkspaceId(thread.workspaceId || activeWorkspaceKey);
    setMoveFolderId(thread.folderId || '');
  };

  const saveMove = async () => {
    if (!moveTarget || !moveWorkspaceId) return;
    await moveThread(moveTarget.id, moveWorkspaceId, moveFolderId || null);
    setMoveTarget(null);
    pushToast('Thread moved.', 'success');
  };

  const openNewFolder = () => { setFolderDialog({ mode: 'new' }); setFolderName(''); };
  const openRenameFolder = (folder: Folder) => { setFolderDialog({ mode: 'rename', folder }); setFolderName(folder.name); };

  const saveFolder = async () => {
    const clean = folderName.trim();
    if (!clean || !folderDialog) return;
    try {
      if (folderDialog.mode === 'new') await createFolder(activeWorkspaceKey, clean);
      else await updateFolder(folderDialog.folder.id, { name: clean });
      setFolderDialog(null);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : 'Folder could not be saved.', 'error');
    }
  };

  const removeFolder = async (folder: Folder) => {
    if (!window.confirm('Delete folder "' + folder.name + '"? Threads inside will move to Unfiled.')) return;
    await deleteFolder(folder.id);
    pushToast('Folder deleted.', 'info');
  };

  const toggleFolder = (folderId: string) => {
    setCollapsedFolders((current) => current.includes(folderId) ? current.filter((id) => id !== folderId) : [...current, folderId]);
  };

  const moveFolderOptions = folders.filter((folder) => folder.workspaceId === moveWorkspaceId).sort((a, b) => a.createdAt - b.createdAt);

  const renderRow = (thread: Thread) => {
    const match = query ? findMatchNode(nodes, thread.id, query) : null;
    const model = thread.currentModelKey ? models[thread.currentModelKey] : undefined;
    const project = thread.projectId ? projectById.get(thread.projectId) : null;
    const snippet = snippetFor(match, query);
    return (
      <div key={thread.id} className={'thread-row' + (thread.id === activeThreadId ? ' is-active' : '') + (thread.archived ? ' is-archived' : '')}>
        <button type="button" className="thread-main" onClick={() => void openRow(thread)}>
          <span className="thread-title-line">
            {thread.pinned ? <Pin size={12} className="thread-pin" /> : null}
            <span className="thread-title">{thread.title}</span>
          </span>
          <span className="thread-meta">{project ? project.name + ' · ' : ''}{model ? model.modelId : 'No model'} · {formatRelative(thread.updatedAt)}</span>
          {snippet ? <span className="thread-snippet">{snippet}</span> : null}
        </button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button type="button" className="icon-btn thread-more" aria-label={'Actions for ' + thread.title}><MoreHorizontal size={16} /></button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="menu-content" align="end" sideOffset={4}>
              <DropdownMenu.Item className="menu-item" onSelect={() => void togglePin(thread.id)}>
                {thread.pinned ? <PinOff size={15} /> : <Pin size={15} />} {thread.pinned ? 'Unpin' : 'Pin'}
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => { setRenameTarget(thread); setRenameText(thread.title); }}>
                <Pencil size={15} /> Rename
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => openMove(thread)}>
                <FolderIcon size={15} /> Move to…
              </DropdownMenu.Item>
              <DropdownMenu.Sub>
                <DropdownMenu.SubTrigger className="menu-item"><FolderIcon size={15} /> Move to project</DropdownMenu.SubTrigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.SubContent className="menu-content" sideOffset={6}>
                    <DropdownMenu.Item className="menu-item" onSelect={() => void moveThreadToProject(thread.id, null)}>{!thread.projectId ? <Check size={14} /> : null} No project</DropdownMenu.Item>
                    {projects.map((item) => (
                      <DropdownMenu.Item key={item.id} className="menu-item" onSelect={() => void moveThreadToProject(thread.id, item.id)}>
                        {item.id === thread.projectId ? <Check size={14} /> : <span className="menu-spacer" />}<span className="workspace-option-name">{item.name}</span>
                      </DropdownMenu.Item>
                    ))}
                  </DropdownMenu.SubContent>
                </DropdownMenu.Portal>
              </DropdownMenu.Sub>
              <DropdownMenu.Item className="menu-item" onSelect={() => void forkThread(thread.id)}>
                <GitFork size={15} /> Fork from latest
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => void copyThread(thread)}>
                <Copy size={15} /> Copy as Markdown
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => openShareDialog(thread.id)}>
                <Share2 size={15} /> Share
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => void toggleArchive(thread.id)}>
                {thread.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />} {thread.archived ? 'Restore' : 'Archive'}
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="menu-separator" />
              <DropdownMenu.Item className="menu-item menu-danger" onSelect={() => void confirmDelete(thread)}>
                <Trash2 size={15} /> Delete
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    );
  };

  const addProject = async () => {
    await createProject({ name: 'New project' });
    pushToast('Project created. Add instructions and sources.', 'success');
  };

  return (
    <>
      <motion.aside
        className={'sidebar' + (sidebarOpen ? ' is-open' : '')}
        aria-label="Threads"
        initial={false}
        animate={isMobile ? (reducedMotion ? { opacity: sidebarOpen ? 1 : 0 } : { x: sidebarOpen ? 0 : '-104%' }) : { x: 0, opacity: 1 }}
        transition={isMobile && !reducedMotion ? { type: 'spring', bounce: 0, duration: 0.35 } : { duration: isMobile ? 0.12 : 0 }}
        drag={isMobile && !reducedMotion && sidebarOpen ? 'x' : false}
        dragConstraints={{ left: -320, right: 0 }}
        dragElastic={0.08}
        dragTransition={{ bounceStiffness: 500, bounceDamping: 35 }}
        onDragEnd={(_event, info) => { if (isMobile && !reducedMotion && (info.offset.x < -80 || info.velocity.x < -500)) setSidebarOpen(false); }}
      >
        <div className="sidebar-head">
          <div className="brand">Folio<span className="brand-dot">.</span></div>
          <button type="button" className="icon-btn sidebar-close" onClick={() => setSidebarOpen(false)} aria-label="Close threads"><X size={18} /></button>
        </div>
        <div className="sidebar-workspace-row">
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button type="button" className="workspace-trigger" aria-label={'Switch workspace: ' + (activeWorkspace?.name || 'Workspace')} title="Switch workspace">
                <span className="workspace-trigger-name">{activeWorkspace?.name || 'Workspace'}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="menu-content workspace-menu" align="start" sideOffset={4}>
                <DropdownMenu.RadioGroup value={activeWorkspaceKey}>
                  {workspaces.map((workspace) => (
                    <DropdownMenu.RadioItem key={workspace.id} value={workspace.id} className="menu-item" onSelect={() => selectWorkspace(workspace.id)}>
                      <span className="workspace-option-name">{workspace.name}</span>
                      <DropdownMenu.ItemIndicator className="menu-check"><Check size={14} aria-hidden="true" /></DropdownMenu.ItemIndicator>
                    </DropdownMenu.RadioItem>
                  ))}
                </DropdownMenu.RadioGroup>
                <DropdownMenu.Separator className="menu-separator" />
                <DropdownMenu.Item className="menu-item" onSelect={() => openWorkspaceEditor(null)}><Plus size={15} /> New workspace…</DropdownMenu.Item>
                {activeWorkspace ? <DropdownMenu.Item className="menu-item" onSelect={() => openWorkspaceEditor(activeWorkspace.id)}><Pencil size={15} /> Workspace settings…</DropdownMenu.Item> : null}
                <DropdownMenu.Item className="menu-item" onSelect={openNewFolder}><FolderPlus size={15} /> New folder…</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          <button type="button" className="icon-btn workspace-add-folder" onClick={openNewFolder} aria-label="New folder" title="New folder"><FolderPlus size={16} /></button>
        </div>
        <div className="sidebar-projects">
          <div className="sidebar-section-head"><h2>Projects</h2><button type="button" className="icon-btn" onClick={() => void addProject()} aria-label="New project" title="New project"><Plus size={15} /></button></div>
          {projects.length ? <div className="project-nav-list">{projects.map((project) => {
            const count = threads.filter((thread) => thread.projectId === project.id && !thread.temporary).length;
            return <button key={project.id} type="button" className={'project-nav-row' + (activeProjectId === project.id ? ' is-active' : '')} onClick={() => openProject(project.id)} aria-current={activeProjectId === project.id ? 'page' : undefined}><span className="project-accent-dot" style={project.accent ? { background: project.accent } : undefined} /><span className="project-nav-name">{project.name}</span><span className="project-nav-count">{count}</span></button>;
          })}</div> : <p className="sidebar-projects-empty">No projects yet.</p>}
        </div>
        <div className="new-thread-row">
          <button type="button" className="btn btn-primary new-thread-btn" onClick={newThread}><Plus size={16} /> New thread</button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <button type="button" className="icon-btn new-thread-more" aria-label="New thread options" title="New thread options"><ChevronDown size={15} /></button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content className="menu-content" align="start" sideOffset={4}>
                <DropdownMenu.Item className="menu-item" onSelect={newThread}><Plus size={15} /> New thread</DropdownMenu.Item>
                <DropdownMenu.Item className="menu-item" onSelect={() => void newTemporaryThread()}><X size={15} /> New temporary chat</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
        <div className="sidebar-search">
          <Search size={15} />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search projects, threads…" aria-label="Search projects, threads, and messages" />
          {search ? <button type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={13} /></button> : null}
        </div>
        <div className="thread-list">
          {query && searchProjectMatches.length ? (
            <section className="thread-group project-results">
              <h2>Projects</h2>
              {searchProjectMatches.map((project) => <button key={project.id} type="button" className="project-search-row" onClick={() => openProject(project.id)}><span className="project-accent-dot" style={project.accent ? { background: project.accent } : undefined} /><span className="project-nav-name">{project.name}</span><span className="project-nav-count">{threads.filter((thread) => thread.projectId === project.id && !thread.temporary).length}</span></button>)}
            </section>
          ) : null}
          {visibleGroups.length === 0 && searchProjectMatches.length === 0 ? (
            <div className="sidebar-empty">
              {query ? <p>No threads match that search.</p> : <p>No threads yet. Start one with the button above.</p>}
            </div>
          ) : visibleGroups.map((group) => group.folder ? (
            <section key={group.key} className="thread-group folder-group">
              <div className="folder-head">
                <button type="button" className="folder-toggle" aria-expanded={!collapsedFolders.includes(group.folder!.id)} onClick={() => toggleFolder(group.folder!.id)}>
                  {collapsedFolders.includes(group.folder!.id) ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  <FolderIcon size={13} /><span>{group.folder!.name}</span>
                </button>
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild>
                    <button type="button" className="icon-btn folder-more" aria-label={'Actions for folder ' + group.folder!.name}><MoreHorizontal size={15} /></button>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content className="menu-content" align="end" sideOffset={4}>
                      <DropdownMenu.Item className="menu-item" onSelect={() => openRenameFolder(group.folder as Folder)}><Pencil size={15} /> Rename folder</DropdownMenu.Item>
                      <DropdownMenu.Item className="menu-item menu-danger" onSelect={() => void removeFolder(group.folder as Folder)}><Trash2 size={15} /> Delete folder</DropdownMenu.Item>
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              </div>
              {!collapsedFolders.includes(group.folder!.id) ? (group.items.length ? group.items.map(renderRow) : <p className="folder-empty">No threads</p>) : null}
            </section>
          ) : (
            <section key={group.key} className="thread-group">
              <h2>{group.label}</h2>
              {group.items.map(renderRow)}
            </section>
          ))}
          {archivedCount > 0 && !query ? (
            <button type="button" className="archived-toggle" onClick={() => setShowArchived((value) => !value)}>
              <Archive size={13} /> {showArchived ? 'Hide archived' : 'Show archived (' + archivedCount + ')'}
            </button>
          ) : null}
        </div>
        <div className="sidebar-foot">
          <button type="button" className="connection-summary" onClick={() => openSettings('connections')}>
            <span className={'status-dot' + (connections.length ? ' is-ok' : '')} />
            <span>{connections.length ? connections.length + ' connection' + (connections.length === 1 ? '' : 's') : 'Add a connection'}</span>
          </button>
          <p>Local to this browser. No telemetry.</p>
        </div>
      </motion.aside>
      {sidebarOpen ? <button type="button" className="sidebar-scrim" aria-label="Close threads" onClick={() => setSidebarOpen(false)} /> : null}
      <Modal open={renameTarget !== null} onOpenChange={(open) => { if (!open) setRenameTarget(null); }} title="Rename thread" size="sm" footer={<div className="modal-actions-right"><button type="button" className="btn" onClick={() => setRenameTarget(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={!renameText.trim()} onClick={() => { if (renameTarget) { void renameThread(renameTarget.id, renameText); setRenameTarget(null); } }}>Rename</button></div>}>
        <label className="field"><span>Thread title</span><input autoFocus value={renameText} onChange={(event) => setRenameText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && renameText.trim() && renameTarget) { event.preventDefault(); void renameThread(renameTarget.id, renameText); setRenameTarget(null); } }} /></label>
      </Modal>
      <Modal open={folderDialog !== null} onOpenChange={(open) => { if (!open) setFolderDialog(null); }} title={folderDialog?.mode === 'new' ? 'New folder' : 'Rename folder'} size="sm" footer={<div className="modal-actions-right"><button type="button" className="btn" onClick={() => setFolderDialog(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={!folderName.trim()} onClick={() => void saveFolder()}>{folderDialog?.mode === 'new' ? 'Create folder' : 'Rename folder'}</button></div>}>
        <label className="field"><span>Folder name</span><input autoFocus value={folderName} onChange={(event) => setFolderName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && folderName.trim()) { event.preventDefault(); void saveFolder(); } }} placeholder="e.g. Client drafts" /></label>
      </Modal>
      <Modal open={moveTarget !== null} onOpenChange={(open) => { if (!open) setMoveTarget(null); }} title="Move thread" description={moveTarget ? moveTarget.title : undefined} size="sm" footer={<div className="modal-actions-right"><button type="button" className="btn" onClick={() => setMoveTarget(null)}>Cancel</button><button type="button" className="btn btn-primary" onClick={() => void saveMove()}>Move thread</button></div>}>
        <div className="form-grid">
          <label className="field"><span>Workspace</span><select value={moveWorkspaceId} onChange={(event) => { setMoveWorkspaceId(event.target.value); setMoveFolderId(''); }}>{workspaces.map((workspace) => <option key={workspace.id} value={workspace.id}>{workspace.name}</option>)}</select></label>
          <label className="field"><span>Folder</span><select value={moveFolderId} onChange={(event) => setMoveFolderId(event.target.value)}><option value="">Unfiled</option>{moveFolderOptions.map((folder) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}</select></label>
        </div>
      </Modal>
    </>
  );
}
