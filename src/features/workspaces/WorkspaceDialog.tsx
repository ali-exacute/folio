import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../store/app';
import { Modal } from '../../components/Modal';
import { modelProfileKey } from '../../lib/id';

export function WorkspaceDialog() {
  const workspaceEditor = useApp((state) => state.workspaceEditor);
  const workspaces = useApp((state) => state.workspaces);
  const models = useApp((state) => state.models);
  const modelCache = useApp((state) => state.modelCache);
  const skills = useApp((state) => state.skills);
  const skillsLoaded = useApp((state) => state.skillsLoaded);
  const skillsLoading = useApp((state) => state.skillsLoading);
  const skillsError = useApp((state) => state.skillsError);
  const githubConfig = useApp((state) => state.githubConfig);
  const loadSkills = useApp((state) => state.loadSkills);
  const closeWorkspaceEditor = useApp((state) => state.closeWorkspaceEditor);
  const createWorkspace = useApp((state) => state.createWorkspace);
  const updateWorkspace = useApp((state) => state.updateWorkspace);
  const deleteWorkspace = useApp((state) => state.deleteWorkspace);
  const ensureModelProfile = useApp((state) => state.ensureModelProfile);
  const pushToast = useApp((state) => state.pushToast);

  const editing = workspaceEditor.workspaceId ? workspaces.find((workspace) => workspace.id === workspaceEditor.workspaceId) || null : null;
  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [defaultModelKey, setDefaultModelKey] = useState('');
  const [skillSlugs, setSkillSlugs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!workspaceEditor.open) return;
    setName(editing?.name || '');
    setInstructions(editing?.instructions || '');
    setDefaultModelKey(editing?.defaultModelKey || '');
    setSkillSlugs(editing?.skillSlugs || []);
  }, [workspaceEditor.open, workspaceEditor.workspaceId]);

  useEffect(() => {
    if (workspaceEditor.open && githubConfig.repo && !skillsLoaded && !skillsLoading) void loadSkills();
  }, [workspaceEditor.open, githubConfig.repo, skillsLoaded, skillsLoading, loadSkills]);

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
  const otherWorkspace = workspaces.find((workspace) => workspace.id !== editing?.id);

  const save = async () => {
    setBusy(true);
    try {
      const chosen = modelOptions.find((option) => option.key === defaultModelKey);
      const patch = { name: name.trim() || 'Workspace', instructions, defaultModelKey: chosen ? chosen.key : null, skillSlugs };
      if (chosen && !models[chosen.key]) await ensureModelProfile(chosen.connectionId, chosen.modelId);
      if (editing) await updateWorkspace(editing.id, patch);
      else await createWorkspace(patch);
      closeWorkspaceEditor();
      pushToast(editing ? 'Workspace updated.' : 'Workspace created.', 'success');
    } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!editing || !otherWorkspace) return;
    if (!window.confirm('Delete workspace "' + editing.name + '"? Its threads will move to "' + otherWorkspace.name + '" and its folders will be removed.')) return;
    setBusy(true);
    try {
      await deleteWorkspace(editing.id);
      closeWorkspaceEditor();
      pushToast('Workspace deleted. Its threads were moved.', 'info');
    } finally { setBusy(false); }
  };

  return (
    <Modal open={workspaceEditor.open} onOpenChange={(open) => { if (!open && !busy) closeWorkspaceEditor(); }} title={editing ? 'Workspace settings' : 'New workspace'} description={editing ? 'Instructions and defaults apply to every thread in this workspace.' : 'A workspace keeps related threads, instructions, and default skills together.'} size="lg" className="workspace-modal"
      footer={<div className="workspace-dialog-footer">
        {editing && otherWorkspace ? <button type="button" className="btn btn-danger-ghost" onClick={() => void remove()} disabled={busy}>Delete workspace</button> : <span />}
        <div className="modal-actions-right"><button type="button" className="btn" onClick={closeWorkspaceEditor} disabled={busy}>Cancel</button><button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : editing ? 'Save workspace' : 'Create workspace'}</button></div>
      </div>}
    >
      <div className="form-grid">
        <label className="field field-wide"><span>Name</span><input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Client work" /></label>
        <label className="field field-wide"><span>Workspace instructions</span><textarea rows={5} value={instructions} onChange={(event) => setInstructions(event.target.value)} placeholder="Included before each thread's own instructions in this workspace." /></label>
        <label className="field field-wide"><span>Default model for new threads</span><select value={modelOptions.some((model) => model.key === defaultModelKey) ? defaultModelKey : ''} onChange={(event) => setDefaultModelKey(event.target.value)}><option value="">Use the last selected model</option>{modelOptions.map((model) => <option key={model.key} value={model.key}>{model.modelId}</option>)}</select></label>
        <div className="field field-wide"><span>Default skills</span>
          {skillsLoading && skills.length === 0 ? <p className="muted-line">Loading skills…</p> : null}
          {!githubConfig.repo ? <p className="muted-line">Set a GitHub repository in Settings, Skills to choose default skills.</p> : null}
          {skillsError ? <p className="field-hint">{skillsError}</p> : null}
          {skills.length ? <div className="workspace-skill-list">{skills.map((skill) => (
            <label key={skill.slug} className="checkbox-row"><input type="checkbox" checked={skillSlugs.includes(skill.slug)} disabled={Boolean(skill.error) && !skillSlugs.includes(skill.slug)} onChange={(event) => setSkillSlugs((current) => event.target.checked ? Array.from(new Set([...current, skill.slug])) : current.filter((slug) => slug !== skill.slug))} /><span><strong>{skill.slug}</strong><small>{skill.error || skill.description}</small></span></label>
          ))}</div> : null}
          {skillsLoaded && githubConfig.repo && skills.length === 0 ? <p className="muted-line">No skills in the repository yet.</p> : null}
        </div>
      </div>
    </Modal>
  );
}
