import { CLAUDE_MODELS, isClaudeModel, type ClaudeModel } from '../lib/models';
import { Siri } from './Siri';
import { useEffect, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { getVersion } from '@tauri-apps/api/app';
import { GlassBack, PageTitle } from '../components/GlassBack';
import { StackOverlay } from '../components/StackOverlay';
import { Icon } from '../components/Icon';
import { useStackPage } from '../lib/stack';
import {
  Button, Card, CardHead, Confirm, Segmented, Switch, TextArea, TextInput,
} from '../components/ui';
import { open, save } from '@tauri-apps/plugin-dialog';
import { api, isDesktop } from '../lib/api';
import type {
  AiStatus, BackupStatus, CompanionConflict, WifiFound, WifiPeer, WifiReport, WifiStatus,
} from '../lib/types';
import QRCode from 'qrcode';
import { QrScanner } from '../components/QrScanner';
import { pairLink, readPairLink, targets } from '../lib/pairLink';
import { onWifiRound } from '../lib/wifiSync';
import {
  CAPTURE_AUTO, CLAUDE_RULES, HIDE_AMOUNTS, HIDE_ON_OPEN, NUMBER_FORMAT, OWNER_FALLBACK, OWNER_NAME, WATCH_MODEL,
  REQUIRE_NOTE, WEEK_START, useStore,
} from '../lib/store';
import {
  ACCENTS, DARK_THEMES, DEFAULT_DISPLAY, FONTS, LIQUIDS, SCALES, WIDTHS,
  type Accent, type DarkTheme, type Follow, type Font, type Liquid, type ModeChoice, type Scale,
  type Width,
} from '../lib/display';
import { onIOS } from '../lib/nativeTabs';
import { loadReminder, setReminder, showShortcuts, type Reminder } from '../lib/notify';
import { canRead, contactsAccess, contactsAvailable, type ContactsStatus } from '../lib/contacts';
import { PersonAvatar } from '../components/People';
import { spring } from '../lib/motion';
import { PHONE, useMediaQuery } from '../lib/media';
import { MailPanel } from './settings/MailPanel';
import { UsagePanel } from './settings/UsagePanel';

/* ------------------------------------------------------------ the sections

   A place each rather than three tabs: what is being set is many different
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
  | 'transactions' | 'captures' | 'email' | 'contacts' | 'privacy'
  | 'claude' | 'rules' | 'usage' | 'sync' | 'backups' | 'data'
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
    { value: 'email', label: 'Email', icon: 'mail', tint: '#1f8fff',
      blurb: 'Receipts and bank alerts out of your Gmail and iCloud mail, matched to your payments.' },
    { value: 'contacts', label: 'Contacts', icon: 'contact-round', tint: '#8e8e93',
      blurb: 'The people you pay, split with and lend to, with their faces from your iPhone.' },
    { value: 'privacy', label: 'Privacy', icon: 'eye-off', tint: '#636366',
      blurb: 'What the screen shows to whoever else is looking at it.' },
  ],
  [
    { value: 'claude', label: 'Claude', icon: 'sparkles', tint: '#d97757',
      blurb: 'How flow reaches Claude to read your statements and answer questions on Ask.' },
    { value: 'rules', label: 'Claude rules', icon: 'scroll-text', tint: '#c2410c',
      blurb: 'Rules Claude follows every time: on Ask, from Siri, the Watch, the Dynamic Island and the share sheet, and reading statements.' },
    { value: 'usage', label: 'Claude usage', icon: 'coins', tint: '#a16207',
      blurb: 'What flow has asked of Claude, and what it came to in API credits.' },
    { value: 'sync', label: 'Sync', icon: 'monitor-smartphone', tint: '#34c759',
      blurb: 'One book on your iPhone, kept in step with your Macs over Wi-Fi.' },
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
    case 'captures': return <><LogAnywhereCard /><Siri embedded /></>;
    case 'email': return <MailPanel />;
    case 'privacy': return <PrivacyPanel />;
    case 'contacts': return <ContactsPanel />;
    case 'claude': return <ClaudePanel />;
    case 'rules': return <RulesPanel />;
    case 'usage': return <UsagePanel />;
    case 'sync': return <SyncCard />;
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
  const { display, settings, people } = useStore();
  let text = '';
  if (section === 'appearance') {
    text = display.mode === 'auto' ? 'Auto' : display.mode === 'dark'
      ? DARK_THEMES.find((t) => t.value === display.dark)?.label ?? 'Dark'
      : 'Light';
  } else if (section === 'privacy') {
    text = settings[HIDE_AMOUNTS] === '1' ? 'Hidden' : '';
  } else if (section === 'contacts') {
    text = people.length ? String(people.length) : '';
  } else if (section === 'rules') {
    const n = splitRules(settings[CLAUDE_RULES] ?? '').length;
    text = n ? String(n) : 'None';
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
  const { settings, saveSetting } = useStore();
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


  return (
    <>
      <Card className="profile-card">
        <div className="profile-top">
          <span className="settings-avatar is-large" aria-hidden>{initialOf(name)}</span>
          <div>
            <strong className="profile-name">{name.trim() || OWNER_FALLBACK}</strong>
            <p className="profile-sub">Shown in the menu in place of flow’s name.</p>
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

/* ------------------------------------------------------------ log from anywhere */

/**
 * The iPhone's own ways in, beside Siri: an evening reminder you can answer
 * from the notification, and the two set-ups iOS keeps for itself (a
 * Shortcuts automation for bank messages, and Back Tap), which Flow can only
 * explain, step by step.
 */
function LogAnywhereCard() {
  const { toast } = useStore();
  const [reminder, setReminderState] = useState<Reminder>(loadReminder);
  if (!onIOS) return null;

  const change = async (next: Reminder) => {
    const was = reminder;
    setReminderState(next);
    const ok = await setReminder(next);
    if (!ok) {
      setReminderState(was);
      toast('flow isn’t allowed to send notifications. Turn them on in Settings → Notifications → flow.', 'error');
    }
  };

  return (
    <>
      <Card className="setting-card">
        <CardHead title="Notifications" hint="Answer them without opening flow" />
        <div className="data-actions">
          <SwitchRow title="Evening reminder" on={reminder.on} onChange={(on) => void change({ ...reminder, on })}>
            “Anything to log today?” Hold it to type or say what you spent, and Claude
            logs it. Open Inbox goes to what’s waiting. Bank messages the SMS
            automation saves get a notification too, with Log it now and Not a payment.
          </SwitchRow>
          {reminder.on && (
            <ControlRow title="Remind me at">
              <input
                type="time"
                className="input"
                value={reminder.time}
                onChange={(e) => e.target.value && void change({ ...reminder, time: e.target.value })}
              />
            </ControlRow>
          )}
        </div>
      </Card>

      <Card className="setting-card">
        <CardHead title="Shortcuts" hint="Ready-made, already installed with flow" />
        <p className="setting-foot">
          Tell flow, Log a spend, Log income and Log bank message work with Siri and Spotlight
          from the start. Open them to add one to the Home Screen or make the bank SMS
          automation.
        </p>
        <p className="setting-foot">
          <strong>Back Tap a screenshot.</strong> In Shortcuts, make a shortcut with Take
          Screenshot, then flow’s Read screenshot. Then in Settings → Accessibility → Touch →
          Back Tap, set Double Tap to it. Claude reads the screen and logs it, and the Dynamic
          Island shows what went in. When something needs a look, Add context lets you say it.
        </p>
        <p className="setting-foot">
          <strong>Say an expense.</strong> Add flow’s Say an expense widget to the Home Screen,
          or its control to Control Center or the Action button. Tap it, speak, and tap stop in
          the Island.
        </p>
        <div className="setting-cta">
          <Button tone="primary" icon="sparkles" onClick={() => void showShortcuts()}>
            See flow’s shortcuts
          </Button>
        </div>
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

/* ------------------------------------------------------------ contacts */

function ContactsPanel() {
  const { people, deletePerson, refreshContacts, toast } = useStore();
  const [status, setStatus] = useState<ContactsStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    contactsAccess().then(setStatus);
  }, []);
  const readable = status !== null && canRead(status);

  const allow = async () => {
    const next = await contactsAccess(true);
    setStatus(next);
    if (canRead(next)) await matchNow();
  };
  const matchNow = async () => {
    setBusy(true);
    try {
      const n = await refreshContacts();
      toast(n ? `${n} ${n === 1 ? 'person' : 'people'} brought up to date from Contacts` : 'Everyone is up to date');
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const linked = people.filter((p) => p.contactId);
  return (
    <>
      <Card>
        <CardHead
          title="Your iPhone's Contacts"
          hint={!contactsAvailable ? 'Read on your iPhone' : readable ? (status === 'limited' ? 'Some contacts' : 'On') : 'Off'}
        />
        <div className="data-actions">
          <div className="data-row">
            <div>
              <strong>
                <span className={`ai-dot ${readable ? 'is-on' : ''}`} />
                {!contactsAvailable
                  ? 'Contacts come from your iPhone'
                  : readable
                    ? 'flow can read your contacts'
                    : status === 'notDetermined'
                      ? 'flow hasn\'t asked yet'
                      : 'Turned off for flow'}
              </strong>
              <p>
                {!contactsAvailable
                  ? 'Choose people from Contacts on your iPhone. Their names, numbers and photos come to this Mac with the rest of the book each time it syncs.'
                  : readable
                    ? 'As you type who you paid, split with or lent to, matching contacts are offered with their photos. Names already in your book that match exactly one contact are linked when flow opens, and their photos kept up to date.'
                    : status === 'notDetermined'
                      ? 'Allow access to have contacts offered as you type a name. The Contacts button beside a name works without it: it only shares the one person you pick.'
                      : 'To have contacts offered as you type, turn on Contacts for flow in the iPhone\'s Settings app. The Contacts button beside a name still works.'}
              </p>
            </div>
            {contactsAvailable && (
              <div className="ai-settings-actions">
                {status === 'notDetermined' ? (
                  <Button icon="contact-round" onClick={allow}>Allow access</Button>
                ) : readable ? (
                  <Button icon="refresh-cw" tone="ghost" onClick={matchNow} disabled={busy}>
                    {busy ? 'Matching…' : 'Match now'}
                  </Button>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </Card>

      <Card>
        <CardHead
          title="People"
          hint={people.length ? `${linked.length} of ${people.length} linked to a contact` : undefined}
        />
        {people.length === 0 ? (
          <p className="people-empty">
            Nobody yet. Pick someone from Contacts on a debt, a split or a payee and they appear here.
          </p>
        ) : (
          <div className="people-list">
            {people.map((p) => (
              <div key={p.id} className="people-row">
                <PersonAvatar name={p.name} className="tx-avatar" />
                <div className="people-row-text">
                  <strong>{p.name}</strong>
                  <small>{[p.phone, p.email].filter(Boolean).join(' · ') || (p.contactId ? 'Linked' : 'Not linked')}</small>
                </div>
                <Button size="sm" tone="ghost" onClick={() => deletePerson(p.id)}>Unlink</Button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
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

/** What a held change was, in words. */
const HELD_WHAT: Record<string, string> = {
  save_transaction: 'An edit to a transaction',
  delete_transaction: 'A deleted transaction',
  delete_transactions: 'Deleted transactions',
  update_transactions: 'A change to several transactions',
  label_transactions: 'Labels on transactions',
  save_debt: 'An edit to a debt',
  delete_debt: 'A deleted debt',
  save_debt_payment: 'A repayment',
  delete_debt_payment: 'A deleted repayment',
  save_debt_addition: 'An addition to a debt',
  delete_debt_addition: 'A deleted debt addition',
  save_person_repayment: 'A repayment',
  delete_person_repayment: 'A deleted repayment',
  pay_plan: 'A plan marked paid',
  skip_plan: 'A plan skipped',
  save_account: 'An edit to an account',
  set_account_archived: 'An account archived or restored',
  delete_account: 'A deleted account',
  save_category: 'An edit to a category',
  delete_category: 'A deleted category',
  delete_card_term: 'A removed change to card terms',
  save_label: 'An edit to a label',
  delete_label: 'A deleted label',
  save_folder: 'An edit to a folder',
  delete_folder: 'A deleted folder',
  save_template: 'An edit to a template',
  delete_template: 'A deleted template',
  save_plan: 'An edit to a plan',
  delete_plan: 'A deleted plan',
  set_plan_archived: 'A plan archived or restored',
  save_holding: 'An edit to an investment',
  delete_holding: 'A deleted investment',
  save_investment_lot: 'An edit to a buy or sell',
  delete_investment_lot: 'A deleted buy or sell',
  post_capture: 'Something from the Inbox logged',
  dismiss_capture: 'Something dismissed from the Inbox',
  signal_link: 'A receipt matched to its payment',
  signal_unlink: 'A receipt taken off a payment',
  signal_apart: 'A receipt kept apart from a payment',
  signal_take: 'A detail taken from a receipt',
  chat_apply: 'A change made in Ask',
  claude_usage_add: 'A count of what Claude used',
};

/** Said wherever a pairing starts, on both devices. */
function CombineNote({ on }: { on: 'phone' | 'mac' }) {
  return (
    <div className="sync-combine">
      <Icon name="merge" size={18} />
      <p>
        <strong>Pairing combines the data on {on === 'phone' ? 'this iPhone and the Mac' : 'this Mac and the iPhone'} into one book.</strong>{' '}
        Nothing is deleted. Accounts, categories and labels with the same name
        become one, and a transaction entered on both is kept once. A backup of
        each is taken first. If you want only one device's data, erase the
        other's (Settings › Your data) before you pair.
      </p>
    </div>
  );
}

/**
 * Sync: the iPhone holds the book and any Mac paired with it works on a copy,
 * kept level over Wi-Fi whenever both are on the same network. The Mac
 * listens and shows a QR code; the iPhone scans it (or takes the six digits)
 * and the first round combines whatever each had. See docs/wifi-sync.md.
 */
function SyncCard() {
  const [status, setStatus] = useState<WifiStatus | null | undefined>(undefined);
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

  if (status === undefined) return null;
  if (status === null) {
    return (
      <Card>
        <CardHead title="Sync" hint="Not on this device" />
        <p className="settings-foot">Sync runs in the flow app on your iPhone and your Mac.</p>
      </Card>
    );
  }
  return status.listening !== null
    ? <MacSync status={status} refresh={refresh} />
    : <PhoneSync status={status} refresh={refresh} />;
}

function useRun(refresh: () => void) {
  const { toast } = useStore();
  const [busy, setBusy] = useState<string | null>(null);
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
  return { busy, run };
}

/** How a paired device stands, in a line. */
function peerState(p: WifiPeer, syncing: boolean, mac: boolean) {
  if (syncing) return 'Syncing…';
  if (p.lastError) return mac ? `Last try failed: ${p.lastError}` : `Couldn't reach it last time. Trying again on its own. (${p.lastError})`;
  if (p.lastSync) return `Up to date · ${ago(p.lastSync)}`;
  return mac ? 'Paired. Waiting for its first sync.' : 'Paired. Not synced yet.';
}

/* ---- the Mac: listens, shows a QR code, lists the iPhone */
function MacSync({ status, refresh }: { status: WifiStatus; refresh: () => void }) {
  const { busy, run } = useRun(refresh);
  const [forget, setForget] = useState<string | null>(null);
  const [qr, setQr] = useState('');
  const listening = status.listening!;
  const pairing = status.pairing;

  useEffect(() => {
    if (!pairing) {
      setQr('');
      return;
    }
    const link = pairLink({
      code: pairing.code,
      host: listening.host,
      addr: listening.addr,
      port: listening.port,
      name: status.name,
    });
    let gone = false;
    QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } })
      .then((svg) => !gone && setQr(svg))
      .catch(() => !gone && setQr(''));
    return () => {
      gone = true;
    };
  }, [pairing?.code, listening.host, listening.addr, listening.port, status.name]);

  const minutes = pairing ? Math.ceil(pairing.secondsLeft / 60) : 0;
  const where = listening.host ?? listening.addr;
  return (
    <Card>
      <CardHead
        title="Sync with iPhone"
        hint={status.peers.length ? 'Your iPhone holds the book; this Mac works on a copy' : 'Not paired yet'}
      />
      <div className="data-actions">
        {pairing ? (
          <div className="sync-pairing">
            <div className="sync-qr" aria-label="Pairing QR code" dangerouslySetInnerHTML={{ __html: qr }} />
            <div className="sync-pairing-text">
              <strong>Scan this with your iPhone</strong>
              <p>
                In flow on the iPhone: Settings › Sync › Pair a Mac › Scan QR code.
              </p>
              <p className="sync-or">Or type the code</p>
              <p className="wifi-code" aria-label={`Code ${pairing.code.split('').join(' ')}`}>
                {pairing.code.slice(0, 3)} {pairing.code.slice(3)}
              </p>
              <p>
                {where ? <>If the iPhone doesn't find this Mac, its address is {where}{listening.port !== 47821 ? `:${listening.port}` : ''}. </> : null}
                Good for {minutes} more {minutes === 1 ? 'minute' : 'minutes'}.
              </p>
              <Button icon="x" onClick={() => run('stop', () => api.wifiStopPairing())}>Cancel</Button>
            </div>
          </div>
        ) : (
          <div className="data-row">
            <div>
              <strong>{status.peers.length ? 'Pair another iPhone' : 'Pair your iPhone'}</strong>
              <p>Shows a QR code for your iPhone to scan. Once only.</p>
            </div>
            <Button
              tone={status.peers.length ? undefined : 'primary'}
              icon="qr-code"
              onClick={() => run('pair', async () => void (await api.wifiStartPairing()))}
              disabled={busy !== null}
            >
              Show QR code
            </Button>
          </div>
        )}
        {pairing && <CombineNote on="mac" />}
        {status.peers.map((p) => (
          <div className="data-row" key={p.id}>
            <div>
              <strong>{p.name}</strong>
              <p>{peerState(p, false, true)}</p>
            </div>
            <Button icon="x" onClick={() => setForget(p.id)} disabled={busy !== null}>Forget</Button>
          </div>
        ))}
      </div>
      <p className="settings-foot">
        The iPhone is the main copy of your book. It syncs with this Mac whenever
        both are on the same Wi-Fi and flow is open here. Everything sent between
        them is encrypted with a key only these two devices have.
      </p>
      <ForgetConfirm id={forget} onDone={() => { setForget(null); refresh(); }} />
    </Card>
  );
}

/* ---- the iPhone: holds the book, pairs with any number of Macs */
function PhoneSync({ status, refresh }: { status: WifiStatus; refresh: () => void }) {
  const { toast, dismissToast } = useStore();
  const { busy, run } = useRun(refresh);
  const [pairing, setPairing] = useState(status.peers.length === 0);
  const [scan, setScan] = useState(false);
  const [typed, setTyped] = useState(false);
  const [found, setFound] = useState<WifiFound[] | null>(null);
  const [target, setTarget] = useState('');
  const [code, setCode] = useState('');
  const [forget, setForget] = useState<string | null>(null);
  const [held, setHeld] = useState<CompanionConflict[]>([]);
  const loadHeld = () => api.companionConflicts().then(setHeld).catch(() => setHeld([]));
  useEffect(() => {
    loadHeld();
  }, [status.peers.map((p) => p.lastSync).join()]);
  useEffect(() => {
    if (status.peers.length === 0) setPairing(true);
  }, [status.peers.length]);

  const say = (r: WifiReport) => {
    if (r.combined) {
      const n = r.combined.transactions;
      toast(
        n > 0
          ? `Combined with ${r.peer}: ${n} ${n === 1 ? 'transaction' : 'transactions'} added from the Mac`
          : `Combined with ${r.peer}. Everything on it was already here.`,
      );
      return;
    }
    const bits = [
      r.applied > 0 && `${r.applied} ${r.applied === 1 ? 'change' : 'changes'} from the Mac`,
      r.held > 0 && `${r.held} ${r.held === 1 ? 'needs' : 'need'} a look`,
    ].filter(Boolean);
    toast(bits.length ? `Synced with ${r.peer}: ${bits.join(', ')}` : `Synced with ${r.peer}. Up to date.`);
  };

  const syncAll = () =>
    run('sync', async () => {
      const errors: string[] = [];
      for (const p of status.peers) {
        try {
          say(await api.wifiSync(p.id));
        } catch (err) {
          errors.push(`${p.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      loadHeld();
      if (errors.length) throw new Error(errors.join(' · '));
    });

  /** Pairs, then the first round straight away: that one combines. */
  const pairWith = (targets: string[], digits: string) =>
    run('pairing', async () => {
      let name: string | null = null;
      let last: unknown = null;
      for (const t of targets) {
        try {
          name = await api.wifiPair(t, digits);
          break;
        } catch (err) {
          last = err;
        }
      }
      if (name === null) throw last ?? new Error("Couldn't reach the Mac.");
      setCode('');
      setTyped(false);
      setPairing(false);
      // Said while the first round runs, and taken down when it ends, the
      // outcome's own toast taking its place either way.
      const combining = toast(`Paired with ${name}. Combining…`, 'busy');
      try {
        const now = await api.wifiStatus();
        const peer = now.peers.find((p) => p.name === name) ?? now.peers[now.peers.length - 1];
        const report = await api.wifiSync(peer?.id);
        dismissToast(combining);
        say(report);
      } finally {
        dismissToast(combining);
      }
      loadHeld();
    });

  const find = () =>
    run('find', async () => {
      const list = await api.wifiBrowse();
      setFound(list);
      if (list.length >= 1 && !target) setTarget(`${list[0].host}:${list[0].port}`);
    });

  return (
    <Card>
      <CardHead
        title="Sync with Mac"
        hint={status.peers.length ? 'This iPhone holds the book' : 'Not paired'}
      />
      <div className="data-actions">
        {status.peers.map((p) => (
          <div className="data-row" key={p.id}>
            <div>
              <strong>{p.name}</strong>
              <p>{peerState(p, status.syncing || busy === 'sync', false)}</p>
            </div>
            <Button icon="x" onClick={() => setForget(p.id)} disabled={busy !== null}>Forget</Button>
          </div>
        ))}

        {held.length > 0 && (
          <div className="sync-held">
            <strong>Needs a look</strong>
            <p>Changes made on a Mac to something that was also changed here. Keep applies the Mac's change; Discard leaves things as they are.</p>
            {held.map((h) => (
              <div className="data-row" key={h.id}>
                <div>
                  <strong>{HELD_WHAT[h.cmd] ?? 'A change from a Mac'}</strong>
                  <p>{h.reason}</p>
                </div>
                <div className="sync-held-actions">
                  <Button
                    size="sm"
                    onClick={() => run(`held-${h.id}`, async () => { await api.companionResolve(h.id, false); await loadHeld(); })}
                    disabled={busy !== null}
                  >
                    Discard
                  </Button>
                  <Button
                    size="sm"
                    tone="primary"
                    onClick={() => run(`held-${h.id}`, async () => { await api.companionResolve(h.id, true); await loadHeld(); })}
                    disabled={busy !== null}
                  >
                    Keep
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        {status.peers.length > 0 && (
          <>
            <div className="data-row">
              <div>
                <strong>Sync now</strong>
                <p>Also happens on its own: when flow opens, a few seconds after a change, and every few minutes while it's open.</p>
              </div>
              <Button icon="refresh-cw" onClick={syncAll} disabled={busy !== null || status.syncing}>
                {busy === 'sync' ? 'Syncing…' : 'Sync now'}
              </Button>
            </div>
            <div className="data-row">
              <div>
                <strong>Sync automatically</strong>
                <p>Whenever a paired Mac is on the same Wi-Fi with flow open.</p>
              </div>
              <Switch
                on={status.auto}
                ariaLabel="Sync automatically"
                onChange={(on) => run('auto', () => api.wifiSetAuto(on))}
              />
            </div>
          </>
        )}

        {!pairing ? (
          <div className="data-row">
            <div>
              <strong>Pair another Mac</strong>
              <p>Each Mac works on a copy of this iPhone's book.</p>
            </div>
            <Button icon="laptop" onClick={() => setPairing(true)} disabled={busy !== null}>Pair a Mac</Button>
          </div>
        ) : (
          <div className="sync-pair">
            <strong>{status.peers.length ? 'Pair another Mac' : 'Pair a Mac'}</strong>
            <p>On the Mac, open flow › Settings › Sync and choose Show QR code. Both need to be on the same Wi-Fi.</p>
            <CombineNote on="phone" />
            <div className="sync-pair-actions">
              <Button tone="primary" icon="scan-line" onClick={() => setScan(true)} disabled={busy !== null}>
                {busy === 'pairing' ? 'Pairing…' : 'Scan QR code'}
              </Button>
              <Button onClick={() => setTyped((t) => !t)} disabled={busy !== null}>
                {typed ? 'Hide' : 'Type the code instead'}
              </Button>
              {status.peers.length > 0 && (
                <Button icon="x" onClick={() => { setPairing(false); setTyped(false); }} disabled={busy !== null}>
                  Cancel
                </Button>
              )}
            </div>
            {typed && (
              <div className="wifi-form">
                <div className="sync-find">
                  <Button icon="search" onClick={find} disabled={busy !== null}>
                    {busy === 'find' ? 'Looking…' : 'Find Mac'}
                  </Button>
                  {found && found.length === 0 && (
                    <p>No Mac found. Check flow is open on it, or type the address it shows under its code.</p>
                  )}
                </div>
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
                  icon="merge"
                  disabled={busy !== null || !target.trim() || code.replace(/\D/g, '').length !== 6}
                  onClick={() => pairWith([target.trim()], code)}
                >
                  {busy === 'pairing' ? 'Pairing…' : 'Pair and combine'}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
      <p className="settings-foot">
        This iPhone is the main copy of your book. Each paired Mac works on a copy
        and sends its changes here whenever both are on the same Wi-Fi with flow
        open on the Mac.
      </p>
      <QrScanner
        open={scan}
        onClose={() => setScan(false)}
        title="Scan the Mac's code"
        hint="Point the camera at the QR code in flow on your Mac."
        accept={(text) => readPairLink(text) !== null}
        onRead={(text) => {
          setScan(false);
          const link = readPairLink(text);
          if (link) pairWith(targets(link), link.code);
        }}
      />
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
      The two stop syncing. Each keeps the data it has now.
    </Confirm>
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
  const { toast, settings, saveSetting } = useStore();
  const watchModel = isClaudeModel(settings[WATCH_MODEL]) ? settings[WATCH_MODEL] : 'haiku';
  // The Anthropic CLI runs in a Mac's Terminal; an iPhone has neither, so
  // the phone offers the key alone.
  const phone = useMediaQuery(PHONE);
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
                  ? `Ask uses the model picked beside its box. Everything else but the Watch goes to ${status.model}. Usage is billed to the Anthropic Console account you connect, not to a claude.ai plan.`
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
      <CardHead title="Apple Watch" hint="Shared with every device on this book" />
      <div className="data-actions">
        <div className="data-row">
          <div>
            <strong>Model for Watch logging</strong>
            <p>
              Reads what you say to the Watch. {CLAUDE_MODELS.find((m) => m.id === watchModel)!.hint}.
            </p>
          </div>
          <Segmented<ClaudeModel>
            options={CLAUDE_MODELS.map((m) => ({ value: m.id, label: m.name }))}
            value={watchModel}
            onChange={(id) => void saveSetting(WATCH_MODEL, id)}
          />
        </div>
      </div>
    </Card>

    {!phone && (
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
    )}

    <Card>
      <CardHead title={phone ? "API key" : "Or use an API key"} hint={phone ? "Kept in the iOS Keychain" : "Kept in the macOS Keychain"} />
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
                device except to talk to Anthropic.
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

/* ------------------------------------------------------------ Claude's rules

   Kept in the book as one rule a line, so every device sharing the book
   sends Claude the same ones. A rule is saved when the field is left, not
   on each key, so the book isn't written a letter at a time. */

function splitRules(text: string) {
  return text.split('\n').map((r) => r.trim()).filter(Boolean);
}

function RulesPanel() {
  const { settings, saveSetting, toast } = useStore();
  const saved = splitRules(settings[CLAUDE_RULES] ?? '');
  const [rules, setRules] = useState<string[]>(saved);
  const savedText = saved.join('\n');
  // Another device's change, arriving by sync, replaces what is shown —
  // unless something here is half-typed.
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setRules(splitRules(savedText));
  }, [savedText, editing]);

  const save = async (next: string[]) => {
    // A rule is one line: a pasted line break would split it in two.
    const text = next.map((r) => r.replace(/\s*\n\s*/g, ' ').trim()).filter(Boolean).join('\n');
    if (text === savedText) return;
    try {
      await saveSetting(CLAUDE_RULES, text);
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const change = (i: number, value: string) =>
    setRules((was) => was.map((r, j) => (j === i ? value : r)));
  const remove = (i: number) => {
    const next = rules.filter((_, j) => j !== i);
    setRules(next);
    void save(next);
  };

  return (
    <>
      <Card>
        <CardHead title="Rules" hint="Sent with every new conversation with Claude" />
        {rules.length === 0 ? (
          <p className="people-empty">
            No rules. Claude files things the way flow asks it to.
          </p>
        ) : (
          <div className="rules-list">
            {rules.map((rule, i) => (
              <div key={i} className="rules-row">
                <span className="rules-num" aria-hidden>{i + 1}</span>
                <TextArea
                  value={rule}
                  placeholder="Say what Claude should always do"
                  aria-label={`Rule ${i + 1}`}
                  autoFocus={rule === '' && i === rules.length - 1}
                  onFocus={() => setEditing(true)}
                  onChange={(e) => change(i, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      (e.target as HTMLTextAreaElement).blur();
                    }
                  }}
                  onBlur={() => {
                    setEditing(false);
                    void save(rules);
                  }}
                />
                <Button
                  size="sm"
                  tone="ghost"
                  icon="trash-2"
                  aria-label={`Remove rule ${i + 1}`}
                  onClick={() => remove(i)}
                />
              </div>
            ))}
          </div>
        )}
        <div className="setting-cta">
          <Button
            icon="plus"
            onClick={() => {
              setEditing(true);
              setRules((was) => (was.length && !was[was.length - 1].trim() ? was : [...was, '']));
            }}
          >
            Add a rule
          </Button>
        </div>
        <p className="setting-foot">
          Claude follows these when it logs what you tell Siri, the Watch or the Dynamic Island,
          reads what you share, answers on Ask and reads statements. Write each as you would say
          it to a person, such as &ldquo;Put the bill number in the note&rdquo;. A rule changes
          how Claude words and files things, never what flow asks it for.
        </p>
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
      <CardHead title="This book" hint="Everything stays on this device" />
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
