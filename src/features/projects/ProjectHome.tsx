import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Check, Folder as FolderIcon, FolderOpen, FolderPlus, MessageSquarePlus, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useApp } from '../../store/app';
import { Modal } from '../../components/Modal';
import { formatRelative } from '../../lib/format';
import { modelProfileKey } from '../../lib/id';
import { DEFAULT_PROJECT_ID } from '../../lib/constants';
import type { Folder, Reference, Thread } from '../../types';

const ACCENTS: Array<{ value: string; label: string }> = [
  { value: '', label: 'No accent' },
  { value: '#0071E3', label: 'Blue accent' },
  { value: '#5856D6', label: 'Indigo accent' },
  { value: '#30B0C7', label: 'Teal accent' },
  { value: '#FF9F0A', label: 'Amber accent' },
  { value: '#FF375F', label: 'Rose accent' },
];

function ProjectSourceRow({ reference }: { reference: Reference }) {
  const updateReference = useApp((state) => state.updateReference);
  const deleteReference = useApp((state) => state.deleteReference);
  const [title, setTitle] = useState(reference.title);
  const [text, setText] = useState(reference.text);
  useEffect(() => { setTitle(reference.title); setText(reference.text); }, [reference.id]);
  return (
    <div className={'project-source' + (reference.enabled ? '' : ' is-off')}>
      <div className="project-source-head">
        <label className="ref-check"><input type="checkbox" checked={reference.enabled} onChange={(event) => void updateReference(reference.id, { enabled: event.target.checked })} aria-label={'Include ' + reference.title} /></label>
        <span className="scope-label">Project source</span>
        <button type="button" className="icon-btn danger-icon" onClick={() => { if (window.confirm('Delete this project source?')) void deleteReference(reference.id); }} aria-label={'Delete ' + reference.title}><Trash2 size={14} /></button>
      </div>
      <input className="project-source-title" value={title} onChange={(event) => setTitle(event.target.value)} onBlur={() => { if (title.trim() && title !== reference.title) void updateReference(reference.id, { title: title.trim() }); else setTitle(reference.title); }} aria-label="Project source title" />
      <textarea className="project-source-text" rows={3} value={text} onChange={(event) => setText(event.target.value)} onBlur={() => { if (text !== reference.text) void updateReference(reference.id, { text }); }} aria-label={'Project source text for ' + reference.title} />
    </div>
  );
}

function ProjectThreadRow({ thread, modelId }: { thread: Thread; modelId: string }) {
  const openThread = useApp((state) => state.openThread);
  return (
    <button type="button" className="project-thread-row" onClick={() => openThread(thread.id)}>
      <span className="project-thread-title">{thread.title}</span>
      <span className="project-thread-meta">{modelId} · {formatRelative(thread.updatedAt)}</span>
    </button>
  );
}

