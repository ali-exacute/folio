import { useEffect, useState } from 'react';
import { FileText, Image as ImageIcon } from 'lucide-react';
import type { Attachment } from '../types';
import { getAttachment } from '../lib/storage/db';
import { formatBytes } from '../lib/format';

const urlCache = new Map<string, string>();

export function useAttachment(id: string): { attachment: Attachment | null | undefined; url: string | undefined } {
  const [attachment, setAttachment] = useState<Attachment | null | undefined>(undefined);
  const [url, setUrl] = useState<string | undefined>(urlCache.get(id));
  useEffect(() => {
    let alive = true;
    if (urlCache.has(id)) {
      setUrl(urlCache.get(id));
    }
    void getAttachment(id).then((found) => {
      if (!alive) return;
      setAttachment(found || null);
      if (found?.kind === 'image' && !urlCache.has(id)) {
        const next = URL.createObjectURL(found.blob);
        urlCache.set(id, next);
        setUrl(next);
      }
    });
    return () => { alive = false; };
  }, [id]);
  return { attachment, url };
}

export function AttachmentView({ id }: { id: string }) {
  const { attachment, url } = useAttachment(id);
  if (attachment === undefined) return <div className="attachment-loading">Loading attachment…</div>;
  if (attachment === null) return <div className="attachment-missing">Attachment unavailable</div>;
  if (attachment.kind === 'image') {
    return (
      <div className="attachment-image-wrap">
        {url ? <img className="attachment-image" src={url} alt={attachment.name || 'Attached image'} loading="lazy" /> : <div className="attachment-loading"><ImageIcon size={18} /> Loading image…</div>}
        <div className="attachment-image-meta"><ImageIcon size={13} /> {attachment.name} · {attachment.width && attachment.height ? attachment.width + ' × ' + attachment.height : formatBytes(attachment.size)}</div>
      </div>
    );
  }
  return (
    <div className="attachment-file" title={attachment.name}>
      <FileText size={15} />
      <span className="attachment-file-name">{attachment.name}</span>
      <span className="attachment-file-size">{formatBytes(attachment.size)}</span>
    </div>
  );
}

export function AttachmentList({ ids }: { ids: string[] }) {
  if (!ids.length) return null;
  return (
    <div className="attachments">
      {ids.map((id) => <AttachmentView key={id} id={id} />)}
    </div>
  );
}
