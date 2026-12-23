import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { useApp } from '../../store/app';
import type { Prompt } from '../../types';
import { uid } from '../../lib/id';
import { formatDateTime } from '../../lib/format';
import { extractPromptVariables } from '../../lib/text';

export function PromptLibrary() {
  const prompts = useApp((state) => state.prompts);
  const savePrompt = useApp((state) => state.savePrompt);
  const deletePrompt = useApp((state) => state.deletePrompt);
  const pushToast = useApp((state) => state.pushToast);
  const [editing, setEditing] = useState<Prompt | 'new' | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const sorted = [...prompts].sort((a, b) => b.updatedAt - a.updatedAt);

  const openNew = () => { setTitle(''); setBody(''); setEditing('new'); };
  const openEdit = (prompt: Prompt) => { setTitle(prompt.title); setBody(prompt.body); setEditing(prompt); };
  const save = async () => {
    if (!title.trim() || !body.trim()) { pushToast('Give the prompt a title and some text.', 'error'); return; }
    const now = Date.now();
    const prompt: Prompt = editing && editing !== 'new' ? { ...editing, title: title.trim(), body, updatedAt: now } : { id: uid('p'), title: title.trim(), body, createdAt: now, updatedAt: now };
    await savePrompt(prompt);
    setEditing(null);
    pushToast('Prompt saved.', 'success');
  };
  const remove = async (prompt: Prompt) => {
    if (!window.confirm('Delete "' + prompt.title + '"?')) return;
    await deletePrompt(prompt.id);
    pushToast('Prompt deleted.', 'info');
  };

  return (
    <>
      <section className="settings-section">
        <div className="settings-section-head">
          <div><h2>Prompt library</h2><p className="settings-lead">Reusable prompts appear through the slash menu in the composer. Use double braces for variables, like <code>{'{{topic}}'}</code>.</p></div>
          <button type="button" className="btn btn-primary" onClick={openNew}><Plus size={15} /> New prompt</button>
        </div>
        {sorted.length === 0 ? <div className="empty-panel"><h3>No saved prompts</h3><p>Save a reusable instruction, brief, or review checklist here.</p></div> : (
          <div className="prompt-list">
            {sorted.map((prompt) => {
              const vars = extractPromptVariables(prompt.body);
              return (
                <div key={prompt.id} className="prompt-row">
                  <div className="prompt-row-main">
                    <h3>{prompt.title}</h3>
                    <p>{prompt.body.replace(/\s+/g, ' ').slice(0, 190)}</p>
                    <span className="prompt-meta">{vars.length ? vars.length + ' variable' + (vars.length === 1 ? '' : 's') + ' · ' : ''}Updated {formatDateTime(prompt.updatedAt)}</span>
                  </div>
                  <button type="button" className="icon-btn" onClick={() => openEdit(prompt)} aria-label={'Edit ' + prompt.title}><Pencil size={15} /></button>
                  <button type="button" className="icon-btn" onClick={() => void remove(prompt)} aria-label={'Delete ' + prompt.title}><Trash2 size={15} /></button>
                </div>
              );
            })}
          </div>
        )}
      </section>
      <Modal open={editing !== null} onOpenChange={(open) => { if (!open) setEditing(null); }} title={editing === 'new' ? 'New prompt' : 'Edit prompt'} description="Use {{name}} where the prompt should ask for a value." size="lg"
        footer={<div className="modal-actions-right"><button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button><button type="button" className="btn btn-primary" onClick={() => void save()} disabled={!title.trim() || !body.trim()}>Save prompt</button></div>}
      >
        <div className="form-grid">
          <label className="field field-wide"><span>Title</span><input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Review a contract" /></label>
          <label className="field field-wide"><span>Prompt</span><textarea rows={12} value={body} onChange={(event) => setBody(event.target.value)} placeholder="Review this {{document_type}} for risks. Focus on {{focus}}." /></label>
        </div>
      </Modal>
    </>
  );
}
