/**
 * What the phone's + opens: a chat with Claude for the errand at hand —
 * "450 on lunch at Toit", "how much on cabs this month" — rather than a form.
 *
 * It comes up as a panel over the bottom half, with the tab bar put away and
 * a Manual button for the times a form is quicker. Dragged up by its head it
 * takes the whole screen; dragged down
 * it goes back to half, and from half, away. Nothing of it is saved.
 */

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { animate, motion, useMotionValue, useTransform } from 'motion/react';
import { Icon } from './Icon';
import { Answer, PendingCard } from './ChatParts';
import { AttachButton, AttachedFiles } from './ChatAttach';
import { rideKeyboard } from '../lib/motion';
import { createChat, isAutoKey, toggleAutoMode, turns, useAutoMode, type ChatSession } from '../lib/chat';
import type { Transaction } from '../lib/types';
import { onGlassButton, onIOS, placeChatButton, removeGlassButton } from '../lib/nativeTabs';
import { safeAreaBottom, useNativeComposer } from '../lib/nativeField';

const SETTLE = { type: 'spring', stiffness: 380, damping: 38, mass: 0.8 } as const;

/* In and out, the slide is a Web Animation of a transform on a carrier the
   panel sits in, which WebKit runs on the compositor. As a spring stepped
   from JavaScript it needed the main thread on every frame, on exactly the
   frames the main thread was busiest: the chat mounting, the field taking
   focus, the keyboard coming up and the panel laid out again above it. */
