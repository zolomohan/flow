/**
 * How flow looks on this device: light or dark (or Auto, which follows the
 * device or a pair of times), which dark, the accent, the paper grain, the
 * typeface, the size, the page width, and the four things a person can ask
 * of the screen — colour-blind safe colours, more contrast, less motion and
 * less glass.
 *
 * Kept per device, in localStorage, rather than in the book: the book is
 * shared between the iPhone and the Mac, and a Mac set to Pitch black has no
 * business turning the phone black too. What the book keeps is what it means
 * (hide amounts, ask for a note); what lives here is how it is drawn.
 *
 * Every choice is a `data-` attribute on the root, and the stylesheets do
 * the rest (`tokens.css`, under "Display"). Nothing here knows a colour.
 */

export type Mode = 'light' | 'dark';
export type ModeChoice = Mode | 'auto';
export type DarkTheme = 'midnight' | 'graphite' | 'black';
/** The theme drawn right now: the one light, or one of the darks. */
export type Theme = 'light' | DarkTheme;
/** What Auto follows: the device's own setting, or dark between two times. */
export type Follow = 'system' | 'hours';
export type Accent = 'default' | 'navy' | 'green' | 'violet' | 'rose' | 'teal' | 'amber';
export type Font = 'general' | 'atkinson' | 'system';
export type Scale = 90 | 100 | 110 | 125;
export type Width = 'compact' | 'comfortable' | 'full';
/** On, or left to whatever the device says. */
export type Ask = 'auto' | 'on';
/** The native glass on iOS. */
export type Liquid = 'regular' | 'clear';

export interface Display {
  mode: ModeChoice;
  follow: Follow;
  /** Dark from `from` until `to`, both `HH:MM`, wrapping midnight. */
  hours: { from: string; to: string };
  dark: DarkTheme;
  accent: Accent;
  grain: boolean;
  font: Font;
  scale: Scale;
  width: Width;
  /** Income and spending in blue and orange rather than green and red. */
  vision: boolean;
  contrast: Ask;
  motion: Ask;
  glass: Ask;
  /** The native Liquid Glass on iOS: frosted (regular) or see-through (clear). */
  liquid: Liquid;
}

export const DEFAULT_DISPLAY: Display = {
  mode: 'light',
  follow: 'system',
  hours: { from: '19:00', to: '07:00' },
  dark: 'midnight',
  accent: 'default',
  grain: true,
  font: 'general',
  scale: 100,
  width: 'comfortable',
  vision: false,
  contrast: 'auto',
  motion: 'auto',
  glass: 'auto',
  liquid: 'clear',
};

export const DARK_THEMES: { value: DarkTheme; label: string; hint: string }[] = [
  { value: 'midnight', label: 'Midnight', hint: 'Deep navy' },
  { value: 'graphite', label: 'Graphite', hint: 'Very dark grey' },
  { value: 'black', label: 'Pitch black', hint: 'True black' },
];

export const ACCENTS: { value: Accent; label: string }[] = [
  { value: 'default', label: 'flow blue' },
  { value: 'navy', label: 'Navy' },
  { value: 'green', label: 'Green' },
  { value: 'teal', label: 'Teal' },
  { value: 'violet', label: 'Violet' },
  { value: 'rose', label: 'Rose' },
  { value: 'amber', label: 'Amber' },
];

export const FONTS: { value: Font; label: string; hint: string }[] = [
  { value: 'general', label: 'General Sans', hint: 'flow’s own' },
  { value: 'atkinson', label: 'Atkinson', hint: 'Every letter distinct' },
  { value: 'system', label: 'System', hint: 'The device’s own face' },
];

export const SCALES: { value: Scale; label: string }[] = [
  { value: 90, label: '90%' },
  { value: 100, label: '100%' },
  { value: 110, label: '110%' },
  { value: 125, label: '125%' },
];

export const WIDTHS: { value: Width; label: string; hint: string }[] = [
  { value: 'compact', label: 'Compact', hint: 'A narrow column' },
  { value: 'comfortable', label: 'Comfortable', hint: 'The usual' },
  { value: 'full', label: 'Full width', hint: 'The whole window' },
];

export const LIQUIDS: { value: Liquid; label: string }[] = [
  { value: 'regular', label: 'Regular' },
  { value: 'clear', label: 'Clear' },
];

const KEY = 'flow.display';
/** Where the theme was kept before there was anything else to keep. */
const LEGACY_KEY = 'midas.theme';

const oneOf = <T>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

const isTime = (v: unknown): v is string => typeof v === 'string' && /^\d{2}:\d{2}$/.test(v);

/** What was saved, each field checked, so a bad or old value falls back
 *  rather than breaking the page. */
