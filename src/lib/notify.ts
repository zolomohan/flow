/**
 * Notifications you can act on, through the native plugin
 * (`src-tauri/plugins/native-tabs/ios/Sources/NotificationsBridge.swift`):
 *
 * - the evening reminder, which takes a typed or dictated reply straight to
 *   Claude without opening Flow, or opens the Inbox;
 * - "Bank message saved", posted by the SMS automation's Log bank message,
 *   with Log it now and Not a payment.
 *
 * The reminder's time is this device's own (it is the phone that rings), so
 * it is kept in local storage rather than in the book.
 */
import { invoke } from '@tauri-apps/api/core';
import { onIOS } from './nativeTabs';

const PLUGIN = 'native-tabs';
const KEY = 'flow.reminder';

export type NotifyStatus = 'authorized' | 'denied' | 'notDetermined' | 'unavailable';

export interface Reminder {
  on: boolean;
  /** HH:MM, 24-hour. */
  time: string;
}

export const DEFAULT_REMINDER: Reminder = { on: false, time: '21:00' };

/** How notifications stand; with `request`, asks the first time. */
export async function notifyAccess(request = false): Promise<NotifyStatus> {
  if (!onIOS) return 'unavailable';
  try {
    const r = await invoke<{ status: NotifyStatus }>(`plugin:${PLUGIN}|notify_access`, { request });
    return r.status;
  } catch {
    return 'unavailable';
  }
}

export function loadReminder(): Reminder {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_REMINDER;
    const r = JSON.parse(raw) as Partial<Reminder>;
    return {
      on: !!r.on,
      time: typeof r.time === 'string' && /^\d{2}:\d{2}$/.test(r.time) ? r.time : DEFAULT_REMINDER.time,
    };
  } catch {
    return DEFAULT_REMINDER;
  }
}

/** Saves the reminder and sets it on the phone. Resolves false when iOS
 *  won't let Flow notify, so the switch can say so. */
export async function setReminder(next: Reminder): Promise<boolean> {
  if (next.on && (await notifyAccess(true)) !== 'authorized') return false;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* the reminder is still set on the phone */
  }
  const [hour, minute] = next.time.split(':').map(Number);
  try {
    await invoke(`plugin:${PLUGIN}|set_reminder`, { on: next.on, hour, minute });
    return true;
  } catch {
    return false;
  }
}

/** flow's ready-made shortcuts, in a native sheet with Apple's own button
 *  to open them in the Shortcuts app. */
export async function showShortcuts(): Promise<void> {
  if (!onIOS) return;
  await invoke(`plugin:${PLUGIN}|show_shortcuts`);
}
