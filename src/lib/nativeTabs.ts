/**
 * The phone's tab bar when UIKit draws it.
 *
 * On iOS the bar is a real `UITabBar` laid over the bottom of the web view
 * (`src-tauri/plugins/native-tabs`), which is what lets iOS 26 draw it in
 * Liquid Glass. This file is the page's half: putting it up, telling it which
 * tab is lit, and getting it out of the way of a sheet. Anywhere else the
 * plugin answers nothing, `showNativeTabs` resolves to null, and the page
 * draws its own bar as before.
 */
import { addPluginListener, invoke } from '@tauri-apps/api/core';
import { isDesktop } from './api';

const PLUGIN = 'native-tabs';

/** The routes that have a tab. Everything else lives in the drawer. */
export type NativeTab = 'overview' | 'transactions' | 'investments' | 'cards';
/** Each tab's route and the SF Symbol it is drawn with, in order. Sent with
 *  `show`, so the bar can change without rebuilding the app. */
const TABS: { id: NativeTab; symbol: string }[] = [
  { id: 'overview', symbol: 'square.grid.2x2' },
  { id: 'investments', symbol: 'chart.line.uptrend.xyaxis' },
  { id: 'cards', symbol: 'creditcard' },
  { id: 'transactions', symbol: 'list.bullet.rectangle' },
];
export const NATIVE_TAB_ROUTES = new Set<string>(TABS.map((t) => t.id));

/** Every glass button or group the page has ever put up, so a reload or a
 *  route change can take down whichever outlived it. */
/** The glass buttons in the head of whichever sheet or panel is on top
 *  (lib/sheetGlass): they stand over everything and belong to no page. */
const SHEET_GLASS = ['sheet-leading', 'sheet-trailing', 'sheet-menu', 'chat-close', 'chat-manual'];
/** The ledger's selection toolbar (`lib/nativeDock`). */
export const DOCK_GLASS = ['dock-done', 'dock-tools', 'dock-more'];
const KNOWN_GLASS = ['back', 'add', 'more', 'tools', 'switch', 'ledger-select', 'ledger-find', ...DOCK_GLASS];

export const onIOS = isDesktop && /iPhone|iPad|iPod/.test(navigator.userAgent);

/** Known before the bar is up: on iOS the page never draws a bar of its own,
 *  not even for the moment before UIKit's arrives. */
export const nativeTabsExpected = onIOS;

/* UIKit's bar outlives the page: a reload paints the splash again under a
   bar still up from before. Put it down at once; `show` brings it back. */
if (onIOS) invoke(`plugin:${PLUGIN}|set_hidden`, { hidden: true }).catch(() => {});
/* Glass buttons laid over the page also outlive a reload, and nothing in
   the page asks for one any more: take down any still up from before. */
if (onIOS) {
  for (const id of KNOWN_GLASS) invoke(`plugin:${PLUGIN}|remove_button`, { id }).catch(() => {});
}
/* And the glass fields and toasts. */
if (onIOS) {
  for (const id of ['composer', 'ledger-search']) invoke(`plugin:${PLUGIN}|remove_field`, { id }).catch(() => {});
  for (const id of SHEET_GLASS) invoke(`plugin:${PLUGIN}|remove_button`, { id }).catch(() => {});
  invoke(`plugin:${PLUGIN}|set_toasts`, { toasts: [], bottom: 0 }).catch(() => {});
}
/* And the switch in the tab bar's accessory. */
if (onIOS) invoke(`plugin:${PLUGIN}|set_accessory`, { segments: [] }).catch(() => {});
/* And the glass bar behind the head, with the title drawn on it. */
if (onIOS) invoke(`plugin:${PLUGIN}|set_bar`, { shown: false, animated: false, title: '' }).catch(() => {});

let shown: Promise<number | null> | null = null;
let active = false;

/** Puts the bar up. Resolves to the height it covers, or null if there is none. */
export function showNativeTabs(): Promise<number | null> {
  if (!onIOS) return Promise.resolve(null);
  shown ??= invoke<{ height: number; left?: number; width?: number }>(`plugin:${PLUGIN}|show`, { tabs: TABS })
    .then((r) => {
      active = true;
      // How wide the bar's glass runs, for what floats just above it (the
      // toasts) to match. Left to the stylesheet when the bar didn't say.
      if (r.left != null && r.width != null) {
        const root = document.documentElement.style;
        root.setProperty('--tabs-left', `${r.left}px`);
        root.setProperty('--tabs-w', `${r.width}px`);
      }
      // Anything that held it down before it was up still does.
      if (sheets + barOnly > 0) sendHidden();
      return r.height;
    })
    .catch(() => null);
  return shown;
}

