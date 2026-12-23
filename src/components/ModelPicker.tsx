import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { setChatModel, useChatModel } from '../lib/chat';
import { CLAUDE_MODELS, modelName, type ClaudeModel } from '../lib/models';
import type { FieldItem } from '../lib/nativeTabs';

const LIST_WIDTH = 268;

/** Which Claude answers, in a chat's composer: its name, and a short list
 *  above it to pick another. The list is laid over the page rather than in
 *  the composer, since the ledger's quick chat clips what leaves its panel. */
export function ModelPicker() {
  const model = useChatModel();
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const open = at !== null;

  const toggle = () => {
    if (open) return setAt(null);
    const r = button.current!.getBoundingClientRect();
    setAt({
      left: Math.max(12, Math.min(r.left, window.innerWidth - LIST_WIDTH - 12)),
      bottom: window.innerHeight - r.top + 16,
    });
  };

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    const close = () => setAt(null);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !button.current?.contains(t)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
        button.current?.focus({ preventScroll: true });
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const all = [...(list.current?.querySelectorAll<HTMLElement>('button') ?? [])];
        const i = all.indexOf(document.activeElement as HTMLElement);
        all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const pick = (id: ClaudeModel) => {
    setChatModel(id);
    setAt(null);
    button.current?.focus({ preventScroll: true });
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className="ask-model"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Model: ${modelName(model)}`}
        title="Which Claude answers"
      >
        {modelName(model)}
        <Icon name="chevron-down" size={13} strokeWidth={2.4} />
      </button>
      {at && createPortal(
        <div ref={list} className="more-pop ask-model-pop" role="menu" style={{ ...at, width: LIST_WIDTH }}>
          {CLAUDE_MODELS.map((m) => (
            <button
              key={m.id}
              type="button"
              role="menuitemradio"
              aria-checked={m.id === model}
              className="more-item"
              onClick={() => pick(m.id)}
            >
              <span>
                {m.name}
                <em>{m.hint}</em>
              </span>
              {m.id === model && <Icon name="check" size={15} strokeWidth={2.4} />}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

/** The same on the iPhone's glass composer: the picked model's initial in a
 *  circle, opening UIKit's menu. A choice comes back as `model:<id>`. */
export const modelFieldItem = (model: ClaudeModel): FieldItem => ({
  id: 'model',
  symbol: `${model[0]}.circle`,
  menu: CLAUDE_MODELS.map((m) => ({
    id: m.id, title: m.name, symbol: m.id === model ? 'checkmark' : undefined,
  })),
});