const ARRIVE = { duration: 420, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
const LEAVE = { duration: 240, easing: 'cubic-bezier(0.32, 0, 0.67, 0)', fill: 'forwards' as const };

/** The half-open panel's height, as a share of the screen. */
const COMPACT = 0.52;

export function AddChat({
  onClose, onManual, onLeaving, about, onDone,
}: {
  /** Rows picked in the ledger, when it was opened to ask about them: the
   *  same panel as the +, about these, and with no form to fall back to. */
  about?: { ids: string[]; known: Transaction[] } | null;
  /** Called with what was changed, once a change about `about` has been
   *  applied and nothing more is asked: the panel then closes itself. */
  onDone?: (what: string) => void;
  /** Told the moment it starts to go, before the slide out has finished, so
   *  the tab bar can come back with it rather than after it. */
  onLeaving: () => void;
  onClose: () => void;
  /** The form instead: the panel closes and the manual sheet opens. */
  onManual: () => void;
}) {
  const session = useRef<ChatSession | null>(null);
  if (!session.current) {
    session.current = createChat(false);
    if (about) session.current.select(about.ids, about.known);
  }
  const chat = session.current;
  const state = chat.use();
  const auto = useAutoMode();
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);

  /* `p` is how far toward the whole screen the panel is: 0 half, 1 full.
     `drop` is how far below half it has been pulled on its way out.

     The panel is always the whole screen tall, and half open is the same
     panel slid down — `span` further, the distance between the two — so a
     drag moves it with a transform the compositor applies, rather than
     resizing it and laying the whole chat out again on every frame. What
     does change size is `room`, an empty strip under the composer as tall as
     the part slid off the bottom: it keeps the composer, and the end of the
     conversation, on screen at half. Only the box above it is laid out
     again, at its same width, which leaves the messages in it alone. */
  const p = useMotionValue(0);
  const drop = useMotionValue(0);
  const span = useMotionValue(0);
  const [full, setFull] = useState(false);
  const shade = useTransform(drop, [0, window.innerHeight * COMPACT], [1, 0]);
  const room = useTransform([p, span], ([p, s]: number[]) => (1 - p) * s);
  const panelY = useTransform([room, drop], ([r, d]: number[]) => r + d);
  // Above the panel's rounded top, the strip under the status bar fills in
  // as it arrives at full; the shadow it casts on the page goes as it does.
  const cast = useTransform(p, (v) => 1 - v);
  const panel = useRef<HTMLElement>(null);
  const carrier = useRef<HTMLDivElement>(null);
  const rideRef = useRef<HTMLDivElement>(null);
  const shadeRef = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);
  const body = useRef<HTMLDivElement>(null);

  /* The distance from full to half: the panel's height (the screen, less the
     keyboard when it is up), less half the screen, less the status bar strip
     the body starts below. Measured again whenever the keyboard moves it. */
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const measure = () => {
      const top = body.current?.offsetTop ?? 0;
      span.set(Math.max(0, el.clientHeight - window.innerHeight * COMPACT - top));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    /* The keyboard: the shell has already laid the page out for it
       (`--kb`, `App`), which made the panel shorter. Half open, that moves
       it up by as much — but only once `span` is measured again, which the
       observer would do a frame or more later, as a jump. So it is measured
       now, and the panel slides from where it was to there on the
       keyboard's timing, as a transform. */
    const onKeyboard = (e: Event) => {
      const { duration } = (e as CustomEvent<{ duration: number }>).detail;
      // Worked out here rather than read off `room`, which catches up with
      // `span` only on the next frame.
      const strip = () => (1 - p.get()) * span.get();
      const was = strip();
      measure();
      const ride = rideRef.current;
      if (ride) rideKeyboard(ride, was - strip(), duration);
    };
    window.addEventListener('native-keyboard', onKeyboard);
    return () => {
      watch.disconnect();
      window.removeEventListener('native-keyboard', onKeyboard);
    };
  }, [span]);

  // In from below, the way it goes out. Before the first paint, so it is
  // never seen sitting in place for a frame first.
  useLayoutEffect(() => {
    carrier.current?.animate(
      [{ transform: `translateY(${window.innerHeight * COMPACT + 40}px)` }, { transform: 'translateY(0px)' }],
      ARRIVE,
    );
    shadeRef.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'linear' });
  }, []);

  useEffect(() => {
    // With the field ready to type in.
    if (!onIOS) input.current?.focus({ preventScroll: true });
    return () => chat.dispose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat]);

  useEffect(() => {
    if (state.returned === null) return;
    const q = chat.takeReturned();
    if (q) setDraft(q);
  }, [state.returned, chat]);

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [draft]);

  const history = turns(state.messages);
  const busy = state.run !== null;
  const waiting = state.pending.length > 0;
  const started = history.length > 0 || state.asking !== null;

  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [state.live, state.messages, state.pending, state.asking]);

  // About picked rows, it is an errand: once the last exchange applied
  // something and nothing more is asked, it says so and goes.
  const last = history[history.length - 1];
  const applied = last?.answer.filter((x) => x.kind === 'change' && x.status === 'applied') ?? [];
  const finished = !!about && !busy && !waiting && !state.error && applied.length > 0;
  useEffect(() => {
    if (!finished) return;
    const what = applied.map((x) => (x.kind === 'change' ? x.title : '')).join(' · ');
    const t = window.setTimeout(() => {
      onDone?.(what);
      settle('close');
    }, 1400);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished]);
  const count = about?.ids.length ?? 0;

  const settle = (to: 'compact' | 'full' | 'close') => {
    if (to === 'close') {
      if (leaving.current) return;
      leaving.current = true;
      setGoing(true);
      onLeaving();
      /* Out on a short ease rather than the spring: a spring's last
         millimetres take as long as the rest of it, and nothing waits on
         them. From wherever it is — still arriving, or part way down under
         a finger — far enough that its top clears the bottom of the screen. */
      const box = carrier.current;
      if (!box) return onClose();
      const at = new DOMMatrix(getComputedStyle(box).transform).m42;
      const top = panel.current?.getBoundingClientRect().top ?? 0;
      const end = at + Math.max(0, window.innerHeight - top) + 24;
      for (const a of box.getAnimations()) a.cancel();
      const shadeEl = shadeRef.current;
      if (shadeEl) {
        const from = Number(getComputedStyle(shadeEl).opacity);
        for (const a of shadeEl.getAnimations()) a.cancel();
        shadeEl.animate([{ opacity: from }, { opacity: 0 }], LEAVE);
      }
      box.animate([{ transform: `translateY(${at}px)` }, { transform: `translateY(${end}px)` }], LEAVE)
        .finished.then(onClose, onClose);
      return;
    }
    setFull(to === 'full');
    animate(p, to === 'full' ? 1 : 0, SETTLE);
    animate(drop, 0, SETTLE);
  };

  // Dragged by the head: the log scrolls on its own and keeps its touches.
  const drag = useRef<{ id: number; y: number; from: number; lastY: number; lastT: number; v: number } | null>(null);
  const range = () => span.get() || window.innerHeight * (1 - COMPACT);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, y: e.clientY, from: p.get() * range() - drop.get(), lastY: e.clientY, lastT: e.timeStamp, v: 0 };
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dt = e.timeStamp - d.lastT;
    if (dt > 0) d.v = ((e.clientY - d.lastY) / dt) * 1000;
    d.lastY = e.clientY;
    d.lastT = e.timeStamp;
    const raised = d.from - (e.clientY - d.y);
    if (raised >= 0) {
      p.set(Math.min(1, raised / range()));
      drop.set(0);
    } else {
      p.set(0);
      drop.set(-raised);
    }
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const moved = Math.abs(e.clientY - d.y);
    if (moved < 4) return;
    if (drop.get() > 90 || (d.v > 700 && p.get() < 0.05)) settle('close');
    else if (d.v < -500) settle('full');
    else if (d.v > 500) settle('compact');
    else settle(p.get() > 0.5 ? 'full' : 'compact');
  };

  const submit = (q = draft) => {
    if ((!q.trim() && !state.selection && state.files.length === 0) || busy || waiting) return;
    setDraft('');
    void chat.ask(q);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isAutoKey(e)) {
      e.preventDefault();
      toggleAutoMode();
    } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      settle('close');
    }
  };

  /* The composer is UIKit's Liquid Glass on the iPhone (lib/nativeField):
     up once the panel has arrived, down while it is dragged below half or
     on its way out, since it rides the keyboard rather than the panel. */
  const compose = useRef<HTMLDivElement>(null);
  const [arrived, setArrived] = useState(false);
  const [dragged, setDragged] = useState(false);
  const [going, setGoing] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setArrived(true), ARRIVE.duration - 60);
    const off = drop.on('change', (v) => setDragged(v > 2));
    return () => {
      window.clearTimeout(t);
      off();
    };
  }, [drop]);
  const empty = !draft.trim() && !state.selection && state.files.length === 0;
  const field = useNativeComposer({
    on: onIOS,
    anchor: compose,
    value: draft,
    onChange: setDraft,
    onSubmit: (text) => submit(text),
    onAction: (id) => {
      if (id === 'auto') toggleAutoMode();
      else if (id === 'attach') compose.current?.querySelector<HTMLButtonElement>('.ask-clip')?.click();
      else if (id === 'send') submit();
      else if (id === 'stop') chat.stop();
    },
    placeholder: waiting
      ? 'Apply or decline the change first'
      : started
        ? 'Anything else?'
        : about
          ? 'Change these, or ask about them'
          : 'Log a spend, or ask anything',
    enabled: !(waiting && !busy),
    leading: [
      { id: 'auto', symbol: auto ? 'bolt.fill' : 'bolt', on: auto },
      { id: 'attach', symbol: 'paperclip', disabled: busy || waiting },
    ],
    trailing: [
      busy
        ? { id: 'stop', symbol: 'stop.fill', prominent: true }
        : { id: 'send', symbol: 'arrow.up', prominent: true, disabled: empty || waiting },
    ],
    bottom: safeAreaBottom() + 10,
    lift: 6,
    hidden: !arrived || dragged || going,
    focus: true,
  });

  /* Its two head buttons are UIKit's Liquid Glass too, laid over the web
     ones where they stand. They can't follow the panel frame by frame, so
     they are down while it moves (arriving, dragged, settling, leaving) and
     come back up where it rests. */
  const closeBtn = useRef<HTMLButtonElement>(null);
  const manualBtn = useRef<HTMLButtonElement>(null);
  const glassState = useRef({ still: false, full });
  glassState.current = { still: arrived && !dragged && !going, full };
  useEffect(() => {
    if (!onIOS) return;
    const last: Record<string, string> = {};
    const place = (id: string, el: HTMLButtonElement | null, symbol: string) => {
      const r = el?.getBoundingClientRect();
      const settled = p.get() === 0 || p.get() === 1;
      const arriving = (carrier.current?.getAnimations().length ?? 0) > 0;
      const visible = !!r && r.width > 20 && glassState.current.still && settled && !arriving && drop.get() <= 2;
      const spot = r && visible ? { x: r.left, y: r.top, size: r.width } : null;
      const key = spot ? `${Math.round(spot.x)},${Math.round(spot.y)},${Math.round(spot.size)},${symbol}` : 'none';
      if (key === last[id]) return;
      last[id] = key;
      if (spot) placeChatButton({ id, symbol, ...spot, visible: true });
      else placeChatButton({ id, symbol, x: 0, y: 0, size: 44, visible: false });
    };
    const tick = () => {
      place('chat-close', closeBtn.current, glassState.current.full ? 'chevron.down' : 'xmark');
      place('chat-manual', manualBtn.current, 'pencil');
    };
    tick();
    const every = window.setInterval(tick, 120);
    const a = p.on('change', tick);
    const b = drop.on('change', tick);
    const off = onGlassButton((id) => {
      if (id === 'chat-close') closeBtn.current?.click();
      if (id === 'chat-manual') manualBtn.current?.click();
    });
    return () => {
      window.clearInterval(every);
      a();
      b();
      off.then((x) => x.unregister()).catch(() => {});
      removeGlassButton('chat-close');
      removeGlassButton('chat-manual');
    };
  }, [p, drop]);

  return (
    <>
      <motion.div
        ref={shadeRef}
        className="add-chat-shade"
        style={{ opacity: shade }}
        onClick={() => settle('close')}
      />
      <div ref={carrier} className="add-chat-carrier">
      {/* Slid by the shell as the keyboard comes and goes (`App`). */}
      <div ref={rideRef} className="add-chat-ride">
      <motion.section
        ref={panel}
        className={`add-chat ${full ? 'is-full' : ''}`}
        role="dialog"
        aria-label="Quick chat"
        style={{ y: panelY }}
      >
        <motion.div className="add-chat-cap" style={{ opacity: p }} aria-hidden />
        <motion.div className="add-chat-cast" style={{ opacity: cast }} aria-hidden />
        <div className="add-chat-body" ref={body}>
          <div
            className="add-chat-head"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            onDoubleClick={() => settle(full ? 'compact' : 'full')}
          >
            <span className="add-chat-grip" aria-hidden />
            {/* Ask's head: a glass circle to leave by, the title beside it,
                the way out to the form at the right. */}
            <div className={`add-chat-bar ${onIOS ? 'has-native-glass' : ''}`}>
              <button
                ref={closeBtn}
                type="button"
                className="add-chat-close"
                onClick={() => (full ? settle('compact') : settle('close'))}
                aria-label={full ? 'Shrink' : 'Close'}
              >
                <Icon name={full ? 'chevron-down' : 'x'} size={20} strokeWidth={2.4} />
              </button>
              <h1 className="add-chat-title">
                {about
                  ? `${count.toLocaleString('en-IN')} ${count === 1 ? 'transaction' : 'transactions'}`
                  : 'Quick chat'}
              </h1>
              {!about && !full ? (
                <button ref={manualBtn} type="button" className="add-chat-manual" onClick={onManual} aria-label="Manual entry">
                  <Icon name="pencil" size={19} />
                </button>
              ) : (
                <span className="add-chat-manual is-spacer" aria-hidden />
              )}
            </div>
          </div>

          <div className="add-chat-log" ref={log}>
            {history.map((turn, i) => (
              <div key={i} className="ask-turn">
                {turn.question && (
                  <div className="ask-q">
                    <div className="ask-q-bubble">{turn.question}</div>
                  </div>
                )}
                <Answer parts={turn.answer} />
              </div>
            ))}
            {state.asking && (
              <div className="ask-q">
                <div className="ask-q-bubble">{state.asking}</div>
              </div>
            )}
            {state.live && <Answer parts={state.live} live />}
            {waiting && !busy && (
              <div className="quick-chat-pending">
                {state.pending.map((pc, i) => (
                  <PendingCard
                    key={pc.id}
                    change={pc}
                    decision={state.decisions[pc.id]}
                    index={i}
                    count={state.pending.length}
                    onDecide={chat.decide}
                  />
                ))}
              </div>
            )}
            {finished && (
              <div className="quick-chat-done">
                <Icon name="check" size={14} strokeWidth={2.6} />
                Done
              </div>
            )}
            {state.error && (
              <div className="ask-error">
                <Icon name="alert-circle" size={16} />
                <span>{state.error}</span>
              </div>
            )}
          </div>

          <AttachedFiles chat={chat} files={state.files} />
          <div
            className={`add-chat-compose ${field.active ? 'is-native' : ''}`}
            ref={compose}
            style={field.active ? { height: field.height, visibility: 'hidden' } : undefined}
            aria-hidden={field.active || undefined}
          >
            <button
              type="button"
              className={`ask-auto ${auto ? 'is-on' : ''}`}
              onClick={toggleAutoMode}
              aria-pressed={auto}
              title={auto ? 'Auto mode is on: changes apply without asking' : 'Auto mode: apply changes without asking'}
            >
              <Icon name="zap" size={13} strokeWidth={2.4} />
              {auto && <span>Auto</span>}
            </button>
            <AttachButton chat={chat} disabled={busy || waiting} onPicked={() => input.current?.focus({ preventScroll: true })} />
            <textarea
              ref={input}
              rows={1}
              value={draft}
              placeholder={
                waiting
                  ? 'Apply or decline the change above first'
                  : started
                    ? 'Anything else?'
                    : about
                      ? 'Change these, or ask about them'
                      : 'Log a spend, or ask anything'
              }
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              disabled={waiting && !busy}
            />
            {busy ? (
              <button type="button" className="ask-send is-stop" onClick={chat.stop} aria-label="Stop">
                <Icon name="square" size={12} strokeWidth={3} />
              </button>
            ) : (
              <button
                type="button"
                className="ask-send"
                onClick={() => submit()}
                disabled={(!draft.trim() && !state.selection && state.files.length === 0) || waiting}
                aria-label="Send"
              >
                <Icon name="arrow-up" size={16} strokeWidth={2.4} />
              </button>
            )}
          </div>
          <motion.div className="add-chat-room" style={{ height: room }} aria-hidden />
        </div>
      </motion.section>
      </div>
      </div>
    </>
  );
}
