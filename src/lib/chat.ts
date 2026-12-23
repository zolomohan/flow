import { useSyncExternalStore } from 'react';
import { listen } from '@tauri-apps/api/event';
import { api, isDesktop } from './api';
import { isClaudeModel, type ClaudeModel } from './models';
import type {
  AiChatProgress, AiChatReply, AiPendingChange, AiReadProgress, ChatSummary, Transaction,
} from './types';

/**
 * The conversation on the Ask screen. It lives here rather than in the
 * screen, so walking off to look at a transaction and coming back finds it
 * where it was — and an answer still on its way keeps arriving meanwhile.
 *
 * `messages` is the Claude API's own transcript, thinking and tool calls
 * included. It goes back to Rust whole with every question, unchanged, and
 * the screen reads what it shows out of it. Nothing of it is written to
 * disk: closing the app ends the conversation.
 *
 * When Claude asks to change the book, the reply comes back with the
 * changes `pending` and the transcript ending on Claude's turn. Each one is
 * applied or declined here, and once all of them have an answer the
 * conversation is sent back with those answers to carry on.
 *
 * Every conversation is saved to the book after each reply, pending changes
 * and all, so it can be opened again from the list beside it.
 */

/** How attached statements are written into a question: this line, then
 *  one `- /path` line per file. Rust reads the same marker. */
export const ATTACHED = 'Attached statement files:';

/** How transactions picked in the ledger are written into a question: this
 *  line with the count, then one line per transaction, its id first. */
export const SELECTED = 'Selected transactions:';
/** How a capture waiting in the Inbox is handed to a chat to review it
 *  together: this line, then what Claude read. Never drawn as the question. */
export const REVIEWING = 'Capture to review:';
/** Past this many, the rest go by id alone, so a whole year picked at once
 *  doesn't fill the question. */
const SELECTED_IN_FULL = 300;

/** Transactions brought over from the ledger, waiting in the composer. */
export interface Selection {
  count: number;
  /** The block that goes into the question, marker line and all. */
  text: string;
}

/** The tools that change the book, as against the ones that read it. */
const WRITE_TOOLS = new Set([
  'add_transaction',
  'edit_transaction',
  'update_transactions',
  'delete_transactions',
  'add_category',
  'label_transactions',
  'import_statement',
  'describe_transactions',
  'debts',
  'labels',
  'folders',
  'categories',
  'accounts',
  'plans',
  'templates',
  'investments',
  'captures',
  'mark_reviewed',
]);

export const isWriteTool = (tool: string) => WRITE_TOOLS.has(tool);

/** One lookup Claude made while answering. */
export interface Lookup {
  tool: string;
  input?: unknown;
  rows?: number;
  error?: string;
  done: boolean;
  /** Transactions found so far, while a statement is being read. */
  found?: number;
}

/** A change Claude made, or was told not to. */
export interface Change {
  tool: string;
  title: string;
  status: 'applied' | 'declined' | 'failed';
  error?: string;
}

/** What an answer is made of, in the order it was written. */
export type Part =
  | { kind: 'text'; text: string }
  | ({ kind: 'lookup' } & Lookup)
  | ({ kind: 'change' } & Change);

/** One exchange as the screen draws it. */
export interface Turn {
  question: string;
  /** Statements attached to the question, by path. */
  files: string[];
  /** How many ledger transactions came with it. */
  selected: number;
  answer: Part[];
}

interface State {
  /** The conversation open now; null until its first question. */
  chatId: string | null;
  title: string;
  /** Kept in the saved list. A new chat isn't until the user saves it; one
   *  opened from the list is, and stays in step after every reply. */
  saved: boolean;
  /** Every saved conversation, latest first. */
  chats: ChatSummary[];
  /** Statements waiting in the composer for the next question. */
  files: string[];
  /** Ledger transactions waiting in the composer, and those being asked about. */
  selection: Selection | null;
  askingSelection: Selection | null;
  messages: unknown[];
  /** The answer streaming in, while one is. */
  live: Part[] | null;
  run: string | null;
  /** The question being answered, until it is, and what came with it. */
  asking: string | null;
  askingFiles: string[];
  /** Changes waiting on the user, and what they have said so far. */
  pending: AiPendingChange[];
  decisions: Record<string, boolean>;
  error: string | null;
  /** A question handed back to the composer after a failed or stopped run. */
  returned: string | null;
}

