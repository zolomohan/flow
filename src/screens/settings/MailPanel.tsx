import { useCallback, useEffect, useState } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Icon } from '../../components/Icon';
import { Button, Card, CardHead, Confirm, Field, Segmented, Switch, TextInput } from '../../components/ui';
import { api } from '../../lib/api';
import { dayLabel, money, timeLabel } from '../../lib/format';
import { checkMail, onMailCheck } from '../../lib/mail';
import { SIGNAL_LINK, useStore } from '../../lib/store';
import type { MailProvider, MailStatus, MailSuggestion, SignalDryRun } from '../../lib/types';

const PROVIDER: Record<MailProvider, { label: string; help: string; url: string; where: string }> = {
  gmail: {
    label: 'Gmail',
    where: 'you@gmail.com',
    url: 'https://myaccount.google.com/apppasswords',
    help: 'Google makes a 16-letter password for one app. It needs 2-Step Verification turned on, and work or school accounts may not offer it.',
  },
  icloud: {
    label: 'iCloud',
    where: 'you@icloud.com',
    url: 'https://account.apple.com/account/manage',
    help: 'Under Sign-In and Security, choose App-Specific Passwords and make one for flow.',
  },
};

const said = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Email: the mailboxes read, whose emails are looked for in them, and what
 * happens when one matches a payment already here. See docs/signals.md.
 */
export function MailPanel() {
  const { revision } = useStore();
  const [status, setStatus] = useState<MailStatus | null>(null);
  const load = useCallback(() => {
    api.mailStatus().then(setStatus).catch(() => setStatus(null));
  }, []);
  useEffect(load, [load, revision]);
  useEffect(() => onMailCheck(load), [load]);

  if (!status) return null;
  return (
    <>
      {status.here ? (
        <>
          <Mailboxes status={status} onChange={load} />
          {status.accounts.length > 0 && <Senders status={status} onChange={load} />}
        </>
      ) : (
        <Card>
          <CardHead title="Email is read on your iPhone" />
          <p className="setting-foot">
            Your iPhone holds the book, so mailboxes are added there, under Settings, Email. What it
            finds comes to this Mac with everything else.
          </p>
        </Card>
      )}
      <Matching />
    </>
  );
}

/* ---------------------------------------------------------- the mailboxes */

function Mailboxes({ status, onChange }: { status: MailStatus; onChange: () => void }) {
  const { toast, reload } = useStore();
  const [adding, setAdding] = useState(status.accounts.length === 0);
  const [removing, setRemoving] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const ready = status.accounts.length > 0 && status.senders.length > 0;

  const check = async () => {
    setChecking(true);
    try {
      const done = await checkMail(true);
      if (done?.read) reload();
      if (!done) toast('Already looking. Give it a moment.');
      else if (done.problems.length) toast(done.problems[0], 'error');
      else if (!done.read) toast('No new receipts');
      else {
        const parts = [
          done.filed ? `${done.filed} filed` : null,
          done.asking ? `${done.asking} to check in the Inbox` : null,
        ].filter(Boolean);
        toast(`${done.read} ${done.read === 1 ? 'email' : 'emails'} read${parts.length ? `: ${parts.join(', ')}` : ''}`);
      }
    } catch (err) {
      toast(said(err), 'error');
    } finally {
      setChecking(false);
      onChange();
    }
  };

  return (
    <Card>
      <CardHead
        title="Mailboxes"
        action={
          ready ? (
            <Button size="sm" icon="refresh-cw" onClick={() => void check()} disabled={checking}>
              {checking ? 'Checking…' : 'Check now'}
            </Button>
          ) : undefined
        }
      />
      <p className="mail-help">flow only reads. It never sends, moves, deletes or marks anything.</p>
      {status.accounts.length > 0 && (
        <div className="people-list">
          {status.accounts.map((a) => (
            <div key={a.address} className="people-row">
              <span className="mail-mark"><Icon name="mail" size={16} /></span>
              <div className="people-row-text">
                <strong>{a.address}</strong>
                <small className={a.problem ? 'mail-problem' : undefined}>
                  {a.problem
                    ?? (a.checkedAt
                      ? `${PROVIDER[a.provider].label} · checked ${dayLabel(a.checkedAt)}, ${timeLabel(a.checkedAt)}`
                      : `${PROVIDER[a.provider].label} · not checked yet`)}
                </small>
              </div>
              <Button size="sm" tone="ghost" onClick={() => setRemoving(a.address)}>Remove</Button>
            </div>
          ))}
        </div>
      )}
      {adding ? (
        <AddMailbox
          first={status.accounts.length === 0}
          onCancel={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            onChange();
          }}
        />
      ) : (
        <Button icon="plus" className="mail-add" onClick={() => setAdding(true)}>
          {status.accounts.length ? 'Add another mailbox' : 'Add a mailbox'}
        </Button>
      )}
      <Confirm
        open={!!removing}
        title="Remove this mailbox?"
        confirmLabel="Remove"
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const address = removing!;
          setRemoving(null);
          api.mailRemove(address).then(onChange).catch((err) => toast(said(err), 'error'));
        }}
      >
        flow stops reading {removing} and forgets its password. What it already found stays in your book.
      </Confirm>
    </Card>
  );
}

