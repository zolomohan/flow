/**
 * TEMPORARY: an on-screen readout of why the phone's Settings list scrolls.
 * Remove once found.
 */
export function startScrollProbe() {
  if (!/iPhone|iPad|iPod/.test(navigator.userAgent)) return;
  const box = document.createElement('pre');
  box.style.cssText =
    'position:fixed;left:6px;right:6px;top:110px;z-index:99999;margin:0;padding:6px 8px;' +
    'font:10px/1.35 ui-monospace,monospace;background:rgba(0,0,0,.78);color:#7fff7f;' +
    'border-radius:8px;pointer-events:none;white-space:pre-wrap;';
  document.body.appendChild(box);
  const describe = (el: Element) =>
    `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className || '').split(' ').filter(Boolean).slice(0, 2).join('.')}`;
  const tick = () => {
    const panes = Array.from(document.querySelectorAll<HTMLElement>('.main-scroll, .stack-overlay-inner'))
      .filter((p) => p.getBoundingClientRect().width > 0 && p.clientHeight > 0 && p.offsetParent !== null);
    const lines: string[] = [];
    const se = document.scrollingElement as HTMLElement | null;
    lines.push(`doc ${se?.scrollHeight}/${se?.clientHeight} top=${se?.scrollTop} inner=${innerHeight}`);
    for (const p of panes.slice(-2)) {
      const r = p.getBoundingClientRect();
      const top = r.top - p.scrollTop;
      let deepest: Element | null = null;
      let max = 0;
      p.querySelectorAll('*').forEach((el) => {
        const b = el.getBoundingClientRect();
        if (b.height > 0 && b.bottom - top > max) { max = b.bottom - top; deepest = el; }
      });
      const after = getComputedStyle(p, '::after').height;
      const first = p.firstElementChild as HTMLElement | null;
      lines.push(
        `${describe(p)} still=${p.classList.contains('is-still')} ovf=${getComputedStyle(p).overflowY}\n` +
        ` sh=${p.scrollHeight} ch=${p.clientHeight} st=${Math.round(p.scrollTop)} after=${after} padT=${getComputedStyle(p).paddingTop}\n` +
        ` first=${first ? describe(first) : '-'} firstH=${first?.offsetHeight} padB=${first ? getComputedStyle(first).paddingBottom : '-'}\n` +
        ` lowest=${deepest ? describe(deepest) : '-'} @${Math.round(max)}`,
      );
    }
    box.textContent = lines.join('\n');
  };
  window.setInterval(tick, 500);
}
