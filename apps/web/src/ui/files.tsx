import { Paperclip, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { download, fetchBlob, type Row } from '../lib/api.ts';
import { size } from '../lib/format.ts';
import { useAct, useSchool } from '../lib/session.tsx';
import { Mark } from './kit.tsx';
import { toast } from './feedback.tsx';

export function PrivateImage({ url, alt, className }: { url: string; alt: string; className?: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { let live = true, made = ''; fetchBlob(url).then((b) => { if (live) { made = URL.createObjectURL(b); setSrc(made); } }, () => {}); return () => { live = false; if (made) URL.revokeObjectURL(made); }; }, [url]);
  return src ? <img src={src} alt={alt} className={className} /> : null;
}
export const SchoolLogo = ({ school }: { school: Row }) => school.logo_file_id ? <PrivateImage url={`/api/v1/schools/${school.id}/files/${school.logo_file_id}/content`} alt="" /> : <Mark />;

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.mp3,.m4a,.mp4,.zip';
export function UploadButton({ scope, scopeId, label = 'Attach a file', accept = ACCEPT, onDone, before }: { scope: string; scopeId: string | null; label?: string; accept?: string; onDone?: () => void; before?: () => Promise<string | undefined> }) {
  const { send } = useAct(), input = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false);
  return <><input ref={input} type="file" accept={accept} className="sr" tabIndex={-1} aria-label={label} onChange={async (e) => {
    const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
    setBusy(true);
    try { const id = scopeId ?? await before?.(); if (!id) return; const body = new FormData(); body.append('file', f); await send('POST', `/files?scope=${scope}&scope_id=${id}`, body, `${f.name} attached`); onDone?.(); } catch (x) { toast((x as Error).message, 'bad'); } finally { setBusy(false); }
  }} /><button type="button" className="btn sm" disabled={busy} onClick={() => input.current?.click()}><Paperclip size={16} aria-hidden />{busy ? 'Uploading…' : label}</button></>;
}
export function FileList({ files, canRemove }: { files: Row[]; canRemove?: boolean }) {
  const { base } = useSchool(), { tap } = useAct();
  if (!files?.length) return null;
  return <ul className="stack tight">{files.map((f) => <li key={f.id} className="row"><button type="button" className="btn sm" onClick={() => download(`${base}/files/${f.id}/content`, f.name).catch((e) => toast(e.message, 'bad'))}><Paperclip size={15} aria-hidden />{f.name}</button><span className="muted small">{size(f.size)}</span>{canRemove && <button type="button" className="iconbtn" aria-label={`Remove ${f.name}`} onClick={() => { void tap('DELETE', `/files/${f.id}`, undefined, 'File removed'); }}><Trash2 size={17} /></button>}</li>)}</ul>;
}