export function onNativeTab(handler: (tab: NativeTab) => void) {
  return addPluginListener<{ id: NativeTab }>(PLUGIN, 'select', (e) => handler(e.id));
}

/* ------------------------------------------------------- bottom accessory */

/** Fired on `window` when the accessory goes up or down, or changes height:
 *  what floats over the bar (the toasts) measures again. */
export const ACCESSORY_CHANGED = 'native-accessory-changed';

/**
 * A switch in the tab bar's bottom accessory (iOS 26): above the bar at the
 * top of a page, and inline beside it once scrolling has shrunk the bar to
 * its pill. Null takes it down. Resolves to whether UIKit put it up; where
 * it can't (before iOS 26, off iOS), the page keeps its own switch.
 *
 * While it is up `--tab-acc-h` is how much higher than the bar alone it
 * reaches, so the page's last rows clear it.
 */
export function setNativeAccessory(
  a: { segments: { id: string; title: string }[]; selected: string } | null,
): Promise<boolean> {
  if (!onIOS) return Promise.resolve(false);
  return invoke<{ placed: boolean; height: number }>(`plugin:${PLUGIN}|set_accessory`, {
    segments: a?.segments ?? [], selected: a?.selected ?? null,
  })
    .then((r) => {
      const root = document.documentElement.style;
      const h = r.placed ? `${Math.round(r.height)}px` : '0px';
      if (root.getPropertyValue('--tab-acc-h') !== h) {
        root.setProperty('--tab-acc-h', h);
        window.dispatchEvent(new Event(ACCESSORY_CHANGED));
      }
      return r.placed;
    })
    .catch(() => false);
}

/** A segment picked in the accessory's switch, by its id. */
export function onNativeAccessory(handler: (id: string) => void) {
  return addPluginListener<{ action: string }>(PLUGIN, 'accessory', (e) => handler(e.action));
}

/** The add button beside the bar. */
export function onNativeAdd(handler: () => void) {
  return addPluginListener(PLUGIN, 'add', () => handler());
}

/** A long press on the add button: the manual form, skipping the chat. */
export function onNativeAddLong(handler: () => void) {
  return addPluginListener(PLUGIN, 'addLong', () => handler());
}

/** Lights a tab, or none when the page is one the drawer holds. */
/**
 * What UIKit's glass is tinted with, the header's and the tab bar's alike:
 * nothing in the light theme; in a dark one the page's own ground at
 * `DARK_GLASS_TINT`, so the glass reads as dark glass rather than a pale pane
 * over a dark page. As `#rrggbbaa`, or empty for none.
 */
