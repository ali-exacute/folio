import { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { applyPwaUpdate, usePwaState } from '../lib/pwa';

export function PwaNotice() {
  const pwa = usePwaState();
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => { setDismissed(false); }, [pwa.waiting]);
  if (!pwa.updateAvailable || !pwa.waiting || dismissed) return null;
  return (
    <div className="pwa-notice" role="status">
      <RefreshCw size={16} />
      <span>A new version of Folio is ready. Reload when you are ready to switch.</span>
      <button type="button" className="btn btn-small btn-primary" onClick={applyPwaUpdate}>Reload to update</button>
      <button type="button" className="icon-btn" onClick={() => setDismissed(true)} aria-label="Dismiss update notice"><X size={14} /></button>
    </div>
  );
}
