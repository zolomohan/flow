import { Siri } from './Siri';
import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { getVersion } from '@tauri-apps/api/app';
import { GlassBack, PageTitle } from '../components/GlassBack';
import { StackOverlay } from '../components/StackOverlay';
import { Icon } from '../components/Icon';
import { useStackPage } from '../lib/stack';
import {
  Button, Card, CardHead, Confirm, Segmented, Switch, TextInput,
} from '../components/ui';
import { open, save } from '@tauri-apps/plugin-dialog';
import { api, isDesktop } from '../lib/api';
import type { AiStatus, BackupStatus, CompanionStatus, WifiFound, WifiKeep, WifiStatus } from '../lib/types';
import { WIFI_BOTH_OWNERS } from '../lib/types';
import { onWifiRound } from '../lib/wifiSync';
import {
  CAPTURE_AUTO, HIDE_AMOUNTS, HIDE_ON_OPEN, NUMBER_FORMAT, OWNER_FALLBACK, OWNER_NAME,
  REQUIRE_NOTE, WEEK_START, useStore,
} from '../lib/store';
import {
  ACCENTS, DARK_THEMES, DEFAULT_DISPLAY, FONTS, LIQUIDS, SCALES, WIDTHS,
  type Accent, type DarkTheme, type Follow, type Font, type Liquid, type ModeChoice, type Scale,
  type Width,
} from '../lib/display';
import { onIOS } from '../lib/nativeTabs';
import { spring } from '../lib/motion';
import { PHONE, useMediaQuery } from '../lib/media';

/* ------------------------------------------------------------ the sections

   Ten places rather than three tabs: what is being set is ten different
   things, and a theme swatch has no business beside a Restore button. On
   a phone they are a grouped list, the way iOS's own Settings is, each
   opening as a page of its own over it. On the Mac they are a column down
   the left with the section beside it, so every one is a click away and the
   page never has to be scrolled to find the one wanted.

   Grouped by what they are about: who the book is for; how it looks; how
   it behaves; where it goes; and the app itself. */

type Section =
  | 'profile'
  | 'appearance' | 'accessibility'
  | 'transactions' | 'captures' | 'privacy'
  | 'claude' | 'sync' | 'backups' | 'data'
  | 'about';

interface SectionInfo {
  value: Section;
  label: string;
  icon: string;
  /** Said under the title once the section is open. */
  blurb: string;
  /** The tile's colour in the phone's list, iOS-style. */
  tint: string;
}

const GROUPS: SectionInfo[][] = [
  [
    { value: 'appearance', label: 'Appearance', icon: 'palette', tint: '#5e5ce6',
      blurb: 'Light or dark, the dark you like, the accent and the paper.' },
    { value: 'accessibility', label: 'Accessibility', icon: 'accessibility', tint: '#0a84ff',
      blurb: 'The typeface, the size, and how strong, still and solid the screen is.' },
  ],
  [
    { value: 'transactions', label: 'Transactions', icon: 'receipt', tint: '#30b0c7',
      blurb: 'What a new entry needs, what the Inbox logs, and how numbers and weeks read.' },
    { value: 'captures', label: 'Siri & Shortcuts', icon: 'sparkles', tint: '#bf5af2',
      blurb: 'What Siri, Shortcuts and the share sheet send in, and what it waits on you for.' },
    { value: 'privacy', label: 'Privacy', icon: 'eye-off', tint: '#636366',
      blurb: 'What the screen shows to whoever else is looking at it.' },
  ],
  [
    { value: 'claude', label: 'Claude', icon: 'sparkles', tint: '#d97757',
      blurb: 'How flow reaches Claude to read your statements and answer questions on Ask.' },
    { value: 'sync', label: 'Shared book', icon: 'monitor-smartphone', tint: '#34c759',
      blurb: 'One book across your iPhone and your Mac, and which of them holds it.' },
    { value: 'backups', label: 'Backups', icon: 'database-backup', tint: '#ff9f0a',
      blurb: 'A copy of the book every day, kept on this device, and a way back to any of them.' },
    { value: 'data', label: 'Your data', icon: 'hard-drive', tint: '#0a84ff',
      blurb: 'A copy of your book to keep, one to read back in, or a clean start.' },
  ],
  [
    { value: 'about', label: 'About', icon: 'info', tint: '#8e8e93',
      blurb: 'This app, this book, and putting the look back as it came.' },
  ],
];

const PROFILE: SectionInfo = {
  value: 'profile', label: 'Profile', icon: 'user-round', tint: '#20294c',
  blurb: 'What flow calls you.',
};

const ALL: SectionInfo[] = [PROFILE, ...GROUPS.flat()];
const find = (value: Section) => ALL.find((s) => s.value === value) ?? PROFILE;

/** The section the Mac had open last, for the next visit. */
const LAST_KEY = 'flow.settings.section';
function lastSection(): Section {
  try {
    const saved = localStorage.getItem(LAST_KEY);
    return ALL.some((s) => s.value === saved) ? (saved as Section) : 'appearance';
  } catch {
    return 'appearance';
  }
}

