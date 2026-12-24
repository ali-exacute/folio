import { useEffect, useMemo, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { ArrowUp, BookOpen, FileText, GitCompare, Globe, Image as ImageIcon, Paperclip, Sparkles, Square, X } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { EffortMenu } from '../../components/EffortMenu';
import { CompareModelPicker } from '../compare/CompareModelPicker';
import { useApp } from '../../store/app';
import type { Attachment, LoadedSkill, Prompt, ReasoningEffort, Thread } from '../../types';
import { editMessage, sendCompare, sendMessage, stopThread } from '../../lib/chat/runtime';
import { hasStreamingNode } from '../../lib/chat/tree';
import { getAttachment, saveAttachment } from '../../lib/storage/db';
import { rememberAttachment } from '../../lib/storage/attachmentCache';
import { processImageBlob, processTextFile, sniffImageMime } from '../../lib/images/process';
import { dataUrlToFile, isImageLikeFile, isTextLikeFile, readClipboard } from '../../lib/clipboard/paste';
import { LARGE_PASTE_CHARS, MAX_IMAGES_PER_MESSAGE, resolvedReasoningEffort } from '../../lib/constants';
import { formatBytes, formatCount } from '../../lib/format';
import { uid } from '../../lib/id';
import { extractPromptVariables, fillPromptVariables, titleFromText } from '../../lib/text';

export interface EditingMessage {
  nodeId: string;
  text: string;
  attachmentIds: string[];
}

interface PendingAttachment {
  id: string;
  name: string;
  kind: 'image' | 'text';
  size: number;
  url?: string;
  width?: number;
  height?: number;
}

interface PendingClipboard { files: File[]; label: string }
interface LargePasteOffer { text: string; previous: string }

function revokeItems(items: PendingAttachment[]): void {
  for (const item of items) if (item.url) URL.revokeObjectURL(item.url);
}

async function looksLikeImage(file: File): Promise<boolean> {
  if (isImageLikeFile(file)) return true;
  if (isTextLikeFile(file)) return false;
  try {
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    return sniffImageMime(head) !== null;
  } catch { return false; }
}

function AttachDialog(props: { open: boolean; onClose: () => void; onFiles: (files: File[]) => void; onText: (text: string) => void }) {
  const { open, onClose, onFiles, onText } = props;
  const [text, setText] = useState('');
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setText(''); setPendingFiles([]); } }, [open]);
  const onPaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    const data = readClipboard(event.clipboardData);
    if (data.mode === 'files' || data.mode === 'html-image') {
      event.preventDefault();
      if (data.files.length) onFiles(data.files);
      else if (data.htmlImageDataUrl) { try { onFiles([dataUrlToFile(data.htmlImageDataUrl)]); } catch { /* ignore */ } }
      onClose();
    } else if (data.mode === 'mixed') {
      const files = data.files.length ? data.files : (data.htmlImageDataUrl ? [dataUrlToFile(data.htmlImageDataUrl)] : []);
      setPendingFiles(files);
    }
  };
  return (
    <Modal open={open} onOpenChange={(next) => { if (!next) onClose(); }} title="Add an attachment" description="Paste an image or text here, or browse if this browser allows it." size="md"
      footer={<div className="modal-actions"><button type="button" className="btn" onClick={() => inputRef.current?.click()}><Paperclip size={15} /> Browse files</button><div className="modal-actions-right"><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" disabled={!text.trim() && pendingFiles.length === 0} onClick={() => { if (pendingFiles.length) onFiles(pendingFiles); if (text.trim()) onText(text); onClose(); }}>Attach</button></div></div>}
    >
      <textarea className="attach-capture" rows={8} value={text} onChange={(event) => setText(event.target.value)} onPaste={onPaste} placeholder="Click here, then press Ctrl+V or ⌘V. Pasted images attach immediately." aria-label="Paste an attachment here" />
      <input ref={inputRef} type="file" className="sr-only" multiple accept="image/*,.txt,.md,.markdown,.json,.csv,.tsv,.xml,.yaml,.yml,.log,.html,.css,.js,.jsx,.ts,.tsx,.py,.java,.c,.cpp,.h,.hpp,.cs,.go,.rs,.rb,.php,.sh,.sql,.toml,.ini" onChange={(event) => { const files = Array.from(event.target.files || []); if (files.length) onFiles(files); event.target.value = ''; onClose(); }} />
      {pendingFiles.length ? <div className="paste-offer"><ImageIcon size={15} /><span>{pendingFiles.length} file{pendingFiles.length === 1 ? '' : 's'} also on the clipboard.</span><button type="button" className="text-btn" onClick={() => { onFiles(pendingFiles); onClose(); }}>Attach file{pendingFiles.length === 1 ? '' : 's'}</button></div> : null}
      <p className="muted-line">Plain text pasted here becomes a text attachment. For a normal message, paste in the composer instead.</p>
    </Modal>
  );
}

