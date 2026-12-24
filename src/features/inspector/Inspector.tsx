import { useEffect, useMemo, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { motion, useReducedMotion } from 'motion/react';
import { AlertTriangle, Copy, Pencil, Plus, RefreshCw, Sparkles, Trash2, X } from 'lucide-react';
import { useApp } from '../../store/app';
import { Modal } from '../../components/Modal';
import { EffortMenu } from '../../components/EffortMenu';
import { copyText } from '../../lib/ui/clipboard';
import { estimateContext, costOf } from '../../lib/tokens';
import { getPath } from '../../lib/chat/tree';
import { previewRequest, type RequestPreview } from '../../lib/chat/runtime';
import { composeThreadContext, resolveThreadSkills } from '../../lib/chat/request';
import { formatCost, formatCount } from '../../lib/format';
import { resolvedReasoningEffort } from '../../lib/constants';
import type { Reference } from '../../types';

function NumberField({ label, value, onChange, placeholder, step, min, hint }: {
  label: string; value: number | undefined; onChange: (value: number | undefined) => void;
  placeholder?: string; step?: number; min?: number; hint?: string;
}) {
  return (
    <label className="field field-compact">
      <span>{label}</span>
      <input type="number" value={value === undefined ? '' : value} step={step} min={min} placeholder={placeholder} onChange={(event) => { const raw = event.target.value; onChange(raw === '' ? undefined : Number(raw)); }} />
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export function Inspector() {
  const thread = useApp((state) => state.activeThreadId ? state.threads.find((item) => item.id === state.activeThreadId) || null : null);
  const nodes = useApp((state) => state.nodes);
  const references = useApp((state) => state.references);
  const models = useApp((state) => state.models);
  const connections = useApp((state) => state.connections);
  const skills = useApp((state) => state.skills);
  const skillsLoaded = useApp((state) => state.skillsLoaded);
  const loadSkills = useApp((state) => state.loadSkills);
  const workspaces = useApp((state) => state.workspaces);
  const projects = useApp((state) => state.projects);
  const openProject = useApp((state) => state.openProject);
  const setInspectorOpen = useApp((state) => state.setInspectorOpen);
  const setSystemPrompt = useApp((state) => state.setSystemPrompt);
  const updateGeneration = useApp((state) => state.updateGeneration);
  const updateModelProfile = useApp((state) => state.updateModelProfile);
  const addReference = useApp((state) => state.addReference);
  const updateReference = useApp((state) => state.updateReference);
  const deleteReference = useApp((state) => state.deleteReference);
  const openModelPicker = useApp((state) => state.openModelPicker);
  const openSettings = useApp((state) => state.openSettings);
  const setThreadSkill = useApp((state) => state.setThreadSkill);
  const pushToast = useApp((state) => state.pushToast);
  const [refDialog, setRefDialog] = useState<{ mode: 'new' } | { mode: 'edit'; reference: Reference } | null>(null);
  const [refTitle, setRefTitle] = useState('');
  const [refText, setRefText] = useState('');
  const [preview, setPreview] = useState<RequestPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const reducedMotion = useReducedMotion();
  const [isSheet, setIsSheet] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 1180px)').matches);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 1180px)');
    const onChange = () => setIsSheet(media.matches);
    onChange();
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, []);

  const lastModelKey = useApp((state) => state.ui.lastModelKey);
  const threadRefs = useMemo(() => thread ? references.filter((reference) => reference.threadId === thread.id) : [], [references, thread]);
  const projectRefs = useMemo(() => thread?.projectId ? references.filter((reference) => reference.projectId === thread.projectId) : [], [references, thread]);
  const effectiveRefs = useMemo(() => [...projectRefs, ...threadRefs.filter((reference) => !projectRefs.some((item) => item.id === reference.id))], [projectRefs, threadRefs]);
  const workspace = thread ? workspaces.find((item) => item.id === (thread.workspaceId || workspaces[0]?.id)) || workspaces[0] || null : null;
  const project = thread?.projectId ? projects.find((item) => item.id === thread.projectId) || null : null;
  const activeSkills = useMemo(() => thread ? resolveThreadSkills(thread, skills, workspace, project).skills : [], [thread, skills, workspace, project]);
  const workspaceSkillSlugs = workspace?.skillSlugs || [];
  const projectSkillSlugs = project?.skillSlugs || [];
  const threadSkillSlugs = thread?.skillSlugs || [];
  const effectiveSkillSlugs = Array.from(new Set([...workspaceSkillSlugs, ...projectSkillSlugs, ...threadSkillSlugs]));
  const path = useMemo(() => thread ? getPath(nodes, thread.activeLeafId) : [], [nodes, thread]);
  const modelKey = thread?.currentModelKey || lastModelKey;
  const profile = modelKey ? models[modelKey] : undefined;
  const connection = profile ? connections.find((item) => item.id === profile.connectionId) : undefined;
  const estimate = useMemo(() => {
    if (!thread) return null;
    const context = composeThreadContext({ thread, references, skills: activeSkills, workspace, project });
    return estimateContext({ systemPrompt: context.instructions, references: context.references, path, profile, settings: thread.generation });
  }, [thread, references, activeSkills, workspace, project, path, profile]);

  useEffect(() => { setPreview(null); }, [thread?.id, thread?.activeLeafId, modelKey]);
  useEffect(() => { if ((thread?.skillSlugs?.length || workspace?.skillSlugs?.length) && !skillsLoaded) void loadSkills(); }, [thread?.id, thread?.skillSlugs?.length, workspace?.id, workspace?.skillSlugs?.length, skillsLoaded, loadSkills]);

  if (!thread) return null;

  const openNewRef = () => { setRefTitle(''); setRefText(''); setRefDialog({ mode: 'new' }); };
  const openEditRef = (reference: Reference) => { setRefTitle(reference.title); setRefText(reference.text); setRefDialog({ mode: 'edit', reference }); };
  const saveRef = async () => {
    if (!refText.trim()) { pushToast('Paste some text into the reference first.', 'error'); return; }
    if (refDialog?.mode === 'edit') await updateReference(refDialog.reference.id, { title: refTitle.trim() || 'Reference', text: refText });
    else await addReference(thread.id, refTitle.trim() || 'Reference', refText);
    setRefDialog(null);
    pushToast('Reference saved.', 'success');
  };

  const buildPreview = async () => {
    setPreviewing(true);
    try { setPreview(await previewRequest(thread.id, modelKey)); }
    catch (error) { pushToast(error instanceof Error ? error.message : 'Could not build the request preview.', 'error'); }
    finally { setPreviewing(false); }
  };

  const threadNodes = Object.values(nodes).filter((node) => node.threadId === thread.id);
  const pathUsage = path.reduce((sum, node) => ({ input: sum.input + (node.usage?.inputTokens || 0), output: sum.output + (node.usage?.outputTokens || 0), total: sum.total + (node.usage?.totalTokens || 0) }), { input: 0, output: 0, total: 0 });
  const allUsage = threadNodes.reduce((sum, node) => ({ input: sum.input + (node.usage?.inputTokens || 0), output: sum.output + (node.usage?.outputTokens || 0), total: sum.total + (node.usage?.totalTokens || 0) }), { input: 0, output: 0, total: 0 });
  const pathCostValues = path.map((node) => node.usage && node.model ? costOf(node.usage, models[node.model.profileKey]) : undefined).filter((value): value is number => value !== undefined);
  const pathCost = pathCostValues.length ? pathCostValues.reduce((a, b) => a + b, 0) : undefined;
  const lastAssistant = [...path].reverse().find((node) => node.role === 'assistant');
  const percent = estimate?.known && estimate.contextWindow ? Math.min(100, Math.round(((estimate.total + (estimate.maxOutput || 0)) / estimate.contextWindow) * 100)) : null;
  const over = Boolean(estimate?.overBy && estimate.overBy > 0);

  const tri = (value: boolean | undefined): string => value === true ? 'yes' : value === false ? 'no' : 'auto';
  const setTri = (key: 'vision' | 'reasoning' | 'tools', value: string) => { if (modelKey) void updateModelProfile(modelKey, { [key]: value === 'yes' ? true : value === 'no' ? false : undefined }); };

  return (
    <motion.aside
      className="inspector"
      aria-label="Inspector"
      initial={isSheet ? (reducedMotion ? { opacity: 0 } : { x: 40, opacity: 0 }) : false}
      animate={isSheet && reducedMotion ? { opacity: 1 } : { x: 0, opacity: 1 }}
      transition={isSheet && !reducedMotion ? { type: 'spring', bounce: 0, duration: 0.35 } : { duration: isSheet ? 0.12 : 0 }}
      drag={isSheet && !reducedMotion ? 'x' : false}
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.08}
      dragTransition={{ bounceStiffness: 500, bounceDamping: 35 }}
      onDragEnd={(_event, info) => { if (isSheet && !reducedMotion && (info.offset.x > 90 || info.velocity.x > 500)) setInspectorOpen(false); }}
    >
      <div className="inspector-head">
        <div><h2>Inspector</h2>{project ? <button type="button" className="project-link" onClick={() => openProject(project.id)}>{project.name}</button> : null}</div>
        <button type="button" className="icon-btn" onClick={() => setInspectorOpen(false)} aria-label="Close inspector"><X size={18} /></button>
      </div>
      <Tabs.Root defaultValue="context" className="inspector-tabs">
        <Tabs.List className="tabs-list" aria-label="Inspector sections">
          <Tabs.Trigger value="context">Context</Tabs.Trigger>
          <Tabs.Trigger value="generation">Generation</Tabs.Trigger>
          <Tabs.Trigger value="activity">Activity</Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="context" className="tab-panel">
          <section className="inspector-section">
            <label className="inspector-label" htmlFor="systemPrompt">Instructions</label>
            <textarea id="systemPrompt" className="inspector-textarea" rows={5} value={thread.systemPrompt} onChange={(event) => setSystemPrompt(thread.id, event.target.value)} placeholder="Optional. Sent before every reply in this thread." />
            <p className="field-hint">Per-thread. Saved automatically. Workspace{project ? ' and project' : ''} instructions are included first, so this text is the most specific layer.</p>
          </section>

          <section className="inspector-section">
            <h3>Web search</h3>
            <p className="field-hint">{thread.webSearchEnabled !== false ? 'On for new replies. The model can call Mwmbl when it decides a search would help; each query it writes is sent to Mwmbl and the excerpts come back as untrusted evidence. Turn Web off in the composer to prevent any search requests.' : 'Off for this thread. The model cannot call Mwmbl. Turn Web on in the composer to let it search when useful.'}</p>
          </section>

          <section className="inspector-section">
            <div className="inspector-section-head">
              <div><h3>References</h3><p>Project sources are followed by thread references. Enabled entries are included in that order.</p></div>
              <button type="button" className="btn btn-small" onClick={openNewRef}><Plus size={14} /> Add</button>
            </div>
            {effectiveRefs.length === 0 ? <p className="muted-line">No references yet. Paste a document into a reference and ask questions without re-pasting it.</p> : (
              <div className="ref-list">
                {effectiveRefs.map((reference) => (
                  <div key={reference.id} className={'ref-row' + (reference.enabled ? '' : ' is-off')}>
                    <label className="ref-check"><input type="checkbox" checked={reference.enabled} onChange={(event) => void updateReference(reference.id, { enabled: event.target.checked })} aria-label={'Include ' + reference.title} /></label>
                    <button type="button" className="ref-main" onClick={() => openEditRef(reference)}>
                      <span className="ref-title">{reference.title}<span className="scope-label">{reference.projectId ? 'Project' : 'Thread'}</span></span>
                      <span className="ref-preview">{reference.text.replace(/\s+/g, ' ').slice(0, 110)}</span>
                    </button>
                    <button type="button" className="icon-btn" onClick={() => openEditRef(reference)} aria-label={'Edit ' + reference.title}><Pencil size={14} /></button>
                    <button type="button" className="icon-btn" onClick={() => { if (window.confirm('Delete this reference?')) void deleteReference(reference.id); }} aria-label={'Delete ' + reference.title}><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="inspector-section">
            <div className="inspector-section-head">
              <div><h3>Skills</h3><p>Instructions included while active.</p></div>
              <button type="button" className="btn btn-small" onClick={() => openSettings('skills')}>Browse</button>
            </div>
            {effectiveSkillSlugs.length ? (
              <div className="ref-list">
                {effectiveSkillSlugs.map((slug) => {
                  const skill = skills.find((item) => item.slug === slug);
                  const inherited = workspaceSkillSlugs.includes(slug) || projectSkillSlugs.includes(slug);
                  return (
                    <div key={slug} className={'ref-row skill-inspector-row' + (!skill || skill.error ? ' is-off' : '') + (inherited ? ' is-inherited' : '')}>
                      <Sparkles size={14} aria-hidden="true" />
                      <div className="skill-inspector-main"><span className="ref-title">{skill?.name || slug}</span><span className="ref-preview">{skill?.error || skill?.description || 'Skill not loaded.'}</span>{inherited ? <span className="skill-origin">Project</span> : null}</div>
                      {!inherited ? <button type="button" className="icon-btn" onClick={() => void setThreadSkill(thread.id, slug, false)} aria-label={'Remove ' + slug} title="Remove skill from this thread"><X size={14} /></button> : null}
                    </div>
                  );
                })}
              </div>
            ) : <p className="muted-line">No skills active. Type / in the composer to activate one, or manage them in Settings, Skills.</p>}
          </section>

          <section className="inspector-section">
            <div className="inspector-section-head">
              <div><h3>Context budget</h3><p>Estimates, not a billing meter.</p></div>
              {estimate?.known ? <span className={'budget-number' + (over ? ' is-over' : '')}>{formatCount(estimate.total)} / {formatCount(estimate.contextWindow)}</span> : null}
            </div>
            {estimate ? (
              <>
                {estimate.known ? <div className="budget-bar" aria-hidden="true"><span className={over ? 'is-over' : ''} style={{ width: (percent || 0) + '%' }} /></div> : null}
                <dl className="budget-list">
                  <div><dt>Instructions</dt><dd>{formatCount(estimate.system)}</dd></div>
                  <div><dt>References</dt><dd>{formatCount(estimate.references)}</dd></div>
                  {estimate.web ? <div><dt>Web excerpts</dt><dd>{formatCount(estimate.web)}</dd></div> : null}
                  <div><dt>Messages</dt><dd>{formatCount(estimate.messages)}</dd></div>
                  <div><dt>Images</dt><dd>{formatCount(estimate.images)}</dd></div>
                  <div><dt>Reserved output</dt><dd>{formatCount(estimate.maxOutput || 0)}</dd></div>
                </dl>
                {over ? <p className="warning-line"><AlertTriangle size={14} /> Over by {formatCount(estimate.overBy)} estimated tokens. Reduce history or references, or raise the context window in Generation.</p> : estimate.known ? <p className="field-hint">{formatCount(estimate.remaining || 0)} tokens remain after the output reserve.</p> : <p className="field-hint">Set a context window in Generation to check limits. Without one, Folio still shows the estimate and lets the provider decide.</p>}
              </>
            ) : null}
          </section>
        </Tabs.Content>

        <Tabs.Content value="generation" className="tab-panel">
          <section className="inspector-section">
            <div className="inspector-section-head"><div><h3>Model</h3><p>{connection ? connection.name + ' · ' + connection.protocol : 'No model selected'}</p></div><button type="button" className="btn btn-small" onClick={openModelPicker}>Change</button></div>
            {profile ? <p className="profile-name">{profile.modelId}</p> : <p className="muted-line">Choose a model to edit its profile.</p>}
            {profile ? (
              <div className="profile-grid">
                <NumberField label="Context window" value={profile.contextWindow} onChange={(value) => void updateModelProfile(profile.key, { contextWindow: value })} placeholder="e.g. 128000" step={1000} min={1} />
                <NumberField label="Max output" value={profile.maxOutput} onChange={(value) => void updateModelProfile(profile.key, { maxOutput: value })} placeholder="e.g. 8192" step={512} min={1} />
                <label className="field field-compact"><span>Vision</span><select value={tri(profile.vision)} onChange={(event) => setTri('vision', event.target.value)}><option value="auto">Auto</option><option value="yes">Yes</option><option value="no">No</option></select></label>
                <label className="field field-compact"><span>Reasoning</span><select value={tri(profile.reasoning)} onChange={(event) => setTri('reasoning', event.target.value)}><option value="auto">Auto</option><option value="yes">Yes</option><option value="no">No</option></select></label>
                <label className="field field-compact"><span>Tools</span><select value={tri(profile.tools)} onChange={(event) => setTri('tools', event.target.value)}><option value="auto">Auto</option><option value="yes">Yes</option><option value="no">No</option></select></label>
                <NumberField label="Input price / 1M" value={profile.inputPrice} onChange={(value) => void updateModelProfile(profile.key, { inputPrice: value })} placeholder="0.00" step={0.01} min={0} />
                <NumberField label="Output price / 1M" value={profile.outputPrice} onChange={(value) => void updateModelProfile(profile.key, { outputPrice: value })} placeholder="0.00" step={0.01} min={0} />
              </div>
            ) : null}
            <p className="field-hint">Prices are optional and only used for your own cost estimates. Nothing is fetched from a price list.</p>
          </section>

          <section className="inspector-section">
            <div className="inspector-section-head"><div><h3>Reply settings</h3><p>Stored with this thread.</p></div></div>
            <div className="slider-row"><label htmlFor="temperature">Temperature <output>{thread.generation.temperature.toFixed(2)}</output></label><input id="temperature" type="range" min="0" max="1" step="0.05" value={thread.generation.temperature} onChange={(event) => void updateGeneration(thread.id, { temperature: Number(event.target.value) })} /></div>
            <div className="slider-row"><label htmlFor="topP">Top P <output>{thread.generation.topP.toFixed(2)}</output></label><input id="topP" type="range" min="0" max="1" step="0.05" value={thread.generation.topP} onChange={(event) => void updateGeneration(thread.id, { topP: Number(event.target.value) })} /></div>
            <div className="form-grid compact-grid">
              <NumberField label="Max output tokens" value={thread.generation.maxTokens} onChange={(value) => void updateGeneration(thread.id, { maxTokens: value })} placeholder={profile?.maxOutput ? String(profile.maxOutput) : 'provider default'} step={256} min={1} />
              <div className="field field-compact"><span>Reasoning effort</span><EffortMenu variant="field" value={resolvedReasoningEffort(thread.generation.reasoningEffort)} onChange={(next) => void updateGeneration(thread.id, { reasoningEffort: next })} /></div>
            </div>
            <label className="checkbox-row"><input type="checkbox" checked={thread.generation.stream} onChange={(event) => void updateGeneration(thread.id, { stream: event.target.checked })} /><span><strong>Stream responses</strong><small>Turn off if a gateway buffers or rejects streaming.</small></span></label>
            <p className="field-hint">Reasoning effort is sent only when this model's profile marks Reasoning as Yes. If your endpoint supports it but does not advertise it, set Reasoning above.</p>
          </section>
        </Tabs.Content>

        <Tabs.Content value="activity" className="tab-panel">
          <section className="inspector-section">
            <h3>Usage</h3>
            <dl className="budget-list">
              <div><dt>This branch · input</dt><dd>{formatCount(pathUsage.input)}</dd></div>
              <div><dt>This branch · output</dt><dd>{formatCount(pathUsage.output)}</dd></div>
              <div><dt>This branch · total</dt><dd>{formatCount(pathUsage.total)}</dd></div>
              <div><dt>This branch · estimated cost</dt><dd>{formatCost(pathCost)}</dd></div>
              <div><dt>All branches · total</dt><dd>{formatCount(allUsage.total)}</dd></div>
            </dl>
            <p className="field-hint">Token counts come from the provider when reported. Costs use the prices in the model profile. No usage is shown for failed or stopped replies unless the provider reported it.</p>
            {lastAssistant?.finishReason ? <p className="field-hint">Last finish reason: <code>{lastAssistant.finishReason}</code></p> : null}
          </section>

          <section className="inspector-section">
            <div className="inspector-section-head"><div><h3>Request preview</h3><p>What the next message would send.</p></div><button type="button" className="btn btn-small" onClick={() => void buildPreview()} disabled={previewing || !modelKey}>{previewing ? 'Building…' : preview ? <><RefreshCw size={13} /> Refresh</> : 'Preview'}</button></div>
            {preview ? (
              <div className="preview-box">
                <div className="preview-url"><span>{preview.method}</span> {preview.url}</div>
                <details><summary>Headers (redacted)</summary><pre>{JSON.stringify(preview.headers, null, 2)}</pre></details>
                <details><summary>Request body</summary><pre>{JSON.stringify(preview.body, null, 2)}</pre></details>
                <button type="button" className="btn btn-small" onClick={() => { void copyText(JSON.stringify({ url: preview.url, headers: preview.headers, body: preview.body }, null, 2)); pushToast('Request preview copied.', 'success'); }}><Copy size={13} /> Copy preview</button>
              </div>
            ) : <p className="muted-line">Preview the exact URL, redacted headers, and JSON body before spending tokens.</p>}
            <p className="field-hint">API keys and custom auth headers are never included in the preview.</p>
          </section>
        </Tabs.Content>
      </Tabs.Root>

      <Modal open={refDialog !== null} onOpenChange={(open) => { if (!open) setRefDialog(null); }} title={refDialog?.mode === 'edit' ? 'Edit reference' : 'Add a reference'} description="A reference is pasted text that stays available to this thread while enabled." size="lg"
        footer={<div className="modal-actions-right"><button type="button" className="btn" onClick={() => setRefDialog(null)}>Cancel</button><button type="button" className="btn btn-primary" onClick={() => void saveRef()} disabled={!refText.trim()}>Save reference</button></div>}
      >
        <div className="form-grid">
          <label className="field field-wide"><span>Title</span><input value={refTitle} onChange={(event) => setRefTitle(event.target.value)} placeholder="e.g. Project brief" /></label>
          <label className="field field-wide"><span>Text</span><textarea rows={12} value={refText} onChange={(event) => setRefText(event.target.value)} placeholder="Paste the document or notes here." /></label>
        </div>
      </Modal>
    </motion.aside>
  );
}
