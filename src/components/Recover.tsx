import { Component, type ErrorInfo, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';

/** Writes an error to `errors.log` in the app's data folder (`log_error`),
 *  where it can be read after the fact. Never throws. */
export function logError(what: string, error: unknown, extra = '') {
  const e = error as { message?: string; stack?: string } | null;
  const text = [
    what,
    e?.message ?? String(error),
    e?.stack ?? '',
    extra,
    `at ${location.hash || location.pathname} · ${navigator.userAgent}`,
  ].filter(Boolean).join('\n');
  try {
    if ('__TAURI_INTERNALS__' in window) void invoke('log_error', { text }).catch(() => {});
  } catch {
    /* nowhere to write it */
  }
  console.error(text);
}

/** Every error nothing else caught, from anywhere in the page. */
export function watchErrors() {
  window.addEventListener('error', (e) => logError('Uncaught error', e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => logError('Unhandled rejection', e.reason));
}

/**
 * What stands between a render error and a blank screen: without it one
 * exception anywhere unmounts the whole app, which on the phone reads as a
 * crash. It logs what happened (with the component stack) and offers to
 * carry on, which mounts the app again from fresh.
 */
export class Recover extends Component<{ children: ReactNode }, { failed: boolean; key: number }> {
  state = { failed: false, key: 0 };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    logError('Render error', error, info.componentStack ?? '');
  }

  render() {
    if (!this.state.failed) return <div key={this.state.key} style={{ display: 'contents' }}>{this.props.children}</div>;
    return (
      <div className="recover">
        <strong>Something went wrong</strong>
        <span>flow hit an error and stopped this screen. What happened has been noted.</span>
        <button
          type="button"
          onClick={() => this.setState((s) => ({ failed: false, key: s.key + 1 }))}
        >
          Carry on
        </button>
      </div>
    );
  }
}
