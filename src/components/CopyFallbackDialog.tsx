import { useEffect, useRef, useState } from 'react';
import { Copy } from 'lucide-react';
import { Modal } from './Modal';
import { copyText } from '../lib/ui/clipboard';

export function CopyFallbackDialog() {
  const [text, setText] = useState<string | null>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const handler = (event: Event) => setText(String((event as CustomEvent<string>).detail || ''));
    window.addEventListener('folio:copy-fallback', handler);
    return () => window.removeEventListener('folio:copy-fallback', handler);
  }, []);
  useEffect(() => {
    if (text !== null) {
      const timer = setTimeout(() => { areaRef.current?.focus(); areaRef.current?.select(); }, 80);
      return () => clearTimeout(timer);
    }
  }, [text]);
  return (
    <Modal open={text !== null} onOpenChange={(open) => { if (!open) setText(null); }} title="Copy this text" description="Clipboard access was blocked. The text is selected: press Ctrl+C or ⌘C." size="lg">
      <textarea ref={areaRef} className="fallback-textarea" readOnly value={text || ''} rows={12} aria-label="Text to copy" />
      <div className="fallback-actions">
        <button type="button" className="btn btn-primary" onClick={() => { if (text !== null) void copyText(text); }}>
          <Copy size={15} /> Try copy again
        </button>
      </div>
    </Modal>
  );
}
