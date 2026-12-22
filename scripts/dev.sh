#!/bin/bash
# Runs flow dev on its own copy of the book. See docs/dev.md.
#
#   scripts/dev.sh           run it on the copy it has
#   scripts/dev.sh --fresh   copy the real book again first
#
# The real book is only ever read.
set -euo pipefail
cd "$(dirname "$0")/.."

support="${FLOW_SUPPORT:-$HOME/Library/Application Support}"
real="$support/com.mohanraj.midas/midas.sqlite3"
dev="$support/com.mohanraj.midas.dev"
book="$dev/midas.sqlite3"

if [[ "${1:-}" == "--fresh" || ! -f "$book" ]]; then
  if [[ -f "$book" ]] && lsof "$book" >/dev/null 2>&1; then
    echo "flow dev is open. Quit it first." >&2
    exit 1
  fi
  [[ -f "$real" ]] || { echo "No book at $real" >&2; exit 1; }
  mkdir -p "$dev"
  copy="$dev/copying.sqlite3"
  rm -f "$copy" "$copy-wal" "$copy-shm"
  # A log beside the book means the app is open, or stopped without closing:
  # sqlite reads both together, read-only. Without one the file is whole.
  if [[ -s "$real-wal" ]]; then
    sqlite3 -readonly "$real" ".backup '$copy'"
  else
    cp "$real" "$copy"
  fi
  [[ "$(sqlite3 "$copy" 'PRAGMA integrity_check;')" == ok ]] || { echo "The copy is damaged." >&2; exit 1; }
  if [[ -f "$book" ]]; then
    # The last dev copy is kept once, in case something in it was wanted.
    sqlite3 "$book" 'PRAGMA wal_checkpoint(TRUNCATE);' >/dev/null
    mv "$book" "$dev/previous.sqlite3"
    rm -f "$book-wal" "$book-shm"
  fi
  mv "$copy" "$book"
  rm -f "$copy-wal" "$copy-shm"
  echo "Copied $(sqlite3 "$book" 'SELECT COUNT(*) FROM transactions;') transactions into flow dev."
fi

[[ "${1:-}" == "--copy-only" || "${2:-}" == "--copy-only" ]] && exit 0
exec yarn tauri dev --config src-tauri/tauri.dev.conf.json