export function Settings() {
  const phone = useMediaQuery(PHONE);
  /* On a phone the list is where Settings opens, every time; a section is a
     page stacked over it with a way back. On the Mac one is always open. */
  const [page, setPage] = useState<Section | null>(null);
  const [tab, setTabState] = useState<Section>(lastSection);

  const setTab = (next: Section) => {
    setTabState(next);
    try {
      localStorage.setItem(LAST_KEY, next);
    } catch {
      /* remembered for this visit only */
    }
  };

  if (phone) {
    /* The list stays mounted under the section, which is a layer over it:
       the back swipe drags that layer alone and shows the list beneath, as
       iOS does, rather than dragging all of Settings off what is under it. */
    return (
      <>
        <div className="screen settings-screen">
          <header className="screen-head">
            <div>
              <PageTitle>Settings</PageTitle>
            </div>
          </header>
          <div className="settings-panel">
            <SettingsList onOpen={setPage} />
          </div>
        </div>
        <StackOverlay open={page !== null}>
          {page !== null && <SettingsPage section={page} onBack={() => setPage(null)} />}
        </StackOverlay>
      </>
    );
  }

  const here = find(tab);
  return (
    <div className="screen settings-screen">
      <header className="screen-head">
        <div>
          <h1>Settings</h1>
          <p>Everything flow can be set to, in one place.</p>
        </div>
      </header>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          <ProfileLink active={tab === 'profile'} onOpen={() => setTab('profile')} compact />
          {GROUPS.map((group, i) => (
            <div key={i} className="settings-nav-group">
              {group.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  className={`settings-nav-item ${tab === s.value ? 'is-active' : ''}`}
                  aria-current={tab === s.value ? 'page' : undefined}
                  onClick={() => setTab(s.value)}
                >
                  {tab === s.value && (
                    <motion.span layoutId="settings-nav-pill" className="settings-nav-pill" transition={spring} />
                  )}
                  <span className="settings-tile" style={{ background: s.tint }}>
                    <Icon name={s.icon} size={14} strokeWidth={2.2} />
                  </span>
                  <span className="settings-nav-label">{s.label}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="settings-main">
          <div className="settings-main-head">
            <h2>{here.label}</h2>
            <p>{here.blurb}</p>
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={tab}
              className="settings-panel"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16 }}
            >
              <SectionBody section={tab} />
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

/** One section on the phone: a page of its own over the list. */
function SettingsPage({ section, onBack }: { section: Section; onBack: () => void }) {
  useStackPage(true, onBack);
  const here = find(section);
  return (
    <div className="screen settings-screen">
      <header className="screen-head detail-head">
        <div className="detail-id">
          <GlassBack onBack={onBack} label="Back to Settings" />
          <div>
            <h1>{here.label}</h1>
            <p>{here.blurb}</p>
          </div>
        </div>
      </header>
      <div className="settings-panel">
        <SectionBody section={section} />
      </div>
    </div>
  );
}

function SectionBody({ section }: { section: Section }) {
  switch (section) {
    case 'profile': return <ProfilePanel />;
    case 'appearance': return <AppearancePanel />;
    case 'accessibility': return <AccessibilityPanel />;
    case 'transactions': return <TransactionsPanel />;
    case 'captures': return <Siri embedded />;
    case 'privacy': return <PrivacyPanel />;
    case 'claude': return <ClaudePanel />;
    case 'sync': return <><WifiCard /><ShareCard /></>;
    case 'backups': return <BackupsCard />;
    case 'data': return <DataPanel />;
    case 'about': return <AboutPanel />;
  }
}

/* ------------------------------------------------------------ the phone's list */

/** The first letter of the name, or of flow, for the round tile. */
function initialOf(name: string) {
  return (name.trim()[0] ?? OWNER_FALLBACK[0]).toUpperCase();
}

function ProfileLink({
  active, onOpen, compact = false,
}: { active?: boolean; onOpen: () => void; compact?: boolean }) {
  const { settings, accounts } = useStore();
  const name = settings[OWNER_NAME]?.trim() || '';
  const open = accounts.filter((a) => !a.archived).length;
  return (
    <button
      type="button"
      className={`settings-profile ${compact ? 'is-compact' : ''} ${active ? 'is-active' : ''}`}
      onClick={onOpen}
    >
      <span className="settings-avatar" aria-hidden>{initialOf(name)}</span>
      <span className="settings-profile-text">
        <strong>{name || 'Add your name'}</strong>
        <small>{open} {open === 1 ? 'account' : 'accounts'} in this book</small>
      </span>
      {!compact && <Icon name="chevron-right" size={17} />}
    </button>
  );
}

function SettingsList({ onOpen }: { onOpen: (s: Section) => void }) {
  return (
    <>
      <ProfileLink onOpen={() => onOpen('profile')} />
      {GROUPS.map((group, i) => (
        <div key={i} className="settings-list">
          {group.map((s) => (
            <button key={s.value} className="settings-list-row" onClick={() => onOpen(s.value)}>
              <span className="settings-list-icon" style={{ background: s.tint }}>
                <Icon name={s.icon} size={17} />
              </span>
              <span className="settings-list-text">
                <strong>{s.label}</strong>
              </span>
              <ListHint section={s.value} />
              <Icon name="chevron-right" size={17} />
            </button>
          ))}
        </div>
      ))}
    </>
  );
}

/** What a section is set to now, said quietly at the end of its row — the
 *  way iOS says "Off" beside a setting without opening it. */
function ListHint({ section }: { section: Section }) {
  const { display, settings } = useStore();
  let text = '';
  if (section === 'appearance') {
    text = display.mode === 'auto' ? 'Auto' : display.mode === 'dark'
      ? DARK_THEMES.find((t) => t.value === display.dark)?.label ?? 'Dark'
      : 'Light';
  } else if (section === 'privacy') {
    text = settings[HIDE_AMOUNTS] === '1' ? 'Hidden' : '';
  } else if (section === 'accessibility') {
    text = display.scale === 100 ? '' : `${display.scale}%`;
  }
  return text ? <small className="settings-list-value">{text}</small> : null;
}

/* ------------------------------------------------------------ building blocks */

/** A row of picture cards, one of which is chosen: themes, faces, widths. */
function OptionCards<T extends string | number>({
  options, value, onChange, name, className = '',
}: {
  options: { value: T; label: string; hint?: string; preview: ReactNode; className?: string }[];
  value: T;
  onChange: (value: T) => void;
  name: string;
  className?: string;
}) {
  return (
    <div className={`option-cards ${className}`} role="radiogroup" aria-label={name}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            className={`option-card ${on ? 'is-active' : ''} ${o.className ?? ''}`}
            onClick={() => onChange(o.value)}
          >
            {o.preview}
            <span className="option-name">
              {o.label}
              {on && (
                <motion.span layoutId={`option-check-${name}`} transition={spring}>
                  <Icon name="check" size={14} strokeWidth={2.6} />
                </motion.span>
              )}
            </span>
            {o.hint && <span className="option-hint">{o.hint}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** A setting that is on or off, on a card of its own shape: lit when on. */
function ToggleCard({
  label, onHint, offHint, on, onToggle, preview,
}: {
  label: string;
  onHint: string;
  offHint: string;
  on: boolean;
  onToggle: (on: boolean) => void;
  preview: ReactNode;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className={`option-card ${on ? 'is-active' : ''}`}
      onClick={() => onToggle(!on)}
    >
      {preview}
      <span className="option-name">
        {label}
        {on && (
          <motion.span layoutId={`toggle-check-${label}`} transition={spring}>
            <Icon name="check" size={14} strokeWidth={2.6} />
          </motion.span>
        )}
      </span>
      <span className="option-hint">{on ? onHint : offHint}</span>
    </button>
  );
}

/** A line of words with a switch at its end. */
function SwitchRow({
  title, children, on, onChange,
}: { title: string; children: ReactNode; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="data-row">
      <div>
        <strong>{title}</strong>
        <p>{children}</p>
      </div>
      <Switch size="lg" ariaLabel={title} on={on} onChange={onChange} />
    </div>
  );
}

/** A row with a label on the left and a control on the right. */
function ControlRow({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="data-row control-row">
      <div>
        <strong>{title}</strong>
        {hint && <p>{hint}</p>}
      </div>
      <div className="control-row-control">{children}</div>
    </div>
  );
}

/* ------------------------------------------------------------ profile */

function ProfilePanel() {
  const { settings, saveSetting, accounts, categories, labels, plans, templates } = useStore();
  const saved = settings[OWNER_NAME] ?? '';
  const [name, setName] = useState(saved);

  // The book is read in after this screen is first drawn, so the field takes
  // what was stored the moment it arrives.
  useEffect(() => setName(saved), [saved]);

  const commit = () => {
    const next = name.trim();
    setName(next);
    if (next !== saved) saveSetting(OWNER_NAME, next);
  };

  const counts = [
    { n: accounts.filter((a) => !a.archived).length, one: 'account', many: 'accounts' },
    { n: categories.length, one: 'category', many: 'categories' },
    { n: labels.length, one: 'label', many: 'labels' },
    { n: plans.length, one: 'planned payment', many: 'planned payments' },
    { n: templates.length, one: 'template', many: 'templates' },
  ];

  return (
    <>
      <Card className="profile-card">
        <div className="profile-top">
          <span className="settings-avatar is-large" aria-hidden>{initialOf(name)}</span>
          <div>
            <strong className="profile-name">{name.trim() || OWNER_FALLBACK}</strong>
            <p className="profile-sub">The sidebar wears this name in place of flow’s.</p>
          </div>
        </div>
        <div className="data-actions">
          <div className="data-row">
            <div>
              <strong>Name</strong>
              <p>What the app calls you. Left blank, it says flow.</p>
            </div>
            <TextInput
              className="name-input"
              value={name}
              placeholder={OWNER_FALLBACK}
              maxLength={40}
              aria-label="Your name"
              onChange={(e) => setName(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
            />
          </div>
        </div>
      </Card>

      <Card>
        <CardHead title="In this book" hint="Kept on this device, and shared with your other one if you share it" />
        <div className="book-counts">
          {counts.map((c) => (
            <div key={c.one} className="book-count">
              <strong>{c.n.toLocaleString('en-IN')}</strong>
              <span>{c.n === 1 ? c.one : c.many}</span>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}

/* ------------------------------------------------------------ appearance */

const MODES: { value: ModeChoice; label: string; icon: string }[] = [
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
  { value: 'auto', label: 'Auto', icon: 'sun-moon' },
];

/** `19:00` as 7:00 PM, the way the device's own clock would say it. */
function clock(time: string) {
  const [h, m] = time.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function AppearancePanel() {
  const { display, setDisplay, theme } = useStore();
  const phone = useMediaQuery(PHONE);
  const darkInUse = theme !== 'light';

  return (
    <>
      <Card>
        <CardHead title="Light or dark" hint="Pick one, or Auto to follow this device or a pair of times" />
        <div className="mode-pick">
          <Segmented<ModeChoice>
            options={MODES}
            value={display.mode}
            onChange={(mode) => setDisplay({ mode })}
            name="display-mode"
          />
          <AnimatePresence initial={false}>
            {display.mode === 'auto' && (
              <motion.div
                key="auto"
                className="auto-follow"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2 }}
              >
                <OptionCards<Follow>
                  name="auto-follows"
                  className="is-pair"
                  options={[
                    {
                      value: 'system', label: 'This device',
                      hint: phone ? 'Follows the iPhone’s own setting' : 'Follows System Settings',
                      preview: <span className="follow-icon"><Icon name="monitor" size={18} /></span>,
                    },
                    {
                      value: 'hours', label: 'Set hours',
                      hint: `Dark ${clock(display.hours.from)} to ${clock(display.hours.to)}`,
                      preview: <span className="follow-icon"><Icon name="clock-3" size={18} /></span>,
                    },
                  ]}
                  value={display.follow}
                  onChange={(follow) => setDisplay({ follow })}
                />
                {display.follow === 'hours' && (
                  <div className="follow-hours">
                    <label>
                      <span>Dark from</span>
                      <input
                        type="time"
                        className="input"
                        value={display.hours.from}
                        onChange={(e) => e.target.value && setDisplay({ hours: { ...display.hours, from: e.target.value } })}
                      />
                    </label>
                    <label>
                      <span>Light from</span>
                      <input
                        type="time"
                        className="input"
                        value={display.hours.to}
                        onChange={(e) => e.target.value && setDisplay({ hours: { ...display.hours, to: e.target.value } })}
                      />
                    </label>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </Card>

      <Card>
        <CardHead
          title="Dark theme"
          hint="What dark looks like, whenever it is dark"
          action={darkInUse ? (
            <span className="in-use"><Icon name="moon" size={12} /> In use</span>
          ) : undefined}
        />
        <OptionCards<DarkTheme>
          name="dark-theme"
          className="is-triple"
          options={DARK_THEMES.map((t) => ({
            ...t,
            className: `theme-${t.value}`,
            preview: <span className="theme-preview"><i /><i /><i /></span>,
          }))}
          value={display.dark}
          onChange={(dark) => setDisplay({ dark, mode: display.mode === 'light' ? 'dark' : display.mode })}
        />
      </Card>

      <Card>
        <CardHead title="Accent" hint="The colour of what is selected, focused or in progress" />
        <div className="accent-dots" role="radiogroup" aria-label="Accent colour">
          {ACCENTS.map((a) => {
            const on = display.accent === a.value;
            return (
              <button
                key={a.value}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={a.label}
                title={a.label}
                className={`accent-dot accent-${a.value} ${on ? 'is-active' : ''}`}
                onClick={() => setDisplay({ accent: a.value as Accent })}
              >
                {on && <Icon name="check" size={15} strokeWidth={3} />}
              </button>
            );
          })}
        </div>
        <p className="settings-foot">
          {ACCENTS.find((a) => a.value === display.accent)?.label}. Money in and out keep their own colours.
        </p>
      </Card>

      <Card>
        <CardHead title="Background" hint="The page drawn on paper, or flat" />
        <OptionCards<'grain' | 'flat'>
          name="grain"
          className="is-pair"
          options={[
            { value: 'grain', label: 'Paper', hint: 'A fine grain, like paper', preview: <span className="grain-preview is-grain"><i /></span> },
            { value: 'flat', label: 'Flat', hint: 'One even colour', preview: <span className="grain-preview"><i /></span> },
          ]}
          value={display.grain ? 'grain' : 'flat'}
          onChange={(v) => setDisplay({ grain: v === 'grain' })}
        />
      </Card>

      {!phone && (
        <Card>
          <CardHead title="Page width" hint="How wide a page grows in a big window" />
          <OptionCards<Width>
            name="width"
            className="is-triple"
            options={WIDTHS.map((w) => ({
              ...w,
              className: `width-${w.value}`,
              preview: <span className="width-preview"><i /></span>,
            }))}
            value={display.width}
            onChange={(width) => setDisplay({ width })}
          />
        </Card>
      )}
    </>
  );
}

/* ------------------------------------------------------------ accessibility */

function AccessibilityPanel() {
  const { display, setDisplay } = useStore();
  const following = 'Following this device';
  return (
    <>
      <Card>
        <CardHead title="Reading" hint="Each card is set in its own face. Size zooms everything, on this device only." />
        <OptionCards<Font>
          name="font"
          className="is-triple"
          options={FONTS.map((f) => ({
            ...f,
            className: `font-${f.value}`,
            preview: (
              <span className="font-preview" aria-hidden>
                <strong>₹1,250.80</strong>
                <span>Il1 O0 rn</span>
              </span>
            ),
          }))}
          value={display.font}
          onChange={(font) => setDisplay({ font })}
        />
        <div className="settings-sub">
          <span className="settings-sub-label">
            <Icon name="a-large-small" size={16} />
            Size
          </span>
          <Segmented<string>
            options={SCALES.map((s) => ({ value: String(s.value), label: s.label }))}
            value={String(display.scale)}
            onChange={(next) => setDisplay({ scale: Number(next) as Scale })}
            name="ui-scale"
            size="sm"
          />
        </div>
      </Card>

      <Card>
        <CardHead
          title="Display"
          hint="Contrast, motion and glass follow this device until turned on here"
        />
        <div className="option-cards is-quad">
          <ToggleCard
            label="Colour-blind safe"
            onHint="Blue in, orange out"
            offHint="Green in, red out"
            on={display.vision}
            onToggle={(vision) => setDisplay({ vision })}
            preview={<span className={`access-preview is-vision ${display.vision ? 'is-safe' : ''}`}><i /><i /></span>}
          />
          <ToggleCard
            label="More contrast"
            onHint="Darker text, firmer lines"
            offHint={following}
            on={display.contrast === 'on'}
            onToggle={(on) => setDisplay({ contrast: on ? 'on' : 'auto' })}
            preview={<span className="access-preview is-contrast"><i /><i /><i /></span>}
          />
          <ToggleCard
            label="Less motion"
            onHint="No springs, slides or fades"
            offHint={following}
            on={display.motion === 'on'}
            onToggle={(on) => setDisplay({ motion: on ? 'on' : 'auto' })}
            preview={<span className="access-preview is-motion"><i /><i /><i /></span>}
          />
          <ToggleCard
            label="Less glass"
            onHint="Bars and buttons drawn solid"
            offHint={following}
            on={display.glass === 'on'}
            onToggle={(on) => setDisplay({ glass: on ? 'on' : 'auto' })}
            preview={<span className="access-preview is-glass"><i /><b /></span>}
          />
        </div>
        {onIOS && (
          // The phone's own Liquid Glass: the bar behind the head, the
          // buttons and the Dashboard's switch. The tab bar's is UIKit's.
          <div className="settings-sub">
            <span className="settings-sub-label">
              <Icon name="sparkles" size={16} />
              Liquid Glass
            </span>
            <Segmented<Liquid>
              options={LIQUIDS}
              value={display.liquid}
              onChange={(liquid) => setDisplay({ liquid })}
              name="liquid-glass"
              size="sm"
            />
          </div>
        )}
      </Card>
    </>
  );
}

/* ------------------------------------------------------------ transactions */

function TransactionsPanel() {
  const { settings, saveSetting } = useStore();
  const international = settings[NUMBER_FORMAT] === 'international';
  const sunday = settings[WEEK_START] === 'sun';
  return (
    <>
      <Card className="setting-card">
        <div className="data-actions">
          <SwitchRow
            title="Ask for a note"
            on={settings[REQUIRE_NOTE] === '1'}
            onChange={(on) => saveSetting(REQUIRE_NOTE, on ? '1' : '0')}
          >
            New transactions can’t be saved without one. Existing ones are left
            as they are.
          </SwitchRow>
          <SwitchRow
            title="Auto-log from the Inbox"
            on={settings[CAPTURE_AUTO] !== '0'}
            onChange={(on) => saveSetting(CAPTURE_AUTO, on ? '1' : '0')}
          >
            When Claude is sure what a Siri, Shortcuts or share-sheet capture is,
            it is logged without asking. Anything it isn’t sure of waits in the
            Inbox either way.
          </SwitchRow>
        </div>
      </Card>

      <Card>
        <CardHead title="Numbers" hint="How amounts are grouped, here and in short figures on charts" />
        <OptionCards<'indian' | 'international'>
          name="number-format"
          className="is-pair"
          options={[
            {
              value: 'indian', label: 'Indian', hint: 'Lakhs and crores',
              preview: <span className="number-preview"><strong>₹12,34,567</strong><span>₹12.3L · ₹1.2Cr</span></span>,
            },
            {
              value: 'international', label: 'International', hint: 'Thousands and millions',
              preview: <span className="number-preview"><strong>₹1,234,567</strong><span>₹1.2M · ₹12M</span></span>,
            },
          ]}
          value={international ? 'international' : 'indian'}
          onChange={(v) => saveSetting(NUMBER_FORMAT, v)}
        />
      </Card>

      <Card className="setting-card">
        <div className="data-actions">
          <ControlRow title="Week starts on" hint="For every calendar: the date picker, Planned and the month’s rhythm.">
            <Segmented<'mon' | 'sun'>
              options={[{ value: 'mon', label: 'Monday' }, { value: 'sun', label: 'Sunday' }]}
              value={sunday ? 'sun' : 'mon'}
              onChange={(v) => saveSetting(WEEK_START, v)}
              name="week-start"
              size="sm"
            />
          </ControlRow>
        </div>
      </Card>
    </>
  );
}

/* ------------------------------------------------------------ privacy */

function PrivacyPanel() {
  const { settings, saveSetting } = useStore();
  return (
    <Card className="setting-card">
      <div className="data-actions">
        <SwitchRow
          title="Hide amounts"
          on={settings[HIDE_AMOUNTS] === '1'}
          onChange={(on) => saveSetting(HIDE_AMOUNTS, on ? '1' : '0')}
        >
          Every figure on screen becomes
          <strong className="setting-sample"> ₹•,••,•••</strong>. Nothing in
          your book changes, and what you type stays visible to you.
        </SwitchRow>
        <SwitchRow
          title="Hide them each time flow opens"
          on={settings[HIDE_ON_OPEN] === '1'}
          onChange={(on) => saveSetting(HIDE_ON_OPEN, on ? '1' : '0')}
        >
          However they were left, amounts start hidden on every launch. Show them
          for a sitting with the switch above, or from ⌘K on the Mac.
        </SwitchRow>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------ about */

function AboutPanel() {
  const { display, setDisplay, toast } = useStore();
  const [version, setVersion] = useState('');
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    getVersion().then(setVersion).catch(() => setVersion('dev'));
  }, []);

  const where = !isDesktop
    ? 'a browser'
    : /iPhone|iPad|iPod/.test(navigator.userAgent) ? 'this iPhone' : 'this Mac';
  const changed = JSON.stringify(display) !== JSON.stringify(DEFAULT_DISPLAY);

  return (
    <>
      <Card>
        <div className="about-app">
          <span className="about-mark" aria-hidden>f</span>
          <div>
            <strong>flow {version}</strong>
            <p>Your money, kept on {where}. Nothing leaves it except what you send to Claude.</p>
          </div>
        </div>
      </Card>

      <Card className="setting-card">
        <div className="data-actions">
          <div className="data-row">
            <div>
              <strong>Put the look back as it came</strong>
              <p>Appearance and accessibility, on this device: light, flow blue, paper, General Sans at 100%.</p>
            </div>
            <Button icon="undo-2" disabled={!changed} onClick={() => setConfirm(true)}>
              Reset
            </Button>
          </div>
        </div>
      </Card>

      <Confirm
        open={confirm}
        title="Reset how flow looks?"
        confirmLabel="Reset"
        icon="undo-2"
        tone="primary"
        onConfirm={() => {
          setConfirm(false);
          setDisplay(DEFAULT_DISPLAY);
          toast('Appearance and accessibility are back as they came');
        }}
        onCancel={() => setConfirm(false)}
      >
        Only how the app is drawn on this device. Your book and its settings are
        left as they are.
      </Confirm>
    </>
  );
}

/* ------------------------------------------------------------ sync, backups, Claude, data */

/** "Just now", "4 min ago", or a day and a time. */
function ago(iso: string | null) {
  if (!iso) return null;
  const at = Date.parse(iso);
  const mins = Math.round((Date.now() - at) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  return whenTaken(at);
}

/**
 * Wi-Fi sync: the phone and the Mac bring the shared book level with each
 * other directly whenever they are on the same network. The Mac listens and
 * shows a pairing code; the phone pairs, then syncs on Sync now and on its
 * own. See docs/wifi-sync.md.
 */
function WifiCard() {
  const { toast } = useStore();
  const [status, setStatus] = useState<WifiStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [found, setFound] = useState<WifiFound[] | null>(null);
  const [target, setTarget] = useState('');
  const [code, setCode] = useState('');
  const [ask, setAsk] = useState(false);
  const [confirm, setConfirm] = useState<WifiKeep | null>(null);
  const [forget, setForget] = useState<string | null>(null);

  const refresh = () => api.wifiStatus().then(setStatus).catch(() => setStatus(null));
  useEffect(() => {
    refresh();
    return onWifiRound(refresh);
  }, []);
  // A code counts down on the Mac and closes itself once a phone pairs, and
  // a round may be running: both are worth watching while they last.
  const live = !!status?.pairing || !!status?.syncing;
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(refresh, 1500);
    return () => window.clearInterval(t);
  }, [live]);

  const run = async (key: string, f: () => Promise<void>) => {
    setBusy(key);
    try {
      await f();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const syncNow = (keep?: WifiKeep) =>
    run('sync', async () => {
      try {
        const r = await api.wifiSync(keep);
        setAsk(false);
        const bits = [
          r.applied > 0 && `${r.applied} ${r.applied === 1 ? 'change' : 'changes'} applied`,
          r.held > 0 && `${r.held} held for you to look at`,
          r.caughtUp && 'this device is up to date',
        ].filter(Boolean);
        toast(bits.length ? `Synced with ${r.peer}: ${bits.join(', ')}` : `Synced with ${r.peer}. Nothing new.`);
      } catch (err) {
        if (String(err).includes(WIFI_BOTH_OWNERS)) {
          setAsk(true);
          return;
        }
        throw err;
      }
    });

  if (!status) {
    return (
      <Card>
        <CardHead title="Wi-Fi sync" hint="Not on this device" />
        <p className="settings-foot">Wi-Fi sync runs in the app on your iPhone and your Mac.</p>
      </Card>
    );
  }

  const mac = status.listening !== null;
  const where = status.listening
    ? [status.listening.host, status.listening.addr].filter(Boolean).join(' · ')
    : '';

  /* ---- the Mac: listens, shows a code, lists who is paired */
  if (mac) {
    return (
      <Card>
        <CardHead title="Wi-Fi sync" hint={where ? `Listening on ${where}` : 'Listening'} />
        <div className="data-actions">
          {status.pairing ? (
            <div className="data-row wifi-pairing">
              <div>
                <strong>Enter this code on your iPhone</strong>
                <p className="wifi-code" aria-label={`Code ${status.pairing.code.split('').join(' ')}`}>
                  {status.pairing.code.slice(0, 3)} {status.pairing.code.slice(3)}
                </p>
                <p>
                  On the iPhone: Settings › Shared book › Pair with your Mac. If it
                  doesn't find this Mac, type {status.listening?.host ?? status.listening?.addr}
                  {status.listening && status.listening.port !== 47821 ? `:${status.listening.port}` : ''}.
                  Good for {Math.ceil(status.pairing.secondsLeft / 60)} more{' '}
                  {Math.ceil(status.pairing.secondsLeft / 60) === 1 ? 'minute' : 'minutes'}.
                </p>
              </div>
              <Button icon="x" onClick={() => run('stop', () => api.wifiStopPairing())}>Cancel</Button>
            </div>
          ) : (
            <div className="data-row">
              <div>
                <strong>Pair a phone</strong>
                <p>Shows a six-digit code to enter on your iPhone. Once only.</p>
              </div>
              <Button
                icon="smartphone"
                onClick={() => run('pair', async () => void (await api.wifiStartPairing()))}
                disabled={busy !== null}
              >
                Pair a phone
              </Button>
            </div>
          )}
          {status.peers.map((p) => (
            <div className="data-row" key={p.id}>
              <div>
                <strong>{p.name}</strong>
                <p>
                  {p.lastError
                    ? `Last try failed: ${p.lastError}`
                    : p.lastSync
                      ? `Last synced ${ago(p.lastSync)}`
                      : 'Paired. Waiting for its first sync.'}
                </p>
              </div>
              <Button icon="x" onClick={() => setForget(p.id)} disabled={busy !== null}>Forget</Button>
            </div>
          ))}
        </div>
        <p className="settings-foot">
          Your iPhone syncs with this Mac whenever both are on the same Wi-Fi and
          flow is open here. Everything sent between them is encrypted with a key
          only these two devices have.
        </p>
        <ForgetConfirm id={forget} onDone={() => { setForget(null); refresh(); }} />
      </Card>
    );
  }

  /* ---- the phone: pairs, then syncs */
  const peer = status.peers[0];
  if (!peer) {
    const find = () =>
      run('find', async () => {
        const list = await api.wifiBrowse();
        setFound(list);
        if (list.length >= 1 && !target) setTarget(`${list[0].host}:${list[0].port}`);
      });
    return (
      <Card>
        <CardHead title="Wi-Fi sync" hint="Not paired" />
        <div className="data-actions">
          <div className="data-row">
            <div>
              <strong>Pair with your Mac</strong>
              <p>On the Mac, open Settings › Shared book and choose Pair a phone. Both need to be on the same Wi-Fi.</p>
            </div>
            <Button icon="search" onClick={find} disabled={busy !== null}>
              {busy === 'find' ? 'Looking…' : 'Find Mac'}
            </Button>
          </div>
          {found && found.length === 0 && (
            <p className="settings-foot">
              No Mac found. Check flow is open on it, or type the address the Mac shows under its code.
            </p>
          )}
          {found && found.length > 1 && (
            <div className="wifi-found">
              {found.map((f) => {
                const t = `${f.host}:${f.port}`;
                return (
                  <Button key={t} icon={target === t ? 'check' : 'laptop'} onClick={() => setTarget(t)}>
                    {f.name}
                  </Button>
                );
              })}
            </div>
          )}
          <div className="wifi-form">
            <TextInput
              placeholder="Mac's address, e.g. Rajs-MacBook.local"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <TextInput
              placeholder="Six-digit code"
              inputMode="numeric"
              maxLength={7}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <Button
              tone="primary"
              icon="wifi"
              disabled={busy !== null || !target.trim() || code.replace(/\D/g, '').length !== 6}
              onClick={() =>
                run('pairing', async () => {
                  const name = await api.wifiPair(target, code);
                  setCode('');
                  toast(`Paired with ${name}`);
                  await refresh();
                  // The first round: it asks which book to keep if both hold one.
                  void syncNow();
                })
              }
            >
              {busy === 'pairing' ? 'Pairing…' : 'Pair'}
            </Button>
          </div>
        </div>
      </Card>
    );
  }

  const state = status.syncing || busy === 'sync'
    ? 'Syncing…'
    : peer.lastError
      ? `Last try failed: ${peer.lastError}`
      : peer.lastSync
        ? `Last synced ${ago(peer.lastSync)}`
        : 'Paired. Not synced yet.';
  return (
    <Card>
      <CardHead title="Wi-Fi sync" hint={`Paired with ${peer.name}`} />
      <div className="data-actions">
        <div className="data-row">
          <div>
            <strong>{peer.name}</strong>
            <p>{state}</p>
          </div>
          <Button icon="refresh-cw" onClick={() => syncNow()} disabled={busy !== null || status.syncing}>
            {busy === 'sync' ? 'Syncing…' : 'Sync now'}
          </Button>
        </div>
        {ask && (
          <div className="data-row wifi-ask">
            <div>
              <strong>Both devices have a book of their own</strong>
              <p>
                Choose which one to keep the Mac's book on. Whatever is on this
                iPhone now is replaced by the Mac's book either way.
              </p>
              <div className="wifi-choices">
                <Button icon="laptop" onClick={() => setConfirm('there')} disabled={busy !== null}>
                  Keep it on the Mac
                </Button>
                <Button icon="smartphone" onClick={() => setConfirm('move')} disabled={busy !== null}>
                  Move it to this iPhone
                </Button>
              </div>
            </div>
          </div>
        )}
        <div className="data-row">
          <div>
            <strong>Sync automatically</strong>
            <p>
              When the app opens, a few seconds after a change, and every few
              minutes while it is open, whenever the Mac is on the same Wi-Fi.
              {!peer.lastSync && ' Starts after the first Sync now.'}
            </p>
          </div>
          <Switch
            on={status.auto}
            ariaLabel="Sync automatically"
            onChange={(on) => run('auto', () => api.wifiSetAuto(on))}
          />
        </div>
        <div className="data-row">
          <div>
            <strong>Forget {peer.name}</strong>
            <p>Stops syncing. Pair again from the Mac to start over.</p>
          </div>
          <Button icon="x" onClick={() => setForget(peer.id)} disabled={busy !== null}>Forget</Button>
        </div>
      </div>
      <Confirm
        open={confirm !== null}
        title={confirm === 'move' ? 'Move the book to this iPhone?' : 'Keep the book on the Mac?'}
        confirmLabel={confirm === 'move' ? 'Move it here' : 'Keep it on the Mac'}
        onConfirm={() => {
          const keep = confirm;
          setConfirm(null);
          if (keep) syncNow(keep);
        }}
        onCancel={() => setConfirm(null)}
      >
        {confirm === 'move'
          ? `${peer.name} hands its book over and this iPhone holds it from now on. The Mac keeps working on a copy and sends its changes here. What is on this iPhone now is replaced.`
          : `${peer.name} keeps holding the book. This iPhone works on a copy and sends its changes to the Mac. What is on this iPhone now is replaced.`}
      </Confirm>
      <ForgetConfirm id={forget} onDone={() => { setForget(null); refresh(); }} />
    </Card>
  );
}

function ForgetConfirm({ id, onDone }: { id: string | null; onDone: () => void }) {
  const { toast } = useStore();
  return (
    <Confirm
      open={id !== null}
      title="Forget this device?"
      confirmLabel="Forget"
      onConfirm={() => {
        if (id) {
          api.wifiForget(id)
            .then(() => toast('Forgotten. Pair again to sync.'))
            .catch((err) => toast(String(err), 'error'))
            .finally(onDone);
        }
      }}
      onCancel={onDone}
    >
      The two stop syncing over Wi-Fi. Both books stay as they are.
    </Confirm>
  );
}

/** Where the companion folder is kept. */
const COMPANION_DIR = 'companion_dir';

/**
 * The book shared between the iPhone and the Mac: which one holds it, the
 * folder they share, and moving it from one to the other. See
 * docs/companion.md.
 */
function ShareCard() {
  const { toast, saveSetting } = useStore();
  const [status, setStatus] = useState<CompanionStatus | null>(null);
  const [busy, setBusy] = useState<'hand' | 'take' | null>(null);
  const [confirm, setConfirm] = useState<'hand' | 'take' | null>(null);

  const refresh = () => api.companionStatus().then(setStatus).catch(() => setStatus(null));
  useEffect(() => {
    refresh();
  }, []);

  const pickFolder = async () => {
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked !== 'string') return;
    await saveSetting(COMPANION_DIR, picked);
    refresh();
  };

  const run = async (which: 'hand' | 'take') => {
    setBusy(which);
    try {
      if (which === 'hand') {
        await api.companionHandOver();
        toast('Book handed over. This device now reads the other one\'s copy.');
      } else {
        await api.companionTakeOver();
      }
      // Everything on screen may be from the book that was just replaced.
      window.location.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
      setBusy(null);
    }
  };

  if (!status) {
    return (
      <Card>
        <CardHead title="Shared book" hint="Not on this device" />
        <p className="settings-foot">
          Sharing one book between your iPhone and your Mac is set up from the
          app on either of them, not from a browser.
        </p>
      </Card>
    );
  }
  const owner = status.role === 'owner';
  return (
    <Card>
      <CardHead
        title="Shared book"
        hint={owner ? 'This device holds the book' : 'This device works on a copy'}
      />
      <div className="data-actions">
        <div className="data-row">
          <div>
            <strong>Shared folder</strong>
            <p>{status.dir ?? 'Not set. The book stays on this device only.'}</p>
          </div>
          <Button icon="folder" onClick={pickFolder} disabled={busy !== null}>
            {status.dir ? 'Change' : 'Choose folder'}
          </Button>
        </div>
        {status.dir && owner && (
          <div className="data-row">
            <div>
              <strong>Hand the book over</strong>
              <p>
                Publishes a last copy for your other device to take. After that,
                this one keeps working on a copy and sends its changes across.
              </p>
            </div>
            <Button icon="smartphone" onClick={() => setConfirm('hand')} disabled={busy !== null}>
              {busy === 'hand' ? 'Handing over…' : 'Hand over'}
            </Button>
          </div>
        )}
        {status.dir && (
          <div className="data-row">
            <div>
              <strong>Hold the book here</strong>
              <p>
                {owner
                  ? 'Replaces what is on this device with the copy in the shared folder.'
                  : 'Takes the copy in the shared folder as this device\'s book, once the other device has handed it over.'}
              </p>
            </div>
            <Button icon="download" onClick={() => setConfirm('take')} disabled={busy !== null}>
              {busy === 'take' ? 'Taking over…' : 'Take over'}
            </Button>
          </div>
        )}
      </div>

      <Confirm
        open={confirm !== null}
        title={confirm === 'hand' ? 'Hand the book to your other device?' : 'Hold the book on this device?'}
        confirmLabel={confirm === 'hand' ? 'Hand over' : 'Take over'}
        onConfirm={() => {
          const which = confirm;
          setConfirm(null);
          if (which) run(which);
        }}
        onCancel={() => setConfirm(null)}
      >
        {confirm === 'hand'
          ? 'Do this on the device that holds the book now, then take over on the other one. Your changes here keep working and are sent across.'
          : 'The copy in the shared folder becomes the book of record here. What is on this device now is replaced.'}
      </Confirm>
    </Card>
  );
}

/** "Today", "Yesterday", "Monday" within the week, or "27 Nov". */
function dayOf(at: number) {
  const d = new Date(at);
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const ago = Math.round((today - day) / 86_400_000);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  if (ago > 1 && ago < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, {
    day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

const timeOf = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** "Today, 12:00 AM", "Yesterday, 12:03 AM" or "27 Nov, 9:41 PM". */
const whenTaken = (at: number) => `${dayOf(at)}, ${timeOf(at)}`;

function size(bytes: number) {
  return bytes < 1_048_576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`;
}

/** How many of the newest copies show before "Show all". */
const FIRST = 5;

/**
 * The daily copies kept on this device, and a way back to any of them. Two
 * cards: how things stand (the last copy, and one taken now), then the
 * copies themselves as a plain list, each one a row to tap to put back.
 */
function BackupsCard() {
  const { toast } = useStore();
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [restore, setRestore] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  const refresh = () => api.backupStatus().then(setStatus).catch(() => setStatus(null));
  useEffect(() => {
    refresh();
  }, []);

  const now = async () => {
    setBusy('now');
    try {
      await api.backupNow();
      toast('Backed up');
      refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(null);
    }
  };

  const restoreIt = async (name: string) => {
    setBusy(name);
    try {
      const kept = await api.restoreBackup(name);
      toast(`Restored · the book that was here is kept as ${kept.split('/').pop()}`);
      window.location.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
      setBusy(null);
    }
  };

  const backups = status?.backups ?? [];
  const last = backups[0];
  const shown = all ? backups : backups.slice(0, FIRST);
  const picked = backups.find((b) => b.name === restore);
  /* A day and a half: the nightly copy plus the slack of opening the app late. */
  const fresh = last !== undefined && Date.now() - last.at < 36 * 3_600_000;
  const state = !last ? 'none' : fresh ? 'ok' : 'stale';

  return (
    <>
      <Card className="backup-hero">
        <div className="backup-status">
          <span className={`backup-badge is-${state}`}>
            <Icon name={state === 'ok' ? 'shield-check' : state === 'stale' ? 'alert-circle' : 'database-backup'} size={24} strokeWidth={2} />
          </span>
          <div className="backup-status-text">
            <small>{last ? 'Last backup' : 'Not backed up yet'}</small>
            <strong>{last ? whenTaken(last.at) : 'No copies on this device'}</strong>
            {status && (
              <span>
                {last ? `${size(last.bytes)} · ` : ''}
                {backups.length} of {status.keep} kept
              </span>
            )}
          </div>
        </div>
        <Button
          className="backup-now"
          tone="primary"
          icon="refresh-cw"
          onClick={now}
          disabled={busy !== null}
        >
          {busy === 'now' ? 'Backing up…' : 'Back up now'}
        </Button>
        <p className="backup-note">
          <Icon name="clock-3" size={14} />
          A copy is taken every day after midnight, or the next time you open
          flow if it was closed then.
        </p>
      </Card>

      {backups.length > 0 && (
        <Card className="backup-list-card" padded={false}>
          <header className="backup-list-head">
            <h3 className="card-title">On this device</h3>
            <span>{backups.length}</span>
          </header>
          <div className="backup-list">
            {shown.map((b, i) => (
              <button
                key={b.name}
                type="button"
                className="backup-row"
                onClick={() => setRestore(b.name)}
                disabled={busy !== null}
              >
                <span className="backup-row-icon">
                  <Icon name="database-backup" size={17} strokeWidth={2} />
                </span>
                <span className="backup-row-text">
                  <strong>
                    {dayOf(b.at)}
                    {i === 0 && <em>Latest</em>}
                  </strong>
                  <small>{timeOf(b.at)} · {size(b.bytes)}</small>
                </span>
                <span className="backup-row-action">
                  {busy === b.name ? 'Restoring…' : (
                    <>
                      <Icon name="corner-up-left" size={15} strokeWidth={2.2} />
                      Restore
                    </>
                  )}
                </span>
              </button>
            ))}
          </div>
          {backups.length > FIRST && (
            <button type="button" className="backup-more" onClick={() => setAll(!all)}>
              {all ? 'Show fewer' : `Show all ${backups.length}`}
              <Icon name="chevron-down" size={15} strokeWidth={2.2} className={all ? 'is-up' : ''} />
            </button>
          )}
        </Card>
      )}
      {backups.length > 0 && (
        <p className="settings-foot backup-foot">
          Restoring keeps the book you have now beside it, so a restore can
          itself be undone.
        </p>
      )}

      <Confirm
        open={restore !== null}
        title="Restore this backup?"
        confirmLabel="Restore"
        onConfirm={() => {
          const name = restore;
          setRestore(null);
          if (name) void restoreIt(name);
        }}
        onCancel={() => setRestore(null)}
      >
        Everything here is replaced with the backup taken
        {picked ? ` ${whenTaken(picked.at).replace(/^(Today|Yesterday)/, (m) => m.toLowerCase())}` : ''}.
        The book you have now is kept beside it, so this can be undone by
        reading that one back in.
      </Confirm>
    </>
  );
}

/**
 * The connection to Claude. Anthropic has no "Sign in with Claude" for an
 * app like this one, so there are two ways in: borrow the sign-in of
 * Anthropic's own CLI, which keeps no secret in flow at all, or paste an API
 * key, which goes into the macOS Keychain. The sign-in wins when both are
 * there.
 */
function ClaudePanel() {
  const { toast } = useStore();
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<'check' | 'save' | 'forget' | 'test' | null>(null);
  const [tested, setTested] = useState<string | null>(null);

  const refresh = async () => {
    setBusy('check');
    setTested(null);
    try {
      setStatus(await api.aiStatus());
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const saveKey = async () => {
    setBusy('save');
    try {
      await api.aiSaveKey(key);
      setKey('');
      toast('Key saved to the Keychain');
      setStatus(await api.aiStatus());
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(null);
    }
  };

  const forgetKey = async () => {
    setBusy('forget');
    try {
      await api.aiForgetKey();
      toast('Key removed from the Keychain');
      setStatus(await api.aiStatus());
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy('test');
    setTested(null);
    try {
      const model = await api.aiTest();
      setTested(`Connected · ${model}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(null);
    }
  };

  const using =
    status?.source === 'ant'
      ? 'your Anthropic sign-in'
      : status?.source === 'keychain'
        ? 'the API key in your Keychain'
        : status?.source === 'env'
          ? 'ANTHROPIC_API_KEY from the environment'
          : null;

  return (
    <>
    <Card>
      <CardHead
        title="Connection"
        hint={
          status === null
            ? 'Checking…'
            : using
              ? `Using ${using}`
              : 'Not connected'
        }
      />
      <div className="data-actions">
        <div className="data-row">
          <div>
            <strong>
              <span className={`ai-dot ${using ? 'is-on' : ''}`} />
              {using ? 'Ready for statements and Ask' : 'Claude isn\'t connected'}
            </strong>
            <p>
              {tested ??
                (status
                  ? `Statements and questions on Ask go to ${status.model}. Usage is billed to the Anthropic Console account you connect, not to a claude.ai plan.`
                  : 'Looking for a sign-in or a key…')}
            </p>
          </div>
          <div className="ai-settings-actions">
            <Button icon="refresh-cw" tone="ghost" onClick={refresh} disabled={busy !== null}>
              {busy === 'check' ? 'Checking…' : 'Check again'}
            </Button>
            <Button icon="shield-check" onClick={test} disabled={busy !== null || !using}>
              {busy === 'test' ? 'Testing…' : 'Test'}
            </Button>
          </div>
        </div>
      </div>
    </Card>

    <Card>
      <CardHead title="Sign in with Anthropic" hint="Recommended · no key stored in flow" />
      <div className="data-actions">
        <div className="data-row">
          <div>
            <strong>
              {status?.antSignedIn
                ? 'Signed in'
                : status?.antPath
                  ? 'The Anthropic CLI is installed, but not signed in'
                  : 'The Anthropic CLI isn\'t installed'}
            </strong>
            <p>
              {status?.antSignedIn
                ? `flow asks ant for a short-lived token each time it reads. The sign-in runs out after some weeks; run ant auth login again when it does.`
                : status?.antProblem ??
                  'flow can use the sign-in of Anthropic\'s own command-line tool, so you approve access in your browser instead of pasting a key.'}
            </p>
            {!status?.antSignedIn && (
              <ol className="ai-howto">
                {!status?.antPath && (
                  <li>
                    In Terminal: <code>brew install anthropics/tap/ant</code>
                  </li>
                )}
                <li>
                  Then: <code>ant auth login</code>, and approve in the browser tab that
                  opens
                </li>
                <li>Come back here and choose Check again</li>
              </ol>
            )}
          </div>
        </div>
      </div>
    </Card>

    <Card>
      <CardHead title="Or use an API key" hint="Kept in the macOS Keychain" />
      <div className="data-actions">
        {status?.hasKey ? (
          <div className="data-row">
            <div>
              <strong>A key is saved</strong>
              <p>
                {status.antSignedIn
                  ? 'Your sign-in is used first; the key is the fallback when it runs out.'
                  : 'flow reads statements with this key.'}
              </p>
            </div>
            <Button tone="danger" icon="trash-2" onClick={forgetKey} disabled={busy !== null}>
              {busy === 'forget' ? 'Removing…' : 'Remove key'}
            </Button>
          </div>
        ) : (
          <div className="data-row ai-key-row">
            <div>
              <strong>Paste a key</strong>
              <p>
                Create one at platform.claude.com under API keys. It never leaves this
                Mac except to talk to Anthropic.
              </p>
            </div>
            <form
              className="ai-key-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (key.trim()) void saveKey();
              }}
            >
              <TextInput
                type="password"
                value={key}
                placeholder="sk-ant-…"
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => setKey(e.target.value)}
              />
              <Button tone="primary" icon="key-round" type="submit" disabled={busy !== null || !key.trim()}>
                {busy === 'save' ? 'Saving…' : 'Save'}
              </Button>
            </form>
          </div>
        )}
      </div>
    </Card>
    </>
  );
}

function DataPanel() {
  const { resetAll, toast } = useStore();
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState<'export' | 'import' | null>(null);

  const today = new Date().toISOString().slice(0, 10);

  const exportBook = async () => {
    const to = await save({
      title: 'Where should the copy go?',
      defaultPath: `midas-${today}.sqlite3`,
      filters: [{ name: 'flow book', extensions: ['sqlite3'] }],
    });
    if (!to) return;
    setBusy('export');
    try {
      await api.exportBook(to);
      toast(`Copied to ${to.split('/').pop()}`);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(null);
    }
  };

  const importBook = async () => {
    const from = await open({
      title: 'Which book should be read in?',
      multiple: false,
      directory: false,
      filters: [{ name: 'flow book', extensions: ['sqlite3', 'db', 'sqlite'] }],
    });
    if (typeof from !== 'string') return;
    setBusy('import');
    try {
      const kept = await api.importBook(from);
      toast(`Book replaced · the old one is beside it as ${kept.split('/').pop()}`);
      // Everything on screen is from the book that has just been replaced.
      window.location.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
    <Card>
      <CardHead title="Your data" hint="Everything stays on this device" />
      <div className="data-actions">
        <div className="data-row">
          <div>
            <strong>Save a copy</strong>
            <p>
              Your whole book in one file: accounts, transactions, debts and
              holdings.
            </p>
          </div>
          <Button icon="download" onClick={exportBook} disabled={busy !== null}>
            {busy === 'export' ? 'Saving…' : 'Save a copy'}
          </Button>
        </div>
        <div className="data-row">
          <div>
            <strong>Read a book in</strong>
            <p>
              Replaces everything here with a copy you saved earlier. Your current
              book is kept alongside it as a backup.
            </p>
          </div>
          <Button icon="corner-up-left" onClick={importBook} disabled={busy !== null}>
            {busy === 'import' ? 'Reading…' : 'Read one in'}
          </Button>
        </div>
        <div className="data-row">
          <div>
            <strong>Start from scratch</strong>
            <p>Clears every account and transaction. This cannot be undone.</p>
          </div>
          <Button
            tone="danger"
            icon="trash-2"
            disabled={busy !== null}
            onClick={() => setConfirmReset(true)}
          >
            Clear everything
          </Button>
        </div>
      </div>

      <Confirm
        open={confirmReset}
        title="Erase everything in this book?"
        confirmLabel="Erase it all"
        onConfirm={() => {
          setConfirmReset(false);
          resetAll();
        }}
        onCancel={() => setConfirmReset(false)}
      >
        Every account, transaction, debt, holding and plan is deleted. This
        cannot be undone. Save a copy first.
      </Confirm>
    </Card>
    </>
  );
}