type LookupPart = Part & { kind: 'lookup' };

/** What each change was called on its card, so a declined one, which has no
 *  result of its own to name it, still reads as what it was. */
const titles = new Map<string, string>();

/** Every chat that may be waiting on a run, so one listener can serve all. */
const sessions = new Set<{
  onProgress: (p: AiChatProgress) => void;
  onRead: (p: AiReadProgress) => void;
  onAuto: () => void;
}>();

// ------------------------------------------------------------- auto mode
//
// With auto mode on, every change Claude proposes is applied as it comes,
// without its card waiting for Apply. It holds for every chat, Ask's and the
// ledger's, and is remembered on this Mac. ⇧Tab turns it on and off.

const AUTO_KEY = 'flow.ask.auto';
let auto = (() => {
  try {
    return localStorage.getItem(AUTO_KEY) === '1';
  } catch {
    return false;
  }
})();
const autoSubscribers = new Set<() => void>();

export function setAutoMode(on: boolean) {
  if (on === auto) return;
  auto = on;
  try {
    localStorage.setItem(AUTO_KEY, on ? '1' : '0');
  } catch {
    /* remembered for this visit only */
  }
  autoSubscribers.forEach((f) => f());
  sessions.forEach((s) => s.onAuto());
}

export const toggleAutoMode = () => setAutoMode(!auto);

export function useAutoMode(): boolean {
  return useSyncExternalStore(
    (f) => {
      autoSubscribers.add(f);
      return () => autoSubscribers.delete(f);
    },
    () => auto,
  );
}

/** ⇧Tab, the key that turns auto mode on and off. */
export const isAutoKey = (e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }) =>
  e.key === 'Tab' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey;

// ----------------------------------------------------------------- model
//
// Which Claude answers, picked in the composer. Like auto mode it holds for
// every chat and is remembered on this device; a chat can change it between
// questions and carries on from where it was.

const MODEL_KEY = 'flow.ask.model';
let model: ClaudeModel = (() => {
  try {
    const kept = localStorage.getItem(MODEL_KEY);
    return isClaudeModel(kept) ? kept : 'opus';
  } catch {
    return 'opus';
  }
})();
const modelSubscribers = new Set<() => void>();

export function setChatModel(next: ClaudeModel) {
  if (next === model) return;
  model = next;
  try {
    localStorage.setItem(MODEL_KEY, next);
  } catch {
    /* remembered for this visit only */
  }
  modelSubscribers.forEach((f) => f());
}

export function useChatModel(): ClaudeModel {
  return useSyncExternalStore(
    (f) => {
      modelSubscribers.add(f);
      return () => modelSubscribers.delete(f);
    },
    () => model,
  );
}

let listening = false;
function startListening() {
  if (listening || !isDesktop) return;
  listening = true;
  void listen<AiChatProgress>('ai-chat-progress', (e) => sessions.forEach((s) => s.onProgress(e.payload)));
  void listen<AiReadProgress>('ai-read-progress', (e) => sessions.forEach((s) => s.onRead(e.payload)));
}

function findLast<T>(list: T[], test: (x: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i--) if (test(list[i])) return i;
  return -1;
}

/**
 * One conversation and what it is doing. The main chat (Ask on the Mac, quick
 * chat on the phone) is saved after every reply once it is kept; one made
 * with `save` false is never written anywhere and goes when it is closed.
 */