const DARK_GLASS_TINT = 0.55;
export function glassTint(): string {
  const ground = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  if (!/^#[0-9a-f]{6}$/i.test(ground)) return '';
  const n = parseInt(ground.slice(1), 16);
  const luma = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  if (luma >= 0.4) return '';
  return `${ground}${Math.round(DARK_GLASS_TINT * 255).toString(16).padStart(2, '0')}`;
}

/** The theme's ground (`--bg`), for what UIKit draws around the page: the
 *  web view itself and the band the keyboard pushes up, which otherwise
 *  stay the splash's navy. Read once the theme has been applied.
 *
 *  `scheme` is the app's own light or dark, which UIKit's glass (the tab
 *  bar, the buttons, the bar behind the head) is drawn in rather than the
 *  phone's; `system` when the app follows the phone (Auto). The tab bar's
 *  glass is tinted as the header's is (`glassTint`). `glass` is the
 *  Liquid Glass chosen in Settings → Accessibility (`data-liquid`), for the
 *  buttons, the switch and their capsules. */
export function setNativeGround(scheme: 'light' | 'dark' | 'system') {
  if (!onIOS) return;
  const color = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  if (!/^#[0-9a-f]{6}$/i.test(color)) return;
  const glass = document.documentElement.dataset.liquid === 'regular' ? 'regular' : 'clear';
  invoke(`plugin:${PLUGIN}|set_ground`, {
    color, scheme, tint: glassTint(), glass, splash: splashGround(),
  }).catch(() => {});
}

/** The ground index.html's splash opens on, worked out as it does: in dark
 *  the dark theme's own ground, in light the accent's light-side colour
 *  (flow blue when no accent is chosen). UIKit keeps it for the next launch,
 *  so the web view is that colour from its first frame rather than the
 *  light navy `tauri.conf` gives it. */
function splashGround(): string | undefined {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const color = root.dataset.mode === 'dark'
    ? css.getPropertyValue('--bg').trim()
    : css.getPropertyValue('--accent-l').trim() || '#118ae4';
  return /^#[0-9a-f]{6}$/i.test(color) ? color : undefined;
}

export function selectNativeTab(tab: NativeTab | 'none') {
  if (!active) return;
  invoke(`plugin:${PLUGIN}|set_selected`, { id: tab }).catch(() => {});
}

export function badgeNativeTab(tab: NativeTab, count: number) {
  if (!active) return;
  const value = count > 0 ? (count > 99 ? '99+' : String(count)) : null;
  invoke(`plugin:${PLUGIN}|set_badge`, { id: tab, value }).catch(() => {});
}

/* A sheet covers the whole screen, but the bar sits above the web view, so
   it would be drawn over the sheet's foot. Every open sheet holds it down;
   the last to close lets it back up.

   A page that lives in the drawer holds only the bar down (`barOnly`): the
   page itself is still on screen, and the glass buttons laid into its head
   (`GlassBack`) belong to it, so they stay. */
let sheets = 0;
let barOnly = 0;
function sendHidden() {
  invoke(`plugin:${PLUGIN}|set_hidden`, { hidden: sheets + barOnly > 0, buttons: sheets > 0 })
    .catch(() => {});
}
export function holdNativeTabs(open: boolean, opts?: { barOnly?: boolean }) {
  if (opts?.barOnly) barOnly = Math.max(0, barOnly + (open ? 1 : -1));
  else sheets = Math.max(0, sheets + (open ? 1 : -1));
  if (!active) return;
  sendHidden();
  if (!open && sheets === 0 && typeof window !== 'undefined') {
    window.dispatchEvent(new Event(GLASS_RESTORE));
  }
}

/* ------------------------------------------------------------ glass buttons */

/** A glass button UIKit draws over the page at a frame the page measured
 *  (see `GlassBack`). Moving it is the same call. */
/** The page's segmented control as drawn (`Segmented`): colours as
 *  `#rrggbbaa`, sizes in points, weights as CSS has them. */
export interface SegmentLook {
  track: string; rim: string; pill: string; ink: string; dim: string;
  radius: number; pillRadius: number; inset: number; gap: number;
  size: number; weight: number; litWeight: number;
}

/** One choice on a glass button's menu, drawn by UIKit as a native menu. */
export interface GlassMenuItem { id: string; title: string; symbol?: string; destructive?: boolean }

export function placeGlassButton(b: {
  id: string; symbol: string; x: number; y: number; size: number; visible: boolean;
  /** Words beside the symbol; the button is then a capsule `width` wide. */
  title?: string;
  disabled?: boolean;
  /** Given, the button opens this menu instead of reporting a tap. */
  menu?: GlassMenuItem[];
  /** Given, a capsule of these buttons side by side, `width` wide and `size`
   *  tall, each reporting its own id as the tap's `action`. */
  items?: { id: string; symbol: string; on: boolean }[];
  width?: number;
  /** Given, a native segmented control of these, `width` wide and `size`
   *  tall, `selected` lit; a change reports the segment's id as `action`. */
  segments?: { id: string; title: string }[];
  selected?: string;
  /** How the page draws its switch, for the native one to match. */
  look?: SegmentLook;
  /** A count in a red badge at the button's top right; empty for none. */
  badge?: string;
}) {
  if (!onIOS || !allowed.has(b.id)) return;
  invoke(`plugin:${PLUGIN}|place_button`, b).catch(() => {});
}

/** The glass bar behind a page's pinned head (`glassBar.ts`). `bottom` is
 *  its lower edge; `title` the head as a PNG in base64, at its frame and
 *  `scale`, or empty to take the last one down. Resolves once UIKit has it. */
export interface GlassBarArgs {
  shown: boolean;
  bottom?: number;
  title?: string;
  titleX?: number;
  titleY?: number;
  titleWidth?: number;
  titleHeight?: number;
  scale?: number;
  animated?: boolean;
  /** How round a glass slab's lower corners are. */
  radius?: number;
  /** `#rrggbbaa`: the colour the soft bar fades from, or a slab's tint.
   *  Empty for none. */
  tint?: string;
  /** `soft`: a blur washed in the page's ground fading out under the head,
   *  as Settings does it. `regular` or `clear`: a slab of Liquid Glass. */
  style?: 'soft' | 'regular' | 'clear';
  /** How far under `bottom` the soft bar takes to fade out. */
  fade?: number;
  /** The soft bar's blur. */
  blur?: 'ultraThin' | 'thin' | 'regular' | 'chrome' | 'none';
}
/** One of a sheet's head buttons (`sheet-…`): not a page's, so neither the
 *  route's allow-list nor the sheet's own cover takes it down. `prominent`
 *  is the accent's filled glass (a confirm). */
export function placeSheetButton(b: {
  id: string; symbol: string; x: number; y: number; size: number; visible: boolean;
  prominent?: boolean; disabled?: boolean;
  /** Given, the button opens this as UIKit's menu (a record sheet's ⋯). */
  menu?: GlassMenuItem[];
  /** Riding with a sheet: from here to `x`/`y`, over `duration` seconds on
   *  the cubic `curve`. */
  fromX?: number; fromY?: number; duration?: number; curve?: number[];
}) {
  if (!onIOS) return;
  invoke(`plugin:${PLUGIN}|place_button`, b).catch(() => {});
}

export function setGlassBar(args: GlassBarArgs): Promise<void> {
  if (!onIOS) return Promise.resolve();
  return invoke<void>(`plugin:${PLUGIN}|set_bar`, { ...args }).catch(() => {});
}

/** A light haptic tap, where UIKit is there to give one. */
export function nativeHaptic() {
  if (!onIOS) return;
  invoke(`plugin:${PLUGIN}|haptic`).catch(() => {});
}

export function removeGlassButton(id: string) {
  if (!onIOS) return;
  invoke(`plugin:${PLUGIN}|remove_button`, { id }).catch(() => {});
}

/* Which glass buttons the page on screen may have up. The shell sets it on
   every route change; anything not in it is taken down, and a late call to
   place one — a page on its way out, a frame already scheduled — is
   ignored, so a button never outlives the page that asked for it. */
let allowed = new Set<string>();
export function allowGlassButtons(ids: string[]) {
  const next = new Set(ids);
  for (const id of allowed) if (!next.has(id)) removeGlassButton(id);
  // Belt and braces: the known ones go too, whatever was thought to be up.
  for (const id of KNOWN_GLASS) if (!next.has(id)) removeGlassButton(id);
  allowed = next;
  /* A tab's page stays mounted while another tab is up, so arriving on it
     mounts nothing: tell its glass to measure and go up now. */
  if (next.size && typeof window !== 'undefined') window.dispatchEvent(new Event(GLASS_RESTORE));
}

export function onGlassButton(handler: (id: string, action?: string) => void) {
  return addPluginListener<{ id: string; action?: string }>(PLUGIN, 'button', (e) => handler(e.id, e.action));
}

/** Sent to a page's `GlassMenu` when its native menu's choice is made. */
export const GLASS_PICK = 'native-glass-pick';

/** The glass buttons are put back where they belong when whatever covered
 *  the screen goes; this is how a button hears that it should re-measure. */
export const GLASS_RESTORE = 'native-glass-restore';


/** A confirmation as UIKit's own alert, in Liquid Glass and above every
 *  piece of native glass (`Confirm` in components/ui). Resolves with whether
 *  the action was chosen, or rejects where there is no native alert, so the
 *  page can draw its own. */
export function nativeConfirm(args: {
  title: string; message?: string; confirmLabel: string; destructive?: boolean;
}): Promise<boolean> {
  if (!onIOS) return Promise.reject(new Error('No native alert here.'));
  return invoke<{ confirmed: boolean }>(`plugin:${PLUGIN}|confirm`, args).then((r) => !!r?.confirmed);
}

/** A date field's calendar as iOS's own, in a glass popover pointing at the
 *  field (`DateField`). Resolves with the day picked as `YYYY-MM-DD`, or null
 *  when it was tapped away; rejects where there is no native calendar. */
export function nativePickDate(args: {
  value?: string; max?: string; x: number; y: number; width: number; height: number;
}): Promise<string | null> {
  if (!onIOS) return Promise.reject(new Error('No native calendar here.'));
  return invoke<{ value?: string }>(`plugin:${PLUGIN}|pick_date`, args).then((r) => r?.value ?? null);
}


/* ------------------------------------------------------------ glass fields */

/** A button at either end of a glass field. `prominent` is the filled
 *  accent disc (send); `on` lights it in the accent. */
export interface FieldItem {
  id: string; symbol: string; on?: boolean; prominent?: boolean; disabled?: boolean;
  /** Given, the button opens this menu from itself; a choice comes back as
   *  the action `id:choice`. */
  menu?: { id: string; title: string; symbol?: string }[];
}

/** The paperclip's menu on a glass composer: where to attach from. */
export const ATTACH_MENU = [
  { id: 'camera', title: 'Take Photo', symbol: 'camera' },
  { id: 'photos', title: 'Photo Library', symbol: 'photo.on.rectangle' },
  { id: 'files', title: 'Choose File', symbol: 'folder' },
];

/** A field drawn by UIKit in Liquid Glass (`GlassField` in the plugin). Its
 *  frame is the web view's points: across at `x`, `width` wide; down at `y`,
 *  or riding the keyboard `lift` above it, `bottom` above the screen's foot
 *  when it is down. `value` is only sent when the page changes the text. */
export interface NativeFieldArgs {
  id: string;
  x: number;
  width: number;
  y?: number;
  bottom?: number;
  lift?: number;
  height: number;
  maxHeight?: number;
  radius?: number;
  placeholder?: string;
  value?: string;
  multiline?: boolean;
  returnKey?: 'send' | 'search' | 'done';
  icon?: string;
  leading?: FieldItem[];
  trailing?: FieldItem[];
  enabled?: boolean;
  visible?: boolean;
  focus?: boolean;
  fromX?: number;
  fromY?: number;
  fromWidth?: number;
  fromHeight?: number;
}

export function placeNativeField(args: NativeFieldArgs) {
  if (!onIOS) return;
  invoke(`plugin:${PLUGIN}|place_field`, { ...args }).catch(() => {});
}

export function focusNativeField(id: string, focus: boolean) {
  if (!onIOS) return;
  invoke(`plugin:${PLUGIN}|focus_field`, { id, focus }).catch(() => {});
}

/** Takes a field down, into `to` (the button it came from) when given. */
export function removeNativeField(id: string, to?: { x: number; y: number; width: number; height: number }) {
  if (!onIOS) return;
  invoke(`plugin:${PLUGIN}|remove_field`, {
    id, toX: to?.x, toY: to?.y, toWidth: to?.width, toHeight: to?.height,
  }).catch(() => {});
}

export interface NativeFieldEvent {
  id: string;
  kind: 'change' | 'submit' | 'focus' | 'blur' | 'height' | 'action';
  value?: string;
  action?: string;
  height?: number;
}
export function onNativeField(handler: (e: NativeFieldEvent) => void) {
  return addPluginListener<NativeFieldEvent>(PLUGIN, 'field', handler);
}

/* ------------------------------------------------------------ toasts */

export interface NativeToast { id: string; tone: string; message: string; button?: string }
export function setNativeToasts(args: { toasts: NativeToast[]; bottom: number; left?: number; width?: number }) {
  if (!onIOS) return;
  invoke(`plugin:${PLUGIN}|set_toasts`, args).catch(() => {});
}
export function onNativeToast(handler: (id: string) => void) {
  return addPluginListener<{ id: string }>(PLUGIN, 'toast', (e) => handler(e.id));
}

/* ------------------------------------------------------------ attachments */

/** The paperclip on the iPhone: Take Photo, Photo Library or Choose File,
 *  UIKit's own sheet and pickers. Resolves to the picked files' paths, empty
 *  when cancelled. `at` is the button, for the sheet to point at on iPad. */
export function nativePickAttachments(
  at?: { x: number; y: number; width: number; height: number },
  source?: 'camera' | 'photos' | 'files',
) {
  if (!onIOS) return Promise.resolve([] as string[]);
  return invoke<{ paths?: string[] }>(`plugin:${PLUGIN}|pick_attachments`, { ...(at ?? {}), source })
    .then((r) => r?.paths ?? [])
    .catch(() => [] as string[]);
}
