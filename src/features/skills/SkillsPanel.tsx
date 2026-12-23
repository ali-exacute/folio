import { useEffect, useState } from 'react';
import { ExternalLink, Pencil, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { useApp } from '../../store/app';
import { Modal } from '../../components/Modal';
import type { LoadedSkill, SkillDraft } from '../../types';
import { githubErrorMessage, getRepoInfo, normalizeSkillsPath, parseRepoSlug } from '../../lib/skills/github';
import { slugFromSkillName, validateSkillDescription, validateSkillSlug } from '../../lib/skills/markdown';

type ConnectionMessage = { tone: 'error' | 'success'; text: string } | null;

export function SkillsPanel() {
  const githubConfig = useApp((state) => state.githubConfig);
  const githubToken = useApp((state) => state.githubToken);
  const skills = useApp((state) => state.skills);
  const skillsLoaded = useApp((state) => state.skillsLoaded);
  const skillsLoading = useApp((state) => state.skillsLoading);
  const skillsError = useApp((state) => state.skillsError);
  const updateGitHubConfig = useApp((state) => state.updateGitHubConfig);
  const setGitHubToken = useApp((state) => state.setGitHubToken);
  const clearGitHubToken = useApp((state) => state.clearGitHubToken);
  const loadSkills = useApp((state) => state.loadSkills);
  const saveSkillToGitHub = useApp((state) => state.saveSkillToGitHub);
  const deleteSkillFromGitHub = useApp((state) => state.deleteSkillFromGitHub);
  const pushToast = useApp((state) => state.pushToast);

  const [repo, setRepo] = useState(githubConfig.repo);
  const [branch, setBranch] = useState(githubConfig.branch);
  const [skillsPath, setSkillsPath] = useState(githubConfig.skillsPath);
  const [rememberToken, setRememberToken] = useState(githubConfig.rememberToken);
  const [tokenDraft, setTokenDraft] = useState('');
  const [connectionMessage, setConnectionMessage] = useState<ConnectionMessage>(null);
  const [connectionBusy, setConnectionBusy] = useState(false);
  const [editing, setEditing] = useState<LoadedSkill | 'new' | null>(null);
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState('');
  const [frontmatter, setFrontmatter] = useState<Record<string, unknown>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setRepo(githubConfig.repo);
    setBranch(githubConfig.branch);
    setSkillsPath(githubConfig.skillsPath);
    setRememberToken(githubConfig.rememberToken);
  }, [githubConfig.repo, githubConfig.branch, githubConfig.skillsPath, githubConfig.rememberToken]);

  useEffect(() => {
    if (githubConfig.repo && !skillsLoaded && !skillsLoading) void loadSkills();
  }, [githubConfig.repo, skillsLoaded, skillsLoading, loadSkills]);

  const canWrite = Boolean(githubToken && githubConfig.repo.trim());

  const saveConnection = async () => {
    setConnectionMessage(null);
    const cleanRepo = repo.trim();
    const cleanBranch = branch.trim() || 'main';
    const cleanPath = normalizeSkillsPath(skillsPath);
    let repoSlug = cleanRepo;
    try { const parsed = parseRepoSlug(cleanRepo); repoSlug = parsed.owner + '/' + parsed.name; } catch (error) { setConnectionMessage({ tone: 'error', text: githubErrorMessage(error) }); return; }
    setConnectionBusy(true);
    try {
      const nextToken = tokenDraft.trim() || githubToken;
      const info = await getRepoInfo({ repo: repoSlug, branch: cleanBranch, skillsPath: cleanPath, rememberToken }, nextToken || undefined);
      const resolvedBranch = branch.trim() ? cleanBranch : (info.default_branch || 'main');
      await updateGitHubConfig({ repo: repoSlug, branch: resolvedBranch, skillsPath: cleanPath, rememberToken });
      if (tokenDraft.trim()) await setGitHubToken(tokenDraft);
      setTokenDraft('');
      setRepo(repoSlug);
      setBranch(resolvedBranch);
      const loaded = await loadSkills(true);
      if (loaded) {
        const access = nextToken ? (info.permissions?.push ? 'Write access is available.' : 'This token may not have write access.') : 'Read-only: add a token to edit.';
        setConnectionMessage({ tone: 'success', text: 'Connected to ' + (info.full_name || repoSlug) + '. ' + access });
      } else {
        setConnectionMessage({ tone: 'error', text: useApp.getState().skillsError || 'Could not load skills.' });
      }
    } catch (error) {
      setConnectionMessage({ tone: 'error', text: githubErrorMessage(error) });
    } finally { setConnectionBusy(false); }
  };

  const forgetToken = async () => {
    await clearGitHubToken();
    setTokenDraft('');
    setConnectionMessage({ tone: 'success', text: 'Token removed from this browser.' });
  };

  const refresh = async () => {
    setConnectionMessage(null);
    const ok = await loadSkills(true);
    const error = useApp.getState().skillsError;
    if (!ok && error) setConnectionMessage({ tone: 'error', text: error });
  };

  const openNew = () => {
    setEditing('new'); setSlug(''); setDescription(''); setBody(''); setFrontmatter({}); setSaveError(null);
  };

  const openEdit = (skill: LoadedSkill) => {
    setEditing(skill); setSlug(skill.slug); setDescription(skill.description); setBody(skill.body); setFrontmatter(skill.frontmatter || {}); setSaveError(null);
  };

  const saveSkill = async () => {
    const slugError = validateSkillSlug(slug);
    if (slugError) { setSaveError(slugError); return; }
    const descriptionError = validateSkillDescription(description);
    if (descriptionError) { setSaveError(descriptionError); return; }
    if (!body.trim()) { setSaveError('Add some instructions to the skill.'); return; }
    setSaving(true); setSaveError(null);
    try {
      const draft: SkillDraft = {
        slug, description, body, frontmatter,
        sha: editing && editing !== 'new' && editing.sha ? editing.sha : undefined,
      };
      await saveSkillToGitHub(draft);
      setEditing(null);
      pushToast('Skill committed to ' + githubConfig.repo + '.', 'success');
    } catch (error) {
      setSaveError(githubErrorMessage(error));
    } finally { setSaving(false); }
  };

  const removeSkill = async (skill: LoadedSkill) => {
    if (!window.confirm('Delete skill "' + skill.slug + '" from ' + githubConfig.repo + '? This commits the removal to GitHub.')) return;
    try {
      await deleteSkillFromGitHub(skill);
      pushToast('Skill removed from GitHub.', 'info');
    } catch (error) {
      pushToast(githubErrorMessage(error), 'error');
    }
  };

  return (
    <>
      <section className="settings-section">
        <div className="settings-section-head">
          <div><h2>Skills</h2><p className="settings-lead">Agent Skills live in your GitHub repository. Read public skills without a token; add a fine-grained token to create, edit, or delete them. No clone is needed.</p></div>
          <div className="skill-head-actions">
            <button type="button" className="btn btn-small" onClick={() => void refresh()} disabled={!githubConfig.repo || skillsLoading}><RefreshCw size={13} className={skillsLoading ? 'spin' : ''} /> Refresh</button>
            <button type="button" className="btn btn-primary btn-small" onClick={openNew} disabled={!canWrite} title={canWrite ? 'Create a SKILL.md in GitHub' : 'Add a GitHub token to create skills'}><Plus size={14} /> New skill</button>
          </div>
        </div>
        <p className="field-hint">Skills are instructions, not executable tools. Folio injects an active skill's text into the prompt; it does not run scripts.</p>
      </section>

      <section className="settings-section">
        <div className="settings-section-head"><div><h3>GitHub source</h3><p className="settings-lead">Use a repository you can write to. A fine-grained token needs Contents read/write access for that repository.</p></div></div>
        <div className="form-grid">
          <label className="field field-wide"><span>Repository</span><input value={repo} onChange={(event) => setRepo(event.target.value)} placeholder="owner/repo" spellCheck={false} /></label>
          <label className="field"><span>Branch</span><input value={branch} onChange={(event) => setBranch(event.target.value)} placeholder="main" spellCheck={false} /></label>
          <label className="field"><span>Skills folder</span><input value={skillsPath} onChange={(event) => setSkillsPath(event.target.value)} placeholder="skills" spellCheck={false} /></label>
          <label className="field field-wide"><span>GitHub token (optional for public reading)</span><input type="password" value={tokenDraft} onChange={(event) => setTokenDraft(event.target.value)} placeholder={githubToken ? 'Token saved. Paste a new one to replace it.' : 'github_pat_…'} autoComplete="off" spellCheck={false} /></label>
          <label className="checkbox-row field-wide"><input type="checkbox" checked={rememberToken} onChange={(event) => setRememberToken(event.target.checked)} /><span><strong>Remember this token on this device</strong><small>Otherwise it stays in this tab only. The token is never included in backups or request previews.</small></span></label>
        </div>
        <div className="skill-source-actions">
          <button type="button" className="btn btn-primary" onClick={() => void saveConnection()} disabled={connectionBusy || !repo.trim()}>{connectionBusy ? 'Connecting…' : 'Save and load'}</button>
          {githubToken ? <button type="button" className="btn btn-quiet" onClick={() => void forgetToken()}>Forget token</button> : null}
          <span className="field-hint">{githubToken ? (rememberToken ? 'Token remembered on this device.' : 'Token saved for this tab.') : 'No token: public skills are read-only.'}</span>
        </div>
        {connectionMessage ? <div className={connectionMessage.tone === 'error' ? 'inline-error' : 'skill-success'} role="status">{connectionMessage.text}</div> : null}
        {skillsError ? <div className="inline-error" role="alert">{skillsError}</div> : null}
        <p className="field-hint">Create the token in GitHub: Fine-grained token → select this repository → Contents: Read and write → Metadata: Read. Token page: <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">github.com/settings/personal-access-tokens/new</a>.</p>
      </section>

      <section className="settings-section">
        <div className="settings-section-head"><div><h3>Repository skills</h3><p className="settings-lead">One folder per skill, with a SKILL.md file. The folder name is the skill name.</p></div></div>
        {skillsLoading && skills.length === 0 ? <p className="muted-line">Loading skills from GitHub…</p> : null}
        {skillsLoaded && skills.length === 0 && !skillsError ? <div className="empty-panel"><h3>No skills yet</h3><p>{githubConfig.repo ? 'Create one here, or add skills/<name>/SKILL.md in the repository.' : 'Set a repository above to load or create skills.'}</p></div> : null}
        {skills.length ? (
          <div className="skill-list">
            {skills.map((skill) => (
              <div key={skill.slug} className="skill-row">
                <div className="skill-main">
                  <div className="skill-title-line"><Sparkles size={14} /><h3>{skill.slug}</h3><span className={'skill-badge' + (skill.error ? ' is-error' : '')}>{skill.error ? 'Needs attention' : 'SKILL.md'}</span></div>
                  <p>{skill.error || skill.description}</p>
                  <span className="skill-meta">{skill.path}{skill.sha ? ' · ' + skill.sha.slice(0, 7) : ''}</span>
                </div>
                <div className="skill-actions">
                  {skill.htmlUrl ? <a className="icon-btn" href={skill.htmlUrl} target="_blank" rel="noreferrer" aria-label={'Open ' + skill.slug + ' on GitHub'} title="Open on GitHub"><ExternalLink size={15} /></a> : null}
                  <button type="button" className="icon-btn" onClick={() => openEdit(skill)} disabled={!canWrite} aria-label={'Edit ' + skill.slug} title={canWrite ? 'Edit skill' : 'Add a token to edit'}><Pencil size={15} /></button>
                  <button type="button" className="icon-btn" onClick={() => void removeSkill(skill)} disabled={!canWrite || !skill.sha} aria-label={'Delete ' + skill.slug} title={canWrite ? 'Delete skill from GitHub' : 'Add a token to delete'}><Trash2 size={15} /></button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <Modal open={editing !== null} onOpenChange={(open) => { if (!open && !saving) setEditing(null); }} title={editing === 'new' ? 'New skill' : 'Edit skill'} description={editing === 'new' ? 'This commits a new SKILL.md to your GitHub repository.' : 'Saving commits an update to GitHub.'} size="lg" className="skill-modal"
        footer={<div className="modal-actions-right"><button type="button" className="btn" onClick={() => setEditing(null)} disabled={saving}>Cancel</button><button type="button" className="btn btn-primary" onClick={() => void saveSkill()} disabled={saving || !slug.trim() || !description.trim() || !body.trim()}>{saving ? 'Committing…' : 'Commit to GitHub'}</button></div>}
      >
        <div className="form-grid">
          {saveError ? <div className="inline-error field-wide" role="alert">{saveError}</div> : null}
          {editing && editing !== 'new' && editing.error ? <div className="inline-error field-wide" role="alert">{editing.error}</div> : null}
          <label className="field field-wide"><span>Skill name (folder)</span><input value={slug} onChange={(event) => setSlug(event.target.value)} onBlur={() => { if (editing === 'new') setSlug((current) => slugFromSkillName(current)); }} placeholder="contract-review" readOnly={editing !== 'new'} spellCheck={false} /><small>Lowercase letters, numbers, and single hyphens. It must match the folder name.</small></label>
          <label className="field field-wide"><span>Description</span><input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What does this skill do, and when should it be used?" maxLength={1024} /></label>
          <label className="field field-wide"><span>Instructions</span><textarea rows={16} value={body} onChange={(event) => setBody(event.target.value)} placeholder="Write the Markdown instructions the model should follow." /></label>
          <p className="field-hint field-wide">Path: {normalizeSkillsPath(skillsPath)}/{slug || '<name>'}/SKILL.md on {branch || 'main'}. Existing frontmatter fields are preserved.</p>
        </div>
      </Modal>
    </>
  );
}
