import { useState } from 'react';
import { Icon } from './Icon';
import { Empty } from './ui';
import { refreshChats, renameChat } from '../lib/chat';
import type { ChatSummary } from '../lib/types';

/**
 * The kept chats, latest first: each a row that opens it, with rename and
 * delete beside it. Ask's dropdown and its phone sheet, and the quick chat's
 * title once it fills the screen, all draw this one list.
 */
export function ChatList({
  chats, activeId, busy, big, onOpen, onDelete,
}: {
  chats: ChatSummary[];
  activeId: string | null;
  busy: boolean;
  /** In a sheet of its own on the phone: an empty state with art. */
  big?: boolean;
  onOpen: (id: string) => void;
  /** Asks first; the caller holds the question. */
  onDelete: (id: string) => void;
}) {
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);

  const saveRename = async () => {
    const r = renaming;
    setRenaming(null);
    if (!r) return;
    const was = chats.find((c) => c.id === r.id)?.title;
    if (!r.title.trim() || r.title.trim() === was) return;
    try {
      await renameChat(r.id, r.title);
    } catch {
      void refreshChats();
    }
  };

  return (
    <div className="ask-chats-list">
      {chats.length === 0 && (big
        ? <Empty art="inbox" title="No saved chats" body="Chats you save are kept here." />
        : <p className="ask-chats-none">Chats you save are kept here.</p>)}
      {chats.map((c) => (
        <div key={c.id} className={`ask-chat-item ${c.id === activeId ? 'is-active' : ''}`}>
          {renaming?.id === c.id ? (
            <input
              className="ask-chat-rename"
              value={renaming.title}
              maxLength={120}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setRenaming({ id: c.id, title: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveRename();
                else if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); }
              }}
              onBlur={() => void saveRename()}
              aria-label="Chat name"
            />
          ) : (
            <button className="ask-chat-open" onClick={() => onOpen(c.id)} disabled={busy} title={c.title}>
              <span className="ask-chat-title">{c.title}</span>
              <span className="ask-chat-when">{chatWhen(c.updatedAt)}</span>
            </button>
          )}
          <button
            className="ask-chat-delete is-rename"
            onClick={() => setRenaming({ id: c.id, title: c.title })}
            aria-label="Rename chat"
            title="Rename chat"
          >
            <Icon name="pencil" size={14} />
          </button>
          <button
            className="ask-chat-delete"
            onClick={() => onDelete(c.id)}
            disabled={busy && c.id === activeId}
            aria-label="Delete chat"
            title="Delete chat"
          >
            <Icon name="trash-2" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** When a chat was last touched, the way the list wants it: a time today,
 *  a day this week, a date otherwise. */
export function chatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const days = Math.floor((now.getTime() - d.getTime()) / 86_400_000);
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}