export function ProjectHome() {
  const projectId = useApp((state) => state.activeProjectId);
  const project = useApp((state) => state.projects.find((item) => item.id === state.activeProjectId) || null);
  const threads = useApp((state) => state.threads);
  const folders = useApp((state) => state.folders);
  const references = useApp((state) => state.references);
  const models = useApp((state) => state.models);
  const modelCache = useApp((state) => state.modelCache);
  const skills = useApp((state) => state.skills);
  const skillsLoaded = useApp((state) => state.skillsLoaded);
  const skillsLoading = useApp((state) => state.skillsLoading);
  const githubConfig = useApp((state) => state.githubConfig);
  const loadSkills = useApp((state) => state.loadSkills);
  const updateProject = useApp((state) => state.updateProject);
  const deleteProject = useApp((state) => state.deleteProject);
  const addProjectReference = useApp((state) => state.addProjectReference);
  const createThread = useApp((state) => state.createThread);
  const createFolder = useApp((state) => state.createFolder);
  const updateFolder = useApp((state) => state.updateFolder);
  const deleteFolder = useApp((state) => state.deleteFolder);
  const ensureModelProfile = useApp((state) => state.ensureModelProfile);
  const pushToast = useApp((state) => state.pushToast);

  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [adding, setAdding] = useState(false);
  const [sourceTitle, setSourceTitle] = useState('');
  const [sourceText, setSourceText] = useState('');
  const [folderDialog, setFolderDialog] = useState<{ mode: 'new' } | { mode: 'rename'; folder: Folder } | null>(null);
  const [folderName, setFolderName] = useState('');

  useEffect(() => {
    setName(project?.name || '');
    setInstructions(project?.instructions || '');
    setAdding(false);
    setSourceTitle('');
    setSourceText('');
  }, [project?.id]);

  useEffect(() => {
    if (project?.id && githubConfig.repo && !skillsLoaded && !skillsLoading) void loadSkills();
  }, [project?.id, githubConfig.repo, skillsLoaded, skillsLoading, loadSkills]);

  const projectThreads = useMemo(() => threads.filter((thread) => thread.projectId === projectId && !thread.temporary).sort((a, b) => b.updatedAt - a.updatedAt), [threads, projectId]);
  const projectFolders = useMemo(() => folders.filter((folder) => folder.projectId === projectId).sort((a, b) => a.createdAt - b.createdAt), [folders, projectId]);
  const projectSources = useMemo(() => references.filter((reference) => reference.projectId === projectId), [references, projectId]);
  const modelOptions = useMemo(() => {
    const options = Object.values(models).map((model) => ({ key: model.key, modelId: model.modelId, connectionId: model.connectionId }));
    for (const [connectionId, cached] of Object.entries(modelCache)) {
      for (const model of cached) {
        const key = modelProfileKey(connectionId, model.id);
        if (!options.some((option) => option.key === key)) options.push({ key, modelId: model.id, connectionId });
      }
    }
    return options.sort((a, b) => a.modelId.localeCompare(b.modelId));
  }, [models, modelCache]);

  if (!project) return null;
  const isDefault = project.id === DEFAULT_PROJECT_ID;
  const modelName = (thread: Thread): string => thread.currentModelKey ? models[thread.currentModelKey]?.modelId || 'Model' : 'No model';
  const inFolder = (folderId: string): Thread[] => projectThreads.filter((thread) => thread.folderId === folderId);
  const looseThreads = projectThreads.filter((thread) => !thread.folderId || !projectFolders.some((folder) => folder.id === thread.folderId));

  const saveName = () => { if (name.trim() && name !== project.name) void updateProject(project.id, { name }); else setName(project.name); };
  const saveInstructions = () => { if (instructions !== project.instructions) void updateProject(project.id, { instructions }); };
  const chooseModel = async (key: string) => {
    const chosen = modelOptions.find((option) => option.key === key);
    if (chosen && !models[chosen.key]) await ensureModelProfile(chosen.connectionId, chosen.modelId);
    await updateProject(project.id, { defaultModelKey: chosen ? chosen.key : null });
  };
  const toggleSkill = (slug: string) => {
    const current = project.skillSlugs || [];
    void updateProject(project.id, { skillSlugs: current.includes(slug) ? current.filter((item) => item !== slug) : [...current, slug] });
  };
  const addSource = async () => {
    if (!sourceText.trim()) { pushToast('Paste some text for the project source first.', 'error'); return; }
    await addProjectReference(project.id, sourceTitle.trim() || 'Project source', sourceText);
    setSourceTitle(''); setSourceText(''); setAdding(false);
    pushToast('Project source added.', 'success');
  };
  const removeProject = async () => {
    if (isDefault) return;
    if (!window.confirm('Delete project "' + project.name + '"? Its threads will move to General and its folders and project sources will be deleted.')) return;
    await deleteProject(project.id);
    pushToast('Project deleted. Its threads moved to General.', 'info');
  };
  const openNewFolder = () => { setFolderDialog({ mode: 'new' }); setFolderName(''); };
  const openRenameFolder = (folder: Folder) => { setFolderDialog({ mode: 'rename', folder }); setFolderName(folder.name); };
  const saveFolder = async () => {
    const clean = folderName.trim();
    if (!clean || !folderDialog) return;
    if (folderDialog.mode === 'new') await createFolder(project.id, clean);
    else await updateFolder(folderDialog.folder.id, { name: clean });
    setFolderDialog(null);
  };
  const removeFolder = async (folder: Folder) => {
    if (!window.confirm('Delete folder "' + folder.name + '"? Its threads stay in ' + project.name + '.')) return;
    await deleteFolder(folder.id);
    pushToast('Folder deleted. Its threads stayed in the project.', 'info');
  };

  return (
    <div className="project-home" style={project.accent ? { '--project-accent': project.accent } as React.CSSProperties : undefined}>
      <div className="project-home-inner">
        <header className="project-home-head">
          <div className="project-heading">
            <span className="project-kicker">{isDefault ? 'Default project' : 'Project'}</span>
            <input className="project-name-input" value={name} onChange={(event) => setName(event.target.value)} onBlur={saveName} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} aria-label="Project name" maxLength={120} />
          </div>
          <div className="project-head-actions">
            <button type="button" className="btn" onClick={openNewFolder}><FolderPlus size={15} /> New folder</button>
            <button type="button" className="btn btn-primary" onClick={() => void createThread({ projectId: project.id })}><MessageSquarePlus size={16} /> New thread</button>
          </div>
        </header>

        <div className="project-grid">
          <section className="project-panel">
            <div className="project-panel-head"><div><h2>Instructions & defaults</h2><p>These apply to every thread in this project unless the thread overrides them.</p></div></div>
            <textarea className="project-instructions" rows={5} value={instructions} onChange={(event) => setInstructions(event.target.value)} onBlur={saveInstructions} placeholder="e.g. Keep answers concise. Use British spelling. Cite the supplied brief." aria-label="Project instructions" />
            <div className="project-setting-row">
              <label className="field field-compact"><span>Default model for new threads</span><select value={modelOptions.some((model) => model.key === project.defaultModelKey) ? project.defaultModelKey || '' : ''} onChange={(event) => void chooseModel(event.target.value)}><option value="">Use the last selected model</option>{modelOptions.map((model) => <option key={model.key} value={model.key}>{model.modelId}</option>)}</select></label>
              <div className="field"><span>Accent colour</span><div className="accent-swatches" role="group" aria-label="Project accent colour">{ACCENTS.map((accent) => <button key={accent.label} type="button" className={'accent-swatch' + (project.accent === accent.value || (!project.accent && !accent.value) ? ' is-active' : '')} style={accent.value ? { background: accent.value } : undefined} aria-label={accent.label} aria-pressed={project.accent === accent.value || (!project.accent && !accent.value)} onClick={() => void updateProject(project.id, { accent: accent.value })}>{project.accent === accent.value || (!project.accent && !accent.value) ? <Check size={13} /> : null}</button>)}</div></div>
            </div>
            <div className="project-skill-defaults">
              <div className="project-subhead"><Sparkles size={14} /><h3>Default skills</h3><span>Active in every thread in this project.</span></div>
              {skillsLoading && skills.length === 0 ? <p className="muted-line">Loading skills…</p> : null}
              {!githubConfig.repo ? <p className="field-hint">Set a GitHub repository in Settings, Skills to choose project defaults.</p> : null}
              {skills.length ? <div className="project-skill-list">{skills.map((skill) => <label key={skill.slug} className="checkbox-row"><input type="checkbox" checked={(project.skillSlugs || []).includes(skill.slug)} disabled={Boolean(skill.error) && !(project.skillSlugs || []).includes(skill.slug)} onChange={() => toggleSkill(skill.slug)} /><span><strong>{skill.slug}</strong><small>{skill.error || skill.description}</small></span></label>)}</div> : null}
            </div>
          </section>

          <section className="project-panel">
            <div className="project-panel-head">
              <div><h2>Sources</h2><p>Reusable project references are included after instructions when enabled.</p></div>
              <button type="button" className="btn btn-small" onClick={() => setAdding((value) => !value)}><Plus size={14} /> Add source</button>
            </div>
            {adding ? (
              <div className="project-source project-source-new">
                <label className="field field-compact"><span>Source title</span><input autoFocus value={sourceTitle} onChange={(event) => setSourceTitle(event.target.value)} placeholder="e.g. Product brief" /></label>
                <label className="field field-compact"><span>Source text</span><textarea rows={4} value={sourceText} onChange={(event) => setSourceText(event.target.value)} placeholder="Paste the reference text here." /></label>
                <div className="button-row"><button type="button" className="btn btn-small btn-primary" onClick={() => void addSource()} disabled={!sourceText.trim()}>Add source</button><button type="button" className="btn btn-small btn-quiet" onClick={() => setAdding(false)}>Cancel</button></div>
              </div>
            ) : null}
            {projectSources.length ? <div className="project-source-list">{projectSources.map((reference) => <ProjectSourceRow key={reference.id} reference={reference} />)}</div> : !adding ? <div className="project-empty"><BookOpen size={18} /><p>No project sources yet. Add a brief, style guide, or notes to reuse across every thread in this project.</p></div> : null}
          </section>

          <section className="project-panel project-thread-panel">
            <div className="project-panel-head"><div><h2>Threads & folders</h2><p>{projectThreads.length} conversation{projectThreads.length === 1 ? '' : 's'} · {projectFolders.length} folder{projectFolders.length === 1 ? '' : 's'}.</p></div></div>
            {projectFolders.map((folder) => {
              const items = inFolder(folder.id);
              return (
                <section key={folder.id} className="project-folder-section">
                  <div className="project-folder-head">
                    <div className="project-folder-title"><FolderOpen size={15} /><strong>{folder.name}</strong><span>{items.length}</span></div>
                    <div className="project-folder-actions">
                      <button type="button" className="icon-btn" onClick={() => void createThread({ projectId: project.id, folderId: folder.id })} aria-label={'New thread in ' + folder.name} title="New thread in this folder"><Plus size={15} /></button>
                      <button type="button" className="icon-btn" onClick={() => openRenameFolder(folder)} aria-label={'Rename ' + folder.name} title="Rename folder"><Pencil size={14} /></button>
                      <button type="button" className="icon-btn danger-icon" onClick={() => void removeFolder(folder)} aria-label={'Delete ' + folder.name} title="Delete folder"><Trash2 size={14} /></button>
                    </div>
                  </div>
                  {items.length ? <div className="project-thread-list">{items.map((thread) => <ProjectThreadRow key={thread.id} thread={thread} modelId={modelName(thread)} />)}</div> : <p className="project-folder-empty">No threads in this folder yet.</p>}
                </section>
              );
            })}
            {looseThreads.length ? (
              <section className="project-folder-section is-loose">
                <div className="project-folder-head"><div className="project-folder-title"><FolderIcon size={15} /><strong>No folder</strong><span>{looseThreads.length}</span></div></div>
                <div className="project-thread-list">{looseThreads.map((thread) => <ProjectThreadRow key={thread.id} thread={thread} modelId={modelName(thread)} />)}</div>
              </section>
            ) : null}
            {projectThreads.length === 0 ? <div className="project-empty"><MessageSquarePlus size={18} /><p>No threads yet. Start one in this project, or create a folder first to keep related chats together.</p></div> : null}
          </section>

          {isDefault ? (
            <section className="project-panel project-default-note"><FolderIcon size={17} /><div><h2>General is your default project</h2><p>It always stays available and can’t be deleted. Threads from deleted projects move here, and you can rename it or add folders at any time.</p></div></section>
          ) : (
            <section className="project-panel project-danger">
              <div><h2>Delete project</h2><p>Its threads move to General. Folders and project sources in this project are deleted; no chats are removed.</p></div>
              <button type="button" className="btn btn-danger-ghost" onClick={() => void removeProject()}><Trash2 size={15} /> Delete project</button>
            </section>
          )}
        </div>
      </div>
      <Modal open={folderDialog !== null} onOpenChange={(open) => { if (!open) setFolderDialog(null); }} title={folderDialog?.mode === 'new' ? 'New folder' : 'Rename folder'} description={folderDialog?.mode === 'new' ? 'Folders live inside ' + project.name + '.' : undefined} size="sm" footer={<div className="modal-actions-right"><button type="button" className="btn" onClick={() => setFolderDialog(null)}>Cancel</button><button type="button" className="btn btn-primary" disabled={!folderName.trim()} onClick={() => void saveFolder()}>{folderDialog?.mode === 'new' ? 'Create folder' : 'Rename folder'}</button></div>}>
        <label className="field"><span>Folder name</span><input autoFocus value={folderName} onChange={(event) => setFolderName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && folderName.trim()) { event.preventDefault(); void saveFolder(); } }} placeholder="e.g. Client drafts" /></label>
      </Modal>
    </div>
  );
}
