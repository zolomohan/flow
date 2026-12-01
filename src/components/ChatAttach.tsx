import { open as pickFiles } from '@tauri-apps/plugin-dialog';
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

/** The files waiting to go with the next question, each with a ✕. */
export function AttachedFiles({ chat, files }: { chat: ChatSession; files: string[] }) {
  if (files.length === 0) return null;
  return (
    <div className="ask-attached chat-attached">
      {files.map((f) => (
        <span key={f} className="ask-file" title={f}>
          <Icon name="file-text" size={13} />
          {fileName(f)}
          <button type="button" onClick={() => chat.detach(f)} aria-label={`Remove ${fileName(f)}`}>
            <Icon name="x" size={12} strokeWidth={2.4} />
          </button>
        </span>
      ))}
    </div>
  );
}
