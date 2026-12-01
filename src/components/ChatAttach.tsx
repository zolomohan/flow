import { open as pickFiles } from '@tauri-apps/plugin-dialog';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Icon } from './Icon';
import { nativePickAttachments, onIOS } from '../lib/nativeTabs';
import type { ChatSession } from '../lib/chat';

/** What Claude can read in a chat: statements, receipts and exports. Kept the
 *  same as Ask's list. */
export const CHAT_FILE_EXTENSIONS = [
  'pdf', 'csv', 'tsv', 'txt', 'xls', 'xlsx', 'xlsm', 'ods', 'png', 'jpg', 'jpeg', 'webp', 'gif',
  'json', 'jsonl', 'ndjson', 'html', 'htm', 'xml', 'md',
];

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** The paperclip: picks files and attaches them to the next question. */
export function AttachButton({
  chat, disabled, onPicked,
}: {
  chat: ChatSession;
  disabled?: boolean;
  /** After a pick, so the box can take focus back. */
  onPicked?: () => void;
}) {
  const browse = async (e?: { currentTarget: HTMLElement }) => {
    // On the iPhone: Camera, Photos or Files, the way iOS offers them.
    if (onIOS) {
      const r = e?.currentTarget.getBoundingClientRect();
      const paths = await nativePickAttachments(
        r ? { x: r.left, y: r.top, width: r.width, height: r.height } : undefined,
      );
      if (paths.length) {
        chat.attach(paths);
        onPicked?.();
      }
      return;
    }
    const picked = await pickFiles({
      title: 'Which files should Claude read?',
      multiple: true,
      directory: false,
      filters: [{ name: 'Receipts, statements and exports', extensions: CHAT_FILE_EXTENSIONS }],
    });
    if (!picked) return;
    chat.attach(Array.isArray(picked) ? picked : [picked]);
    onPicked?.();
  };
  return (
    <button
      type="button"
      className="ask-clip"
      onClick={browse}
      disabled={disabled}
      aria-label="Attach a file"
      title="Attach a receipt, statement or export"
    >
      <Icon name="paperclip" size={16} />
    </button>
  );
}

const IMAGE = /\.(jpe?g|png|webp|gif|heic)$/i;
const isImage = (path: string) => IMAGE.test(path);
const extOf = (path: string) => (path.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toUpperCase();

/** Pictures read once and kept, so a chat scrolled back through doesn't read
 *  every photo again. */
const previews = new Map<string, Promise<string | null>>();
function usePreview(path: string) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!isImage(path)) return;
    let live = true;
    let p = previews.get(path);
    if (!p) {
      p = api.filePreview(path).catch(() => null);
      previews.set(path, p);
    }
    p.then((url) => live && setSrc(url));
    return () => {
      live = false;
    };
  }, [path]);
  return src;
}

/** One attachment, seen: a picture as itself, anything else as a tile with
 *  its kind and name. `big` is a sent one, in the conversation. */
export function AttachmentTile({
  path, onRemove, big,
}: { path: string; onRemove?: () => void; big?: boolean }) {
  const src = usePreview(path);
  const name = fileName(path);
  return (
    <span className={`att ${src ? 'is-image' : 'is-file'} ${big ? 'is-big' : ''}`} title={name}>
      {src ? (
        <img src={src} alt={name} draggable={false} />
      ) : (
        <>
          <span className="att-kind">
            <Icon name="file-text" size={18} />
          </span>
          <span className="att-text">
            <span className="att-name">{name}</span>
            <span className="att-ext">{extOf(path) || 'File'}</span>
          </span>
        </>
      )}
      {onRemove && (
        <button type="button" className="att-remove" onClick={onRemove} aria-label={`Remove ${name}`}>
          <Icon name="x" size={11} strokeWidth={2.8} />
        </button>
      )}
    </span>
  );
}

/** Attachments in a row: waiting in the composer (with ✕), or sent. */
export function AttachmentStrip({
  files, onRemove, big,
}: { files: string[]; onRemove?: (path: string) => void; big?: boolean }) {
  if (!files.length) return null;
  return (
    <div className={`att-strip ${big ? 'is-big' : ''}`}>
      {files.map((f) => (
        <AttachmentTile key={f} path={f} big={big} onRemove={onRemove ? () => onRemove(f) : undefined} />
      ))}
    </div>
  );
}

/** The files waiting to go with the next question, each with a ✕. */
export function AttachedFiles({ chat, files }: { chat: ChatSession; files: string[] }) {
  if (files.length === 0) return null;
  return (
    <div className="ask-attached chat-attached">
      <AttachmentStrip files={files} onRemove={(f) => chat.detach(f)} />
    </div>
  );
}

/** Auto mode, said where it matters: a strip over the composer while it is
 *  on, so it is never a guess whether a change will be asked about first. */
export function AutoStrip({ on, onOff }: { on: boolean; onOff: () => void }) {
  if (!on) return null;
  return (
    <div className="auto-strip" role="status">
      <span className="auto-strip-icon"><Icon name="zap" size={14} /></span>
      <span className="auto-strip-text">
        <strong>Auto mode</strong>
        <span>Changes are applied without asking</span>
      </span>
      <button type="button" className="auto-strip-off" onClick={onOff}>Turn off</button>
    </div>
  );
}
