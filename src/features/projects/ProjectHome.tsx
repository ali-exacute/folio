import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Check, MessageSquarePlus, Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../store/app';
import { formatRelative } from '../../lib/format';
import { modelProfileKey } from '../../lib/id';
import type { Reference } from '../../types';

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

export function ProjectHome() {
  const projectId = useApp((state) => state.activeProjectId);
  const project = useApp((state) => state.projects.find((item) => item.id === state.activeProjectId) || null);
  const threads = useApp((state) => state.threads);
  const references = useApp((state) => state.references);
  const models = useApp((state) => state.models);
  const modelCache = useApp((state) => state.modelCache);
  const updateProject = useApp((state) => state.updateProject);
  const deleteProject = useApp((state) => state.deleteProject);
  const addProjectReference = useApp((state) => state.addProjectReference);
  const createThread = useApp((state) => state.createThread);
  const openThread = useApp((state) => state.openThread);
  const ensureModelProfile = useApp((state) => state.ensureModelProfile);
  const pushToast = useApp((state) => state.pushToast);

  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [adding, setAdding] = useState(false);
  const [sourceTitle, setSourceTitle] = useState('');
  const [sourceText, setSourceText] = useState('');

  useEffect(() => {
    setName(project?.name || '');
    setInstructions(project?.instructions || '');
    setAdding(false);
    setSourceTitle('');
    setSourceText('');
  }, [project?.id]);

  const projectThreads = useMemo(() => threads.filter((thread) => thread.projectId === projectId && !thread.temporary).sort((a, b) => b.updatedAt - a.updatedAt), [threads, projectId]);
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

  const saveName = () => { if (name.trim() && name !== project.name) void updateProject(project.id, { name }); else setName(project.name); };
  const saveInstructions = () => { if (instructions !== project.instructions) void updateProject(project.id, { instructions }); };
  const chooseModel = async (key: string) => {
    const chosen = modelOptions.find((option) => option.key === key);
    if (chosen && !models[chosen.key]) await ensureModelProfile(chosen.connectionId, chosen.modelId);
    await updateProject(project.id, { defaultModelKey: chosen ? chosen.key : null });
  };
  const addSource = async () => {
    if (!sourceText.trim()) { pushToast('Paste some text for the project source first.', 'error'); return; }
    await addProjectReference(project.id, sourceTitle.trim() || 'Project source', sourceText);
    setSourceTitle(''); setSourceText(''); setAdding(false);
    pushToast('Project source added.', 'success');
  };
  const removeProject = async () => {
    if (!window.confirm('Delete project "' + project.name + '"? Its threads will be kept and unfiled. Its project sources will be deleted.')) return;
    await deleteProject(project.id);
    pushToast('Project deleted. Its threads were kept.', 'info');
  };

  return (
    <div className="project-home" style={project.accent ? { '--project-accent': project.accent } as React.CSSProperties : undefined}>
      <div className="project-home-inner">
        <header className="project-home-head">
          <div className="project-heading">
            <span className="project-kicker">Project</span>
            <input className="project-name-input" value={name} onChange={(event) => setName(event.target.value)} onBlur={saveName} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }} aria-label="Project name" maxLength={120} />
          </div>
          <button type="button" className="btn btn-primary" onClick={() => void createThread({ projectId: project.id })}><MessageSquarePlus size={16} /> New thread</button>
        </header>

        <div className="project-grid">
          <section className="project-panel">
            <div className="project-panel-head"><div><h2>Instructions</h2><p>Included before each thread's own instructions. Thread instructions can override them.</p></div></div>
            <textarea className="project-instructions" rows={5} value={instructions} onChange={(event) => setInstructions(event.target.value)} onBlur={saveInstructions} placeholder="e.g. Keep answers concise. Use British spelling. Cite the supplied brief." aria-label="Project instructions" />
            <div className="project-setting-row">
              <label className="field field-compact"><span>Default model for new threads</span><select value={modelOptions.some((model) => model.key === project.defaultModelKey) ? project.defaultModelKey || '' : ''} onChange={(event) => void chooseModel(event.target.value)}><option value="">Use the last selected model</option>{modelOptions.map((model) => <option key={model.key} value={model.key}>{model.modelId}</option>)}</select></label>
              <div className="field"><span>Accent colour</span><div className="accent-swatches" role="group" aria-label="Project accent colour">{ACCENTS.map((accent) => <button key={accent.label} type="button" className={'accent-swatch' + (project.accent === accent.value || (!project.accent && !accent.value) ? ' is-active' : '')} style={accent.value ? { background: accent.value } : undefined} aria-label={accent.label} aria-pressed={project.accent === accent.value || (!project.accent && !accent.value)} onClick={() => void updateProject(project.id, { accent: accent.value })}>{project.accent === accent.value || (!project.accent && !accent.value) ? <Check size={13} /> : null}</button>)}</div></div>
            </div>
          </section>

          <section className="project-panel">
            <div className="project-panel-head">
              <div><h2>Sources</h2><p>Reusable project references are appended after instructions when enabled. Thread references are appended after them.</p></div>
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
            <div className="project-panel-head"><div><h2>Threads</h2><p>{projectThreads.length} conversation{projectThreads.length === 1 ? '' : 's'} in this project.</p></div></div>
            {projectThreads.length ? (
              <div className="project-thread-list">
                {projectThreads.map((thread) => <button key={thread.id} type="button" className="project-thread-row" onClick={() => openThread(thread.id)}><span className="project-thread-title">{thread.title}</span><span className="project-thread-meta">{thread.currentModelKey ? models[thread.currentModelKey]?.modelId || 'Model' : 'No model'} · {formatRelative(thread.updatedAt)}</span></button>)}
              </div>
            ) : <div className="project-empty"><MessageSquarePlus size={18} /><p>No threads yet. Start one inside this project to inherit its instructions, sources, and default model.</p></div>}
          </section>

          <section className="project-panel project-danger">
            <div><h2>Delete project</h2><p>Threads stay in your workspace and are unfiled. Project sources are deleted. No chats are removed.</p></div>
            <button type="button" className="btn btn-danger-ghost" onClick={() => void removeProject()}><Trash2 size={15} /> Delete project</button>
          </section>
        </div>
      </div>
    </div>
  );
}