function AddMailbox({ first, onCancel, onAdded }: { first: boolean; onCancel: () => void; onAdded: () => void }) {
  const { toast } = useStore();
  const [provider, setProvider] = useState<MailProvider>('gmail');
  const [address, setAddress] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const about = PROVIDER[provider];

  const add = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await api.mailAdd(provider, address, password);
      toast(`${address.trim()} added`);
      onAdded();
    } catch (err) {
      setProblem(said(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="mail-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && address.trim() && password.trim()) void add();
      }}
    >
      <Segmented<MailProvider>
        name="mail-provider"
        value={provider}
        onChange={(p) => {
          setProvider(p);
          setProblem(null);
        }}
        options={[
          { value: 'gmail', label: 'Gmail' },
          { value: 'icloud', label: 'iCloud' },
        ]}
      />
      <Field label="Email address">
        <TextInput
          type="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder={about.where}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
      </Field>
      <Field label="App password" error={problem}>
        <TextInput
          type="password"
          autoComplete="off"
          placeholder="Not your usual password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      <p className="mail-help">
        {about.help}{' '}
        <button type="button" className="mail-link" onClick={() => void openUrl(about.url)}>
          Make one for {about.label}
        </button>
      </p>
      <p className="mail-help">
        It can open the whole mailbox, so it is kept in this device’s Keychain and nowhere else. You can
        cancel it from the same page at any time.
      </p>
      <div className="mail-actions">
        {!first && <Button tone="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>}
        <Button type="submit" tone="primary" disabled={busy || !address.trim() || !password.trim()}>
          {busy ? 'Signing in…' : 'Add mailbox'}
        </Button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------ the senders */

function Senders({ status, onChange }: { status: MailStatus; onChange: () => void }) {
  const { toast } = useStore();
  const [typed, setTyped] = useState('');
  const [found, setFound] = useState<MailSuggestion[] | null>(null);
  const [looking, setLooking] = useState(false);

  const keep = async (senders: string[]) => {
    try {
      await api.mailSetSenders(senders);
      onChange();
    } catch (err) {
      toast(said(err), 'error');
    }
  };
  const add = async () => {
    const one = typed.trim();
    if (!one) return;
    if (!one.includes('.')) {
      toast('Type an address or a domain, such as swiggy.in', 'error');
      return;
    }
    await keep([...status.senders, one]);
    setTyped('');
  };
  const find = async () => {
    setLooking(true);
    try {
      setFound(await api.mailSuggest());
    } catch (err) {
      toast(said(err), 'error');
    } finally {
      setLooking(false);
    }
  };
  const offered = found?.filter((s) => !status.senders.includes(s.address));

  return (
    <Card>
      <CardHead
        title="Whose emails to read"
        action={
          <Button size="sm" icon="search" onClick={() => void find()} disabled={looking}>
            {looking ? 'Looking…' : 'Find senders'}
          </Button>
        }
      />
      <p className="mail-help">
        Only emails from these are opened. Each one, with its PDF invoice if it has one, is sent to Claude
        to find the payment in it.
      </p>
      {status.senders.length > 0 && (
        <div className="mail-chips">
          {status.senders.map((s) => (
            <span key={s} className="mail-chip">
              {s}
              <button type="button" aria-label={`Stop reading ${s}`} onClick={() => void keep(status.senders.filter((x) => x !== s))}>
                <Icon name="x" size={13} />
              </button>
            </span>
          ))}
        </div>
      )}
      <form
        className="mail-sender-add"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <TextInput
          aria-label="Add a sender"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="swiggy.in or alerts@hdfcbank.net"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <Button type="submit" disabled={!typed.trim()}>Add</Button>
      </form>
      {offered && offered.length === 0 && (
        <p className="mail-help">Nobody else has sent a receipt in the last two months.</p>
      )}
      {offered && offered.length > 0 && (
        <>
          <p className="mail-help">
            Sent something like a receipt in the last two months. Only names and subjects were looked at,
            on this device.
          </p>
          <div className="people-list mail-found">
            {offered.map((s) => (
              <div key={s.address} className="people-row">
                <div className="people-row-text">
                  <strong>{s.name || s.address}</strong>
                  <small>{s.name ? `${s.address} · ` : ''}{s.count} {s.count === 1 ? 'email' : 'emails'}</small>
                </div>
                <Button size="sm" onClick={() => void keep([...status.senders, s.address])}>Add</Button>
              </div>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------ the matching */

const SOURCE_NAME: Record<string, string> = {
  siri: 'Siri', share: 'the share sheet', sms: 'a bank SMS', image: 'a photo', voice: 'voice', email: 'an email',
};

function Matching() {
  const { settings, saveSetting, toast, setViewTransaction } = useStore();
  const [run, setRun] = useState<SignalDryRun | null>(null);
  const [busy, setBusy] = useState(false);
  const on = settings[SIGNAL_LINK] === '1';

  const tryIt = async () => {
    setBusy(true);
    try {
      setRun(await api.signalDryRun());
    } catch (err) {
      toast(said(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHead title="Matching" />
      <p className="mail-help">An email about a payment you already have adds to it, instead of making a second one.</p>
      <div className="data-actions">
        <div className="data-row">
          <div>
            <strong>Link clear matches</strong>
            <p>
              Same amount, within three days, nothing that disagrees and only one it could be. With this
              off, every match is asked about in the Inbox. A link can always be undone from the transaction.
            </p>
          </div>
          <Switch size="lg" ariaLabel="Link clear matches" on={on} onChange={(v) => saveSetting(SIGNAL_LINK, v ? '1' : '0')} />
        </div>
        <div className="data-row">
          <div>
            <strong>Try it on what’s already here</strong>
            <p>Runs the matching over everything Siri, SMS and the share sheet have sent in so far. Nothing is changed.</p>
          </div>
          <Button onClick={() => void tryIt()} disabled={busy}>{busy ? 'Trying…' : 'Try it'}</Button>
        </div>
      </div>
      {run && (
        <div className="mail-run">
          <p className="mail-help">
            {run.checked === 0
              ? 'Nothing has been captured yet, so there is nothing to try it on.'
              : `${run.checked} checked. ${
                  run.doubles.length
                    ? `${run.doubles.length} ${run.doubles.length === 1 ? 'looks' : 'look'} like the same payment as another entry`
                    : 'None would have been linked to another entry'
                }, and ${run.wouldAsk} would have been asked about.`}
            {run.agreed + run.missed > 0
              && ` Of ${run.agreed + run.missed} duplicates already caught, it finds ${run.agreed}.`}
          </p>
          {run.doubles.length > 0 && (
            <div className="people-list">
              {run.doubles.map((d) => (
                <div key={`${d.transactionId}${d.other.transactionId}`} className="people-row">
                  <div className="people-row-text">
                    <strong>{d.merchant || 'No name'} · {money(d.amount)}</strong>
                    <small>
                      {dayLabel(d.occurredAt)}, from {SOURCE_NAME[d.source] ?? 'a Shortcut'}. Same as{' '}
                      {d.other.merchant || 'an unnamed entry'}, {dayLabel(d.other.occurredAt)}
                    </small>
                  </div>
                  <Button size="sm" tone="ghost" onClick={() => setViewTransaction(d.other.transactionId)}>View</Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