export function createChat(save: boolean) {
  let state: State = {
    chatId: null,
    title: '',
    saved: false,
    chats: [],
    files: [],
    askingFiles: [],
    selection: null,
    askingSelection: null,
    messages: [],
    live: null,
    run: null,
    asking: null,
    pending: [],
    decisions: {},
    error: null,
    returned: null,
  };
  const subscribers = new Set<() => void>();

  function set(next: Partial<State>) {
    state = { ...state, ...next };
    subscribers.forEach((f) => f());
  }

    function onProgress(p: AiChatProgress) {
      if (p.run !== state.run || state.live === null) return;
      const live = [...state.live];
      const last = live[live.length - 1];
      if (p.kind === 'text' && p.text) {
        if (last?.kind === 'text') live[live.length - 1] = { ...last, text: last.text + p.text };
        else live.push({ kind: 'text', text: p.text });
      } else if (p.kind === 'tool' && p.tool) {
        // A change shows once it has been answered, not while it is asked for.
        if (isWriteTool(p.tool)) return;
        // Announced twice: once as it starts, and again with its input.
        const open = findLast(live, (x) => x.kind === 'lookup' && !x.done && x.tool === p.tool && x.input === undefined);
        if (p.input !== undefined && open !== -1) {
          live[open] = { ...(live[open] as LookupPart), input: p.input };
        } else {
          live.push({ kind: 'lookup', tool: p.tool, input: p.input, done: false });
        }
      } else if (p.kind === 'tool_done' && p.tool) {
        if (isWriteTool(p.tool)) return;
        const i = live.findIndex((x) => x.kind === 'lookup' && !x.done && x.tool === p.tool);
        if (i !== -1) live[i] = { ...(live[i] as LookupPart), done: true, rows: p.rows, error: p.error };
      } else {
        return;
      }
      set({ live });
    }

    function onRead(p: AiReadProgress) {
      if (p.run !== state.run || state.live === null) return;
      const i = findLast(state.live, (x) => x.kind === 'lookup' && !x.done && x.tool === 'read_statement');
      if (i === -1) return;
      const live = [...state.live];
      live[i] = { ...(live[i] as LookupPart), found: p.found };
      set({ live });
    }


  /** Sends `messages` and takes what comes back. On failure the transcript
   *  goes back to `fallback`, and `returned` to the composer. */
  async function send(
    messages: unknown[],
    fallback: unknown[],
    asking: string | null,
    decisions?: Record<string, boolean>,
  ) {
    const run = crypto.randomUUID();
    set({ run, live: [], asking, error: null, returned: null, pending: [], decisions: {} });
    let reply: AiChatReply;
    try {
      reply = await api.aiChat(run, messages, model, decisions);
    } catch (err) {
      if (state.run !== run) return;
      const message = err instanceof Error ? err.message : String(err);
      set({
        messages: fallback,
        live: null,
        run: null,
        asking: null,
        askingFiles: [],
        askingSelection: null,
        // What was attached goes back with the question.
        files: asking !== null ? state.askingFiles : state.files,
        selection: asking !== null ? state.askingSelection : state.selection,
        error: message === 'Stopped.' ? null : message,
        returned: asking,
      });
      return;
    }
    if (state.run !== run) return;
    for (const p of reply.pending) titles.set(p.id, p.title);
    // In auto mode the changes go straight in, as though applied by hand.
    if (auto && reply.pending.length > 0) {
      set({ messages: reply.messages, live: null, run: null, asking: null, askingFiles: [], askingSelection: null, pending: reply.pending, decisions: {} });
      await resume(Object.fromEntries(reply.pending.map((p) => [p.id, true])));
      return;
    }
    set({
      messages: reply.messages,
      live: null,
      run: null,
      asking: null,
      askingFiles: [],
      askingSelection: null,
      pending: reply.pending,
      decisions: {},
    });
    await persist();
  }

  /** Saves the open conversation, and refreshes the list it appears in. */
  async function persist() {
    if (!save || !state.saved) return;
    if (!state.chatId || state.messages.length === 0) return;
    try {
      await api.chatSave(state.chatId, state.title, state.messages, state.pending);
      await refreshChats();
    } catch (err) {
      set({ error: `The chat couldn't be saved: ${err instanceof Error ? err.message : String(err)}` });
    }
  }

  async function refreshChats() {
    if (!save) return;
    try {
      set({ chats: await api.chatList() });
    } catch {
      /* the list stays as it was */
    }
  }

  /** Opens a saved conversation where it was left. */
  async function openChat(id: string) {
    if (state.run || id === state.chatId) return;
    try {
      const chat = await api.chatLoad(id);
      for (const p of chat.pending) titles.set(p.id, p.title);
      set({
        chatId: chat.id,
        title: chat.title,
        saved: true,
        messages: chat.messages,
        pending: chat.pending,
        decisions: {},
        live: null,
        asking: null,
        askingFiles: [],
        error: null,
        returned: null,
      });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      void refreshChats();
    }
  }

  async function renameChat(id: string, title: string) {
    const name = title.replace(/\s+/g, ' ').trim();
    if (!name) return;
    if (id === state.chatId) set({ title: name });
    if (id === state.chatId && !state.saved) return;
    await api.chatRename(id, name);
    await refreshChats();
  }

  /** Keeps the open conversation: it joins the list and is saved from now on. */
  async function saveChat() {
    if (!save || state.saved || !state.chatId || state.messages.length === 0) return;
    set({ saved: true });
    await persist();
    if (state.error) set({ saved: false });
  }

  /** Lets the open conversation go from the list; it stays on screen. */
  async function unsaveChat() {
    if (!state.saved || !state.chatId) return;
    await api.chatDelete(state.chatId);
    set({ saved: false });
    await refreshChats();
  }

  async function deleteChat(id: string) {
    await api.chatDelete(id);
    if (id === state.chatId) newChat();
    await refreshChats();
  }

  function attach(paths: string[]) {
    const have = new Set(state.files);
    const added = paths.filter((p) => !have.has(p));
    if (added.length) set({ files: [...state.files, ...added] });
  }

  function detach(path: string) {
    set({ files: state.files.filter((f) => f !== path) });
  }

  /**
   * Brings transactions picked in the ledger into a chat: a new one when
   * `chatId` is null, or a saved one, opened, so what was said there is the
   * context. They wait in the composer for the question about them.
   * `known` carries what the ledger had on screen; any id it didn't cover is
   * sent by id alone, for Claude to look up.
   */
  async function bringTransactions(ids: string[], known: Transaction[], chatId: string | null) {
    if (ids.length === 0) return;
    // An answer still coming in is let go: the ledger has moved on.
    if (state.run) newChat();
    if (chatId) {
      await openChat(chatId);
      if (state.chatId !== chatId) return;
    } else {
      newChat();
    }
    set({ selection: selectionOf(ids, known) });
  }

  function dropSelection() {
    set({ selection: null });
  }

  function selectionOf(ids: string[], known: Transaction[]): Selection {
    const byId = new Map(known.map((t) => [t.id, t]));
    const lines = ids.map((id, n) => {
      const t = byId.get(id);
      if (!t || n >= SELECTED_IN_FULL) return `- ${id}`;
      const amount = `₹${(t.amount / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
      const where = t.kind === 'transfer' ? `${t.accountName} → ${t.toAccountName ?? '?'}` : t.accountName;
      const filed = t.kind === 'transfer' ? 'transfer' : (t.categoryName ?? 'uncategorised');
      const parts = [id, t.occurredAt.slice(0, 10), t.merchant || '(no description)', `${t.kind} ${amount}`, where, filed];
      if (t.note) parts.push(`note: ${t.note}`);
      return `- ${parts.join(' · ')}`;
    });
    return { count: ids.length, text: `${SELECTED} ${ids.length}\n${lines.join('\n')}` };
  }

  /** `context` goes with the question to Claude without being drawn: a
   *  capture under review, marked with `REVIEWING`. */
  async function ask(question: string, context?: string) {
    const files = state.files;
    const selection = state.selection;
    const q =
      question.trim() ||
      (files.length > 0 ? 'Import this statement.' : selection ? 'What can you tell me about these?' : '');
    if (!q || state.run || state.pending.length > 0) return;
    const before = state.messages;
    const extra = [
      ...(context ? [{ type: 'text', text: context }] : []),
      ...(selection ? [{ type: 'text', text: selection.text }] : []),
      ...(files.length ? [{ type: 'text', text: `${ATTACHED}\n${files.map((f) => `- ${f}`).join('\n')}` }] : []),
    ];
    const content = extra.length === 0 ? q : [{ type: 'text', text: q }, ...extra];
    if (!state.chatId) {
      set({ chatId: crypto.randomUUID(), title: q.replace(/\s+/g, ' ').slice(0, 80) });
    }
    set({ files: [], askingFiles: files, selection: null, askingSelection: selection });
    // The question goes back in the composer if this fails: nothing about it
    // reached the transcript, so asking again is asking it fresh.
    await send([...before, { role: 'user', content }], before, q);
  }

  /** Records the answer to one waiting change; the last answer sends them. */
  function decide(id: string, applied: boolean) {
    if (state.run || !state.pending.some((p) => p.id === id)) return;
    const decisions = { ...state.decisions, [id]: applied };
    set({ decisions });
    if (state.pending.every((p) => p.id in decisions)) void resume(decisions);
  }

  /** Answers every waiting change the same way at once. */
  function decideAll(applied: boolean) {
    if (state.run || state.pending.length === 0) return;
    const decisions = Object.fromEntries(state.pending.map((p) => [p.id, applied]));
    void resume(decisions);
  }

  async function resume(decisions: Record<string, boolean>) {
    const pending = state.pending;
    const messages = state.messages;
    await send(messages, messages, null, decisions);
    // A failed resume leaves the changes waiting, so they can be answered again.
    if (state.error && state.messages === messages && state.pending.length === 0) {
      set({ pending, decisions: {} });
    }
    // A stop or failure still leaves the transcript where it was; keep the
    // saved copy in step with what is on screen.
    if (state.messages === messages) await persist();
  }

  function stop() {
    if (state.run) void api.aiChatStop(state.run).catch(() => {});
  }

  function newChat() {
    if (state.run) stop();
    set({
      chatId: null,
      title: '',
      saved: false,
      files: [],
      askingFiles: [],
      selection: null,
      askingSelection: null,
      messages: [],
      live: null,
      run: null,
      asking: null,
      pending: [],
      decisions: {},
      error: null,
      returned: null,
    });
  }

  /** Puts words in the box, as a question that came back does: what was
   *  typed in the share sheet, for you to send or change. */
  function prefill(text: string) {
    set({ returned: text });
  }

  function takeReturned(): string | null {
    const q = state.returned;
    if (q !== null) set({ returned: null });
    return q;
  }

  function use() {
    startListening();
    return useSyncExternalStore(
      (f) => {
        subscribers.add(f);
        return () => subscribers.delete(f);
      },
      () => state,
    );
  }

  /** Auto mode turned on with changes waiting applies them. */
  function onAuto() {
    if (auto && !state.run && state.pending.length > 0 && Object.keys(state.decisions).length === 0) decideAll(true);
  }

  const session = { onProgress, onRead, onAuto };
  sessions.add(session);
  return {
    ask, attach, detach, decide, decideAll, stop, newChat, takeReturned, prefill, use,
    openChat, renameChat, deleteChat, refreshChats, bringTransactions, dropSelection, saveChat, unsaveChat,
    /** Hands transactions to this chat without opening or resetting it. */
    select: (ids: string[], known: Transaction[]) => set({ selection: selectionOf(ids, known) }),
    /** Stops listening, for a chat that is closed for good. */
    dispose: () => {
      stop();
      sessions.delete(session);
    },
  };
}

export type ChatSession = ReturnType<typeof createChat>;

/** Ask's own conversation, kept across visits to the screen. */
const main = createChat(true);
export const {
  ask, attach, detach, decide, decideAll, stop, newChat, takeReturned, prefill,
  openChat, renameChat, deleteChat, refreshChats, bringTransactions, dropSelection, saveChat, unsaveChat,
} = main;
export const useChat = main.use;
/** The same conversation as a session, for the phone's quick chat, which is
 *  this chat drawn as a panel rather than a page. */
export const mainChat = main;

// ------------------------------------------------------------ reading it

type Block = { type: string; [k: string]: unknown };
type Message = { role: string; content: string | Block[] };
type Result = { rows?: number; error?: string; done?: string; declined?: boolean };

/** The transcript as exchanges: each question, and the text, lookups and
 *  changes of everything Claude did to answer it. Thinking stays out of
 *  sight, and so do changes still waiting on an answer. */
export function turns(messages: unknown[]): Turn[] {
  const out: Turn[] = [];
  // Results arrive in the message after the call; matched by id.
  const results = new Map<string, Result>();
  for (const m of messages as Message[]) {
    if (m.role !== 'user' || typeof m.content === 'string') continue;
    for (const b of m.content) {
      if (b.type !== 'tool_result') continue;
      const id = String(b.tool_use_id);
      const content = String(b.content);
      if (b.is_error) {
        results.set(id, { error: content });
      } else if (content.startsWith('Declined by the user')) {
        results.set(id, { declined: true });
      } else {
        try {
          const v = JSON.parse(content);
          results.set(id, {
            rows:
              typeof v?.row_count === 'number'
                ? v.row_count
                : typeof v?.rows_found === 'number'
                  ? v.rows_found
                  : Array.isArray(v)
                    ? v.length
                    : undefined,
            done: typeof v?.done === 'string' ? v.done : undefined,
          });
        } catch {
          results.set(id, {});
        }
      }
    }
  }

  for (const m of messages as Message[]) {
    if (m.role === 'user') {
      const texts =
        typeof m.content === 'string'
          ? [m.content]
          : m.content.filter((b) => b.type === 'text').map((b) => String(b.text));
      const files = texts
        .filter((t) => t.startsWith(ATTACHED))
        .flatMap((t) => t.split('\n').slice(1))
        .map((l) => l.replace(/^\s*-\s*/, '').trim())
        .filter(Boolean);
      const marked = texts.find((t) => t.startsWith(SELECTED));
      const selected = marked ? Number(marked.slice(SELECTED.length).split('\n')[0]) || 0 : 0;
      const text = texts
        .filter((t) => !t.startsWith(ATTACHED) && !t.startsWith(SELECTED) && !t.startsWith(REVIEWING))
        .join('\n');
      if (text || files.length || selected) out.push({ question: text, files, selected, answer: [] });
      continue;
    }
    const turn = out[out.length - 1];
    if (!turn || typeof m.content === 'string') continue;
    for (const b of m.content) {
      if (b.type === 'text' && b.text) {
        turn.answer.push({ kind: 'text', text: String(b.text) });
      } else if (b.type === 'tool_use') {
        const tool = String(b.name);
        const r = results.get(String(b.id));
        if (isWriteTool(tool)) {
          if (!r) continue;
          turn.answer.push({
            kind: 'change',
            tool,
            title: r.done ?? titles.get(String(b.id)) ?? changeName(tool),
            status: r.declined ? 'declined' : r.error ? 'failed' : 'applied',
            error: r.error,
          });
        } else {
          turn.answer.push({ kind: 'lookup', tool, input: b.input, done: true, rows: r?.rows, error: r?.error });
        }
      }
    }
  }
  return out;
}

function changeName(tool: string): string {
  switch (tool) {
    case 'add_transaction': return 'Add a transaction';
    case 'edit_transaction': return 'Edit a transaction';
    case 'update_transactions': return 'Change transactions';
    case 'delete_transactions': return 'Delete transactions';
    case 'add_category': return 'Add a category';
    case 'label_transactions': return 'Label transactions';
    case 'import_statement': return 'Import a statement';
    case 'debts': return 'Change a debt';
    case 'labels': return 'Change labels';
    case 'folders': return 'Change folders';
    case 'categories': return 'Change categories';
    case 'accounts': return 'Change an account';
    case 'plans': return 'Change a planned payment';
    case 'templates': return 'Change a template';
    case 'investments': return 'Change an investment';
    case 'captures': return 'File a Siri capture';
    case 'mark_reviewed': return 'Mark reviewed';
    default: return tool;
  }
}
