/**
 * What the Mac's pairing QR code says: everything the iPhone needs to pair
 * with it, so nothing has to be typed. It is a `flowapp://` link, the
 * scheme flow already answers to, so it reads as flow's own to anything
 * that scans it.
 *
 *   flowapp://pair?code=123456&host=Rajs-MacBook.local&addr=192.168.1.20&port=47821&name=Raj%27s%20MacBook
 *
 * The code is the same six digits the Mac shows in words, good for the same
 * few minutes and spent the same way: it proves nothing on its own after
 * that, so a photo of an old code is worth nothing.
 */
export interface PairLink {
  code: string;
  host: string | null;
  addr: string | null;
  port: number;
  name: string | null;
}

export function pairLink(p: PairLink): string {
  const q = new URLSearchParams();
  q.set('code', p.code);
  if (p.host) q.set('host', p.host);
  if (p.addr) q.set('addr', p.addr);
  q.set('port', String(p.port));
  if (p.name) q.set('name', p.name);
  return `flowapp://pair?${q.toString()}`;
}

/** The link read back, or null when what was scanned is something else. */
export function readPairLink(text: string): PairLink | null {
  const m = text.trim().match(/^flowapp:\/\/pair\?(.*)$/i);
  if (!m) return null;
  const q = new URLSearchParams(m[1]);
  const code = (q.get('code') ?? '').replace(/\D/g, '');
  const port = Number(q.get('port') ?? '47821');
  if (code.length !== 6 || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
  const host = q.get('host')?.trim() || null;
  const addr = q.get('addr')?.trim() || null;
  if (!host && !addr) return null;
  return { code, host, addr, port, name: q.get('name')?.trim() || null };
}

/** Where to try the Mac, best first: its name, then its last address. */
export function targets(p: PairLink): string[] {
  return [p.host, p.addr].filter((t): t is string => !!t).map((t) => `${t}:${p.port}`);
}