export function loadDisplay(): Display {
  let saved: Partial<Display> = {};
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) saved = JSON.parse(raw) ?? {};
    else {
      // The two-way switch, then the four themes, wrote one word.
      const legacy = localStorage.getItem(LEGACY_KEY);
      if (legacy === 'dark') saved = { mode: 'dark', dark: 'midnight' };
      else if (legacy && legacy !== 'light') saved = { mode: 'dark', dark: legacy as DarkTheme };
    }
  } catch {
    saved = {};
  }
  const d = DEFAULT_DISPLAY;
  const hours = saved.hours && isTime(saved.hours.from) && isTime(saved.hours.to) ? saved.hours : d.hours;
  return {
    mode: oneOf(saved.mode, ['light', 'dark', 'auto'] as const, d.mode),
    follow: oneOf(saved.follow, ['system', 'hours'] as const, d.follow),
    hours: { from: hours.from, to: hours.to },
    dark: oneOf(saved.dark, DARK_THEMES.map((t) => t.value), d.dark),
    accent: oneOf(saved.accent, ACCENTS.map((a) => a.value), d.accent),
    grain: typeof saved.grain === 'boolean' ? saved.grain : d.grain,
    font: oneOf(saved.font, FONTS.map((f) => f.value), d.font),
    scale: oneOf(saved.scale, SCALES.map((s) => s.value), d.scale),
    width: oneOf(saved.width, WIDTHS.map((w) => w.value), d.width),
    vision: typeof saved.vision === 'boolean' ? saved.vision : d.vision,
    contrast: oneOf(saved.contrast, ['auto', 'on'] as const, d.contrast),
    motion: oneOf(saved.motion, ['auto', 'on'] as const, d.motion),
    glass: oneOf(saved.glass, ['auto', 'on'] as const, d.glass),
    liquid: oneOf(saved.liquid, LIQUIDS.map((l) => l.value), d.liquid),
  };
}

export function saveDisplay(display: Display) {
  try {
    localStorage.setItem(KEY, JSON.stringify(display));
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    /* A store that will not take it leaves the choice for this session. */
  }
}

/* ------------------------------------------------------------- the mode */

export const SYSTEM_DARK = '(prefers-color-scheme: dark)';
export const MACHINE = {
  contrast: '(prefers-contrast: more)',
  motion: '(prefers-reduced-motion: reduce)',
  glass: '(prefers-reduced-transparency: reduce)',
} as const;

const matches = (query: string) =>
  typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(query).matches;

const minutesOf = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** Whether `now` falls between `from` and `to`, which may wrap midnight. */
function inHours(hours: { from: string; to: string }, now: Date) {
  const from = minutesOf(hours.from);
  const to = minutesOf(hours.to);
  const at = now.getHours() * 60 + now.getMinutes();
  if (from === to) return false;
  return from < to ? at >= from && at < to : at >= from || at < to;
}

/** The mode to draw now. */
export function resolveMode(display: Display, now = new Date()): Mode {
  if (display.mode !== 'auto') return display.mode;
  if (display.follow === 'system') return matches(SYSTEM_DARK) ? 'dark' : 'light';
  return inHours(display.hours, now) ? 'dark' : 'light';
}

/** Milliseconds until Auto's set hours next flip the mode, or null when
 *  nothing on a clock will change it. */
export function msToNextFlip(display: Display, now = new Date()): number | null {
  if (display.mode !== 'auto' || display.follow !== 'hours') return null;
  const at = now.getHours() * 60 + now.getMinutes();
  const waits = [minutesOf(display.hours.from), minutesOf(display.hours.to)]
    .map((m) => (m > at ? m - at : m - at + 24 * 60));
  const minutes = Math.min(...waits);
  return minutes * 60_000 - now.getSeconds() * 1000 - now.getMilliseconds() + 50;
}

export function resolveTheme(display: Display, now = new Date()): Theme {
  return resolveMode(display, now) === 'dark' ? display.dark : 'light';
}

/* ------------------------------------------------------------ applying */

/** Whether each of the three device-following asks is on right now. */
export function resolveAsks(display: Display) {
  return {
    contrast: display.contrast === 'on' || matches(MACHINE.contrast),
    motion: display.motion === 'on' || matches(MACHINE.motion),
    glass: display.glass === 'on' || matches(MACHINE.glass),
  };
}

/**
 * Puts the whole display on the root. Run before the first paint (from
 * `main.tsx`) so the app opens in its own colours, and again on every change.
 */
export function applyDisplay(display: Display, now = new Date()) {
  const root = document.documentElement;
  const mode = resolveMode(display, now);
  const set = (name: string, value: string | null) => {
    if (value === null) delete root.dataset[name];
    else if (root.dataset[name] !== value) root.dataset[name] = value;
  };
  const asks = resolveAsks(display);
  set('theme', mode === 'dark' ? display.dark : 'light');
  set('mode', mode);
  set('accent', display.accent === 'default' ? null : display.accent);
  set('grain', display.grain ? null : 'off');
  set('font', display.font === 'general' ? null : display.font);
  set('width', display.width === 'comfortable' ? null : display.width);
  set('vision', display.vision ? 'safe' : null);
  set('contrast', asks.contrast ? 'more' : null);
  set('motion', asks.motion ? 'reduce' : null);
  set('transparency', asks.glass ? 'reduce' : null);
  set('liquid', display.liquid);
  const zoom = display.scale === 100 ? '' : String(display.scale / 100);
  if (root.style.zoom !== zoom) root.style.zoom = zoom;
}