function PromptVariablesDialog(props: { prompt: Prompt | null; onClose: () => void; onApply: (body: string) => void }) {
  const { prompt, onClose, onApply } = props;
  const variables = useMemo(() => prompt ? extractPromptVariables(prompt.body) : [], [prompt]);
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => { setValues({}); }, [prompt?.id]);
  return (
    <Modal open={Boolean(prompt)} onOpenChange={(next) => { if (!next) onClose(); }} title={prompt ? prompt.title : 'Prompt'} description="Fill in the variables before inserting this prompt." size="md"
      footer={<div className="modal-actions-right"><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" onClick={() => { if (prompt) { onApply(fillPromptVariables(prompt.body, values)); onClose(); } }}>Insert prompt</button></div>}
    >
      <div className="variable-list">
        {variables.map((variable) => (
          <label key={variable} className="field"><span>{variable}</span><textarea rows={2} value={values[variable] || ''} onChange={(event) => setValues({ ...values, [variable]: event.target.value })} placeholder={'Value for ' + variable} /></label>
        ))}
      </div>
    </Modal>
  );
}

export function Composer({ thread, editing = null, onCancelEdit, onSubmitted }: {
  thread: Thread | null;
  editing?: EditingMessage | null;
  onCancelEdit?: () => void;
  onSubmitted?: () => void;
}) {
  const nodes = useApp((state) => state.nodes);
  const connections = useApp((state) => state.connections);
  const models = useApp((state) => state.models);
  const prompts = useApp((state) => state.prompts);
  const ui = useApp((state) => state.ui);
  const compareMode = useApp((state) => state.compareMode);
  const setCompareMode = useApp((state) => state.setCompareMode);
  const setDraft = useApp((state) => state.setDraft);
  const updateGeneration = useApp((state) => state.updateGeneration);
  const addReference = useApp((state) => state.addReference);
  const createThread = useApp((state) => state.createThread);
  const skills = useApp((state) => state.skills);
  const skillsLoaded = useApp((state) => state.skillsLoaded);
  const skillsLoading = useApp((state) => state.skillsLoading);
  const githubConfig = useApp((state) => state.githubConfig);
  const loadSkills = useApp((state) => state.loadSkills);
  const setThreadSkill = useApp((state) => state.setThreadSkill);
  const setThreadWebSearch = useApp((state) => state.setThreadWebSearch);
  const activeThreadId = useApp((state) => state.activeThreadId);
  const workspaces = useApp((state) => state.workspaces);
  const projects = useApp((state) => state.projects);
  const activeProjectId = useApp((state) => state.activeProjectId);
  const activeWorkspaceId = useApp((state) => state.activeWorkspaceId);
  const pushToast = useApp((state) => state.pushToast);
  const openModelPicker = useApp((state) => state.openModelPicker);

  const [emptyDraft, setEmptyDraft] = useState('');
  const [editText, setEditText] = useState('');
  const [pending, setPending] = useState<PendingAttachment[]>([]);
  const [pendingClipboard, setPendingClipboard] = useState<PendingClipboard | null>(null);
  const [largePaste, setLargePaste] = useState<LargePasteOffer | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [comparePickerOpen, setComparePickerOpen] = useState(false);
  const [variablePrompt, setVariablePrompt] = useState<Prompt | null>(null);
  const [promptMenuOpen, setPromptMenuOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pendingEffort, setPendingEffort] = useState<ReasoningEffort>('high');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const value = editing ? editText : thread ? thread.draft : emptyDraft;
  const streaming = Boolean(thread && hasStreamingNode(nodes, thread.id));
  const webEnabled = thread?.webSearchEnabled !== false;
  const cancellableThreadId = thread?.id || activeThreadId;
  const archived = Boolean(thread?.archived);
  const workspace = thread ? workspaces.find((item) => item.id === (thread.workspaceId || workspaces[0]?.id)) || workspaces[0] || null : workspaces.find((item) => item.id === activeWorkspaceId) || workspaces[0] || null;
  const project = projects.find((item) => item.id === (thread?.projectId || activeProjectId)) || null;
  const workspaceModelKey = workspace?.defaultModelKey && models[workspace.defaultModelKey] ? workspace.defaultModelKey : null;
  const modelKey = thread?.currentModelKey || workspaceModelKey || ui.lastModelKey;
  const model = modelKey ? models[modelKey] : undefined;
  const webUnavailable = model?.tools === false;
  const effort = resolvedReasoningEffort(thread?.generation.reasoningEffort ?? pendingEffort);
  const showEffort = Boolean(model && model.reasoning !== false);
  const compareNames = compareMode.modelKeys.map((key) => models[key]?.modelId || 'Missing model');
  const slashTyped = !editing && value.startsWith('/') && !value.includes('\n');
  const slashActive = promptMenuOpen || slashTyped;
  const slashQuery = slashTyped ? value.slice(1).trim().toLowerCase() : '';
  const slashPromptMatches = slashActive ? prompts.filter((prompt) => !slashQuery || (prompt.title + ' ' + prompt.body).toLowerCase().includes(slashQuery)).slice(0, 6) : [];
  const slashSkillMatches = slashActive ? skills.filter((skill) => !skill.error && (!slashQuery || (skill.slug + ' ' + skill.description).toLowerCase().includes(slashQuery))).slice(0, 6) : [];
  const threadSkillSlugs = thread?.skillSlugs || [];
  const workspaceSkillSlugs = workspace?.skillSlugs || [];
  const projectSkillSlugs = project?.skillSlugs || [];
  const effectiveSkillSlugs = Array.from(new Set([...workspaceSkillSlugs, ...projectSkillSlugs, ...threadSkillSlugs]));

  const setValue = (next: string) => {
    if (editing) setEditText(next);
    else if (thread) setDraft(thread.id, next);
    else setEmptyDraft(next);
  };

  const clearPending = () => {
    setPending((items) => { revokeItems(items); return []; });
  };

  useEffect(() => {
    clearPending();
    setPendingClipboard(null);
    setLargePaste(null);
    setPromptMenuOpen(false);
  }, [thread?.id]);

  useEffect(() => {
    if (slashActive && githubConfig.repo && !skillsLoaded && !skillsLoading) void loadSkills();
  }, [slashActive, githubConfig.repo, skillsLoaded, skillsLoading, loadSkills]);

  useEffect(() => {
    if ((workspaceSkillSlugs.length || projectSkillSlugs.length) && !skillsLoaded && !skillsLoading) void loadSkills();
  }, [workspace?.id, workspaceSkillSlugs.length, project?.id, projectSkillSlugs.length, skillsLoaded, skillsLoading, loadSkills]);

  useEffect(() => {
    if (!editing) return;
    let alive = true;
    setEditText(editing.text);
    setLargePaste(null);
    setPendingClipboard(null);
    const load = async () => {
      const loaded: PendingAttachment[] = [];
      for (const id of editing.attachmentIds) {
        const attachment = await getAttachment(id);
        if (!attachment) continue;
        loaded.push({ id, name: attachment.name, kind: attachment.kind, size: attachment.size, width: attachment.width, height: attachment.height, url: attachment.kind === 'image' ? URL.createObjectURL(attachment.blob) : undefined });
      }
      if (!alive) { revokeItems(loaded); return; }
      setPending((previous) => { revokeItems(previous); return loaded; });
    };
    void load();
    return () => { alive = false; };
  }, [editing?.nodeId]);

  useEffect(() => {
    const area = textareaRef.current;
    if (!area) return;
    area.style.height = 'auto';
    area.style.height = Math.min(area.scrollHeight, 240) + 'px';
  }, [value]);

  const focusComposer = () => requestAnimationFrame(() => textareaRef.current?.focus());

  const cancelEdit = () => {
    clearPending();
    setEditText('');
    onCancelEdit?.();
  };

  const addFiles = async (files: File[]) => {
    const temporary = Boolean(thread?.temporary);
    let imageCount = pending.filter((item) => item.kind === 'image').length;
    for (const file of files) {
      const image = await looksLikeImage(file);
      if (image) {
        if (imageCount >= MAX_IMAGES_PER_MESSAGE) { pushToast('Up to ' + MAX_IMAGES_PER_MESSAGE + ' images can be attached to one message.', 'error'); continue; }
        try {
          const processed = await processImageBlob(file, file.name);
          const id = uid('a');
          const attachment: Attachment = { id, kind: 'image', name: processed.name, mime: processed.mime, size: processed.blob.size, width: processed.width, height: processed.height, createdAt: Date.now(), blob: processed.blob };
          if (temporary) rememberAttachment(attachment);
          else try { await saveAttachment(attachment); } catch { /* the in-memory cache still works */ }
          imageCount += 1;
          setPending((items) => [...items, { id, name: attachment.name, kind: 'image', size: attachment.size, width: attachment.width, height: attachment.height, url: URL.createObjectURL(attachment.blob) }]);
        } catch (error) {
          pushToast(error instanceof Error ? error.message : 'That image could not be attached.', 'error');
        }
      } else if (isTextLikeFile(file)) {
        try {
          const processed = await processTextFile(file);
          const id = uid('a');
          const attachment: Attachment = { id, kind: 'text', name: processed.name, mime: 'text/plain', size: processed.size, createdAt: Date.now(), blob: processed.blob };
          if (temporary) rememberAttachment(attachment);
          else try { await saveAttachment(attachment); } catch { /* cache fallback */ }
          setPending((items) => [...items, { id, name: attachment.name, kind: 'text', size: attachment.size }]);
        } catch (error) {
          pushToast(error instanceof Error ? error.message : 'That text file could not be attached.', 'error');
        }
      } else {
        pushToast('That file type cannot be attached. Copy its text, paste a screenshot, or use a text-like file.', 'error');
      }
    }
  };

  const addTextAttachment = (text: string) => {
    if (!text.trim()) return;
    void addFiles([new File([text], 'Pasted text.txt', { type: 'text/plain' })]);
  };

  const onPaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    const data = readClipboard(event.clipboardData);
    if (data.mode === 'text') {
      if (!editing && data.text.length > LARGE_PASTE_CHARS) {
        const previous = value;
        window.setTimeout(() => setLargePaste({ text: data.text, previous }), 0);
      }
      return;
    }
    if (data.mode === 'mixed') {
      let files = data.files;
      if (!files.length && data.htmlImageDataUrl) {
        try { files = [dataUrlToFile(data.htmlImageDataUrl)]; } catch { files = []; }
      }
      if (files.length) setPendingClipboard({ files, label: 'Files are also on the clipboard.' });
      return;
    }
    if (data.mode === 'files' || data.mode === 'html-image') {
      event.preventDefault();
      if (data.files.length) void addFiles(data.files);
      else if (data.htmlImageDataUrl) {
        try { void addFiles([dataUrlToFile(data.htmlImageDataUrl)]); }
        catch { pushToast('That image could not be read from the clipboard.', 'error'); }
      }
    }
  };

  const keepAsReference = async () => {
    if (!largePaste) return;
    let target = thread;
    if (!target) target = await createThread();
    await addReference(target.id, titleFromText(largePaste.text), largePaste.text);
    setDraft(target.id, largePaste.previous);
    setLargePaste(null);
    pushToast('Saved as a thread reference. It is included while enabled in the inspector.', 'success');
  };

  const activateSkill = async (skill: LoadedSkill) => {
    let target = thread;
    if (!target) target = await createThread();
    await setThreadSkill(target.id, skill.slug, true);
    setPromptMenuOpen(false);
    if (slashTyped) setValue('');
    pushToast('Skill "' + skill.slug + '" is active for this thread.', 'success');
    focusComposer();
  };

  const insertPrompt = (body: string) => {
    setPromptMenuOpen(false);
    setValue(body);
    setLargePaste(null);
    setPendingClipboard(null);
    focusComposer();
  };

  const applyPrompt = (prompt: Prompt) => {
    setPromptMenuOpen(false);
    const variables = extractPromptVariables(prompt.body);
    if (variables.length) { setVariablePrompt(prompt); return; }
    insertPrompt(prompt.body);
  };

  const startPromptMenu = () => {
    if (editing) return;
    setPromptMenuOpen(true);
    focusComposer();
  };

  const toggleWebSearch = async () => {
    if (thread) await setThreadWebSearch(thread.id, !webEnabled);
    else await createThread({ webSearchEnabled: false });
    focusComposer();
  };

  const submit = async () => {
    if (submitting || streaming || archived) return;
    const text = value;
    const ids = pending.map((item) => item.id);
    if (!text.trim() && ids.length === 0) return;
    if (connections.length === 0) { pushToast('Add a connection first, then choose a model.', 'error'); return; }
    if (compareMode.enabled && compareMode.modelKeys.length < 2) {
      pushToast('Pick at least two models for comparison.', 'error');
      setComparePickerOpen(true);
      return;
    }
    if (!editing && !compareMode.enabled && !(modelKey && models[modelKey])) {
      pushToast('Choose a model before sending.', 'error');
      openModelPicker();
      return;
    }
    setSubmitting(true);
    let ok = false;
    try {
      if (editing && thread) ok = await editMessage(thread.id, editing.nodeId, text, ids);
      else if (compareMode.enabled) ok = await sendCompare(thread?.id ?? null, text, ids, compareMode.modelKeys, thread ? undefined : { reasoningEffort: effort });
      else ok = await sendMessage(thread?.id ?? null, text, ids, thread ? undefined : { generation: { reasoningEffort: effort } });
    } finally { setSubmitting(false); }
    if (ok) {
      clearPending();
      setLargePaste(null);
      setPendingClipboard(null);
      setEditText('');
      if (!thread) setEmptyDraft('');
      onCancelEdit?.();
      onSubmitted?.();
      focusComposer();
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
      if (event.nativeEvent.isComposing) return;
      if (slashActive) {
        if (slashPromptMatches.length) { event.preventDefault(); applyPrompt(slashPromptMatches[0]); return; }
        if (slashSkillMatches.length) { event.preventDefault(); void activateSkill(slashSkillMatches[0]); return; }
        if (promptMenuOpen) { event.preventDefault(); setPromptMenuOpen(false); return; }
      }
      const modifier = event.metaKey || event.ctrlKey;
      if (streaming) return;
      if (modifier || ui.sendOnEnter) {
        event.preventDefault();
        void submit();
      }
      return;
    }
    if (event.key === 'Escape') {
      if (promptMenuOpen) { event.preventDefault(); setPromptMenuOpen(false); }
      else if (slashTyped) { event.preventDefault(); setValue(''); }
      else if (editing) { event.preventDefault(); cancelEdit(); }
    }
  };

  const canSubmit = !submitting && !streaming && !archived && connections.length > 0 && (value.trim().length > 0 || pending.length > 0) && !(compareMode.enabled && compareMode.modelKeys.length < 2);
  const placeholder = archived ? 'This thread is archived. Restore it to continue.' : connections.length === 0 ? 'Add a connection to start' : compareMode.enabled ? 'Ask ' + compareMode.modelKeys.length + ' models at once…' : 'Message the model… paste text or an image';

  return (
    <div className="composer-area">
      {editing ? <div className="edit-strip"><span>Editing message</span><button type="button" className="text-btn" onClick={cancelEdit}>Cancel</button></div> : null}
      {compareMode.enabled ? (
        <div className="compare-strip">
          <GitCompare size={15} />
          <span className="compare-strip-text">Comparing <strong>{compareNames.join(' · ')}</strong></span>
          <button type="button" className="text-btn" onClick={() => setComparePickerOpen(true)}>Edit</button>
          <button type="button" className="text-btn" onClick={() => setCompareMode({ enabled: false })}>Turn off</button>
        </div>
      ) : null}
      {effectiveSkillSlugs.length ? (
        <div className="skills-strip">
          <Sparkles size={15} />
          <span className="skills-strip-label">Skills</span>
          <div className="skills-strip-list">
            {effectiveSkillSlugs.map((slug) => {
              const skill = skills.find((item) => item.slug === slug);
              const inherited = workspaceSkillSlugs.includes(slug) || projectSkillSlugs.includes(slug);
              if (inherited) {
                return <span key={slug} className={'skill-chip is-inherited' + (!skill || skill.error ? ' is-missing' : '')} title="Default skill for this project">{skill?.name || slug}</span>;
              }
              return (
                <button key={slug} type="button" className={'skill-chip' + (!skill || skill.error ? ' is-missing' : '')} onClick={() => { if (thread) void setThreadSkill(thread.id, slug, false); }} title="Remove skill from this thread">
                  {skill?.name || slug}<X size={12} />
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
      {archived ? <div className="paste-offer">This thread is archived. Restore it from the thread menu to continue.</div> : null}
      {pendingClipboard ? (
        <div className="paste-offer">
          <ImageIcon size={15} />
          <span>{pendingClipboard.label} Text was kept in your message.</span>
          <button type="button" className="text-btn" onClick={() => { void addFiles(pendingClipboard.files); setPendingClipboard(null); }}>Attach file{pendingClipboard.files.length === 1 ? '' : 's'}</button>
          <button type="button" className="icon-btn paste-dismiss" onClick={() => setPendingClipboard(null)} aria-label="Dismiss attachment offer"><X size={14} /></button>
        </div>
      ) : null}
      {largePaste ? (
        <div className="paste-offer">
          <FileText size={15} />
          <span>Large paste · {formatCount(largePaste.text.length)} characters.</span>
          <button type="button" className="text-btn" onClick={() => void keepAsReference()}>Keep as reference</button>
          <button type="button" className="text-btn" onClick={() => setLargePaste(null)}>Keep in message</button>
        </div>
      ) : null}
      {slashActive ? (
        <div className="slash-menu" role="listbox" aria-label="Saved prompts and skills">
          {slashPromptMatches.length ? <>
            <div className="slash-head">Saved prompts</div>
            {slashPromptMatches.map((prompt) => (
              <button key={prompt.id} type="button" className="slash-item" role="option" onMouseDown={(event) => event.preventDefault()} onClick={() => applyPrompt(prompt)}>
                <span className="slash-title">{prompt.title}</span>
                <span className="slash-preview">{prompt.body.replace(/\s+/g, ' ').slice(0, 80)}</span>
              </button>
            ))}
          </> : null}
          {slashSkillMatches.length ? <>
            <div className="slash-head">Skills</div>
            {slashSkillMatches.map((skill) => (
              <button key={skill.slug} type="button" className="slash-item slash-skill-item" role="option" onMouseDown={(event) => event.preventDefault()} onClick={() => void activateSkill(skill)}>
                <span className="slash-title"><Sparkles size={13} aria-hidden="true" /> {skill.slug}</span>
                <span className="slash-preview">{skill.description}</span>
              </button>
            ))}
          </> : null}
          {!slashPromptMatches.length && !slashSkillMatches.length ? <div className="slash-empty">{skillsLoading ? 'Loading skills…' : (prompts.length || skills.length ? 'No prompts or skills match that search.' : 'No saved prompts or skills yet.')}</div> : null}
        </div>
      ) : null}
      <form className="composer" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        {pending.length ? (
          <div className="pending-attachments">
            {pending.map((item) => (
              <div key={item.id} className={'pending-attachment pending-' + item.kind}>
                {item.kind === 'image' && item.url ? <img src={item.url} alt={item.name} /> : <FileText size={18} />}
                <span className="pending-name" title={item.name}>{item.name}</span>
                <span className="pending-size">{formatBytes(item.size)}</span>
                <button type="button" className="pending-remove" onClick={() => { if (item.url) URL.revokeObjectURL(item.url); setPending((items) => items.filter((entry) => entry.id !== item.id)); }} aria-label={'Remove ' + item.name}><X size={13} /></button>
              </div>
            ))}
          </div>
        ) : null}
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => { const next = event.target.value; setValue(next); if (largePaste) setLargePaste(null); if (promptMenuOpen && !next.startsWith('/')) setPromptMenuOpen(false); }}
          onPaste={onPaste}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label="Message"
          rows={1}
          disabled={archived || connections.length === 0}
          spellCheck={false}
        />
        <div className="composer-bar">
          <div className="composer-tools">
            <button type="button" className="icon-btn" onClick={() => setAttachOpen(true)} disabled={archived || connections.length === 0} title="Attach from clipboard" aria-label="Attach from clipboard"><Paperclip size={18} /></button>
            <button type="button" className="icon-btn" onClick={startPromptMenu} disabled={archived || Boolean(editing) || connections.length === 0} title="Saved prompts" aria-label="Saved prompts"><BookOpen size={18} /></button>
            <button type="button" className={'web-toggle' + (webEnabled ? ' is-active' : '')} aria-pressed={webEnabled} aria-label={'Web search ' + (webEnabled ? 'on' : 'off')} onClick={() => void toggleWebSearch()} disabled={archived} title={webUnavailable ? 'This model is marked as not supporting tool calling, so Web search will be skipped. Set Tools to Auto or Yes in the Inspector if it does.' : webEnabled ? 'Web search is on. The model can search Mwmbl when it needs current information. Click to turn it off.' : 'Web search is off. No message text is sent to Mwmbl. Click to let the model search.'}><Globe size={16} /><span>Web</span></button>
            <button type="button" className={'compare-toggle' + (compareMode.enabled ? ' is-active' : '')} onClick={() => setComparePickerOpen(true)} disabled={archived || Boolean(editing) || connections.length === 0} title="Compare models" aria-label="Compare models"><GitCompare size={16} /><span>Compare</span></button>
            {showEffort ? (
              <EffortMenu value={effort} disabled={archived} onChange={(next) => { if (thread) void updateGeneration(thread.id, { reasoningEffort: next }); else setPendingEffort(next); }} />
            ) : null}
            {model ? <span className="composer-model" title={model.modelId}>{model.modelId}</span> : <span className="composer-model composer-model-empty">No model</span>}
          </div>
          <div className="composer-actions">
            {streaming || (submitting && cancellableThreadId) ? (
              <button type="button" className="send-btn stop-btn" onClick={() => { if (cancellableThreadId) stopThread(cancellableThreadId); }} aria-label="Stop generating"><Square size={15} fill="currentColor" /> Stop</button>
            ) : (
              <button type="submit" className="send-btn" disabled={!canSubmit} aria-label="Send message"><ArrowUp size={19} /></button>
            )}
          </div>
        </div>
      </form>
      <div className="composer-hint">
        <span>{ui.sendOnEnter ? 'Enter to send · Shift+Enter for a new line' : 'Ctrl/Cmd+Enter to send'}</span>
        <span className="composer-hint-dot">·</span>
        <span>Paste images directly</span>
      </div>
      <AttachDialog open={attachOpen} onClose={() => setAttachOpen(false)} onFiles={(files) => { void addFiles(files); }} onText={addTextAttachment} />
      <CompareModelPicker open={comparePickerOpen} onClose={() => setComparePickerOpen(false)} />
      <PromptVariablesDialog prompt={variablePrompt} onClose={() => setVariablePrompt(null)} onApply={insertPrompt} />
    </div>
  );
}
