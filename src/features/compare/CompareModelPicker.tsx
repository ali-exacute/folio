import { useEffect, useMemo, useState } from 'react';
import { GitCompare, X } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { useApp } from '../../store/app';

export function CompareModelPicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const models = useApp((state) => state.models);
  const modelCache = useApp((state) => state.modelCache);
  const connections = useApp((state) => state.connections);
  const compareMode = useApp((state) => state.compareMode);
  const setCompareMode = useApp((state) => state.setCompareMode);
  const openModelPicker = useApp((state) => state.openModelPicker);
  const pushToast = useApp((state) => state.pushToast);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (open) { setSelected(compareMode.modelKeys); setError(''); }
  }, [open, compareMode.modelKeys]);

  const groups = useMemo(() => connections.map((connection) => {
    const cached = modelCache[connection.id] || [];
    const profileModels = Object.values(models).filter((model) => model.connectionId === connection.id);
    const seen = new Set<string>();
    const merged = [...cached.map((model) => ({ key: connection.id + '::' + model.id, modelId: model.id, vision: model.vision, reasoning: model.reasoning, tools: model.tools })), ...profileModels.map((model) => ({ key: model.key, modelId: model.modelId, vision: model.vision, reasoning: model.reasoning, tools: model.tools }))];
    const unique = merged.filter((model) => { if (seen.has(model.key)) return false; seen.add(model.key); return true; });
    return { connection, models: unique };
  }).filter((group) => group.models.length > 0), [connections, models, modelCache]);

  const toggle = (key: string) => {
    setError('');
    if (selected.includes(key)) setSelected(selected.filter((item) => item !== key));
    else if (selected.length >= 3) { setError('Compare up to three models at a time.'); }
    else setSelected([...selected, key]);
  };

  const save = () => {
    if (selected.length < 2) { setError('Pick at least two models to compare.'); return; }
    setCompareMode({ enabled: true, modelKeys: selected });
    onClose();
  };

  const off = () => {
    setCompareMode({ enabled: false, modelKeys: selected });
    onClose();
  };

  return (
    <Modal open={open} onOpenChange={(next) => { if (!next) onClose(); }} title="Compare models" description="One prompt goes to each selected model. Every reply is saved as a branch you can keep." size="md"
      footer={<div className="modal-actions"><button type="button" className="btn btn-danger-ghost" onClick={off}>Turn off compare</button><div className="modal-actions-right"><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" onClick={save} disabled={selected.length < 2}>Compare {selected.length || ''} model{selected.length === 1 ? '' : 's'}</button></div></div>}
    >
      {groups.length === 0 ? (
        <div className="empty-panel">
          <h3>No models yet</h3>
          <p>Connect an endpoint and choose at least two models first.</p>
          <button type="button" className="btn btn-primary" onClick={() => { onClose(); openModelPicker(); }}>Choose models</button>
        </div>
      ) : (
        <div className="compare-picker">
          {groups.map((group) => (
            <section key={group.connection.id} className="compare-group">
              <h3>{group.connection.name}</h3>
              {group.models.map((model) => {
                const checked = selected.includes(model.key);
                return (
                  <button key={model.key} type="button" className={'compare-row' + (checked ? ' is-selected' : '')} onClick={() => toggle(model.key)} aria-pressed={checked}>
                    <span className={'compare-check' + (checked ? ' is-on' : '')}>{checked ? '✓' : ''}</span>
                    <span className="compare-model-id">{model.modelId}</span>
                    {model.vision ? <span className="compare-tag">vision</span> : null}
                    {model.reasoning ? <span className="compare-tag">reasoning</span> : null}
                    {model.tools ? <span className="compare-tag">tools</span> : null}
                  </button>
                );
              })}
            </section>
          ))}
        </div>
      )}
      {error ? <div className="inline-error" role="alert">{error}</div> : null}
      <p className="muted-line">Each selected model receives the prompt, references, and active branch. This can multiply token usage by the number of models.</p>
    </Modal>
  );
}
