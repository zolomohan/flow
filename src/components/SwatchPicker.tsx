import { motion } from 'motion/react';
import { spring } from '../lib/motion';

/**
 * The one palette things are coloured from: accounts, categories, folders
 * and labels all pick from these twelve, in this order, so a colour means
 * the same thing wherever it is chosen. Each reads on white and on the dark
 * ground alike.
 */
export const SWATCHES = [
  '#F2724F', '#42C251', '#118AE4', '#A855F7', '#F0B429', '#5A87E6',
  '#EC4899', '#E0433D', '#06B6D4', '#0EA5E9', '#14B8A6', '#676B89',
];

/** A row of round swatches with a ring around the one picked. A colour
 *  already in use that the palette no longer offers is kept at the front,
 *  so editing a thing never quietly changes its colour. */
export function SwatchPicker({
  value, onChange, ringId,
}: { value: string; onChange: (color: string) => void; ringId: string }) {
  const list = value && !SWATCHES.some((s) => s.toLowerCase() === value.toLowerCase())
    ? [value, ...SWATCHES]
    : SWATCHES;
  return (
    <div className="swatch-row">
      {list.map((s) => {
        const on = s.toLowerCase() === value?.toLowerCase();
        return (
          <motion.button
            key={s}
            type="button"
            whileTap={{ scale: 0.9 }}
            className={`swatch-pick ${on ? 'is-active' : ''}`}
            style={{ background: s }}
            onClick={() => onChange(s)}
            aria-label={`Colour ${s}`}
            aria-pressed={on}
          >
            {on && <motion.span layoutId={ringId} className="swatch-ring" transition={spring} />}
          </motion.button>
        );
      })}
    </div>
  );
}
