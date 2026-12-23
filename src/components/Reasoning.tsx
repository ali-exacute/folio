import { useEffect, useId, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';

export function ReasoningPanel({ reasoning, streaming, hasText }: { reasoning?: string; streaming: boolean; hasText: boolean }) {
  const trimmed = reasoning?.trim();
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyId = useId();
  const thinking = streaming && !hasText;
  const open = userOpen ?? thinking;

  useEffect(() => {
    if (!open || !thinking) return;
    const body = bodyRef.current;
    if (body) body.scrollTop = body.scrollHeight;
  }, [reasoning, open, thinking]);

  if (!trimmed) return null;

  return (
    <div className={'reasoning' + (open ? ' is-open' : '') + (thinking ? ' is-thinking' : '')}>
      <button type="button" className="reasoning-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setUserOpen(!open)}>
        <ChevronRight size={14} className="reasoning-chevron" aria-hidden="true" />
        <span>{thinking ? 'Thinking' : 'Reasoning'}</span>
        {thinking ? <span className="thinking-dots" aria-hidden="true"><i /><i /><i /></span> : null}
        <span className="reasoning-count">{trimmed.length.toLocaleString()} characters</span>
      </button>
      <div id={bodyId} className="reasoning-body" ref={bodyRef} hidden={!open}>
        {reasoning}
        {streaming ? <span className="reasoning-caret" aria-hidden="true" /> : null}
      </div>
    </div>
  );
}
