/**
 * A picture of part of the page, drawn the way the page draws it: for the
 * glass bar (`glassBar.ts`), which UIKit lays over the web view, so the
 * page's own title would sit under the glass, blurred. The title goes on
 * top of the glass as this picture instead.
 *
 * It draws what a head holds and nothing grander: text, glyph by glyph
 * where the page put each one (so its kerning, tracking and ellipsis come
 * out the same), filled and outlined boxes (an avatar's disc, an icon's
 * tile), the page's SVG icons, and images it is allowed to read.
 */

type Op =
  | { kind: 'box'; x: number; y: number; w: number; h: number; r: number; fill: string | null;
      line: string | null; lineW: number; alpha: number; clip: DOMRect | null }
  | { kind: 'text'; x: number; y: number; text: string; font: string; color: string; alpha: number;
      clip: DOMRect | null }
  | { kind: 'svg'; x: number; y: number; w: number; h: number; markup: string; alpha: number;
      clip: DOMRect | null }
  | { kind: 'img'; x: number; y: number; w: number; h: number; el: HTMLImageElement; alpha: number;
      clip: DOMRect | null; radius: number };

const clear = (c: string) => !c || c === 'transparent' || /rgba?\([^)]*,\s*0\)$/.test(c);
const px = (v: string, size: number) =>
  v.endsWith('%') ? (parseFloat(v) / 100) * size : parseFloat(v) || 0;

/** Where an element's box is cut off by one around it that hides its
 *  overflow, if one does. */
function clipOf(el: Element, root: Element): DOMRect | null {
  let clip: DOMRect | null = null;
  for (let e: Element | null = el; e && e !== root.parentElement; e = e.parentElement) {
    const s = getComputedStyle(e);
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
    const r = e.getBoundingClientRect();
    if (!clip) clip = r;
    else {
      const x = Math.max(clip.left, r.left);
      const y = Math.max(clip.top, r.top);
      clip = new DOMRect(x, y, Math.min(clip.right, r.right) - x, Math.min(clip.bottom, r.bottom) - y);
    }
  }
  return clip;
}

const measurer = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;

function fontOf(s: CSSStyleDeclaration) {
  return `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
}

function cased(text: string, s: CSSStyleDeclaration) {
  if (s.textTransform === 'uppercase') return text.toUpperCase();
  if (s.textTransform === 'lowercase') return text.toLowerCase();
  return text;
}

/** Every glyph of a text node, at the place the page laid it out. */
function textOps(node: Text, root: Element, alpha: number, ops: Op[]) {
  const el = node.parentElement;
  if (!el || !measurer) return;
  const s = getComputedStyle(el);
  if (s.visibility !== 'visible') return;
  const font = fontOf(s);
  measurer.font = font;
  const data = node.data;
  const clip = clipOf(el, root);
  // A title cut short with an ellipsis: glyphs stop where the page's did.
  let ellipsis: DOMRect | null = null;
  for (let e: HTMLElement | null = el; e && e !== root; e = e.parentElement) {
    const es = getComputedStyle(e);
    if (es.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 0.5) {
      ellipsis = e.getBoundingClientRect();
      break;
    }
  }
  const dots = '…';
  const dotsW = ellipsis ? measurer.measureText(dots).width : 0;
  const range = document.createRange();
  let lastRight = -1;
  let lastY = 0;
  let cut = false;
  for (let i = 0; i < data.length; ) {
    const cp = data.codePointAt(i) ?? 0;
    const len = cp > 0xffff ? 2 : 1;
    const ch = data.slice(i, i + len);
    range.setStart(node, i);
    range.setEnd(node, i + len);
    i += len;
    if (/\s/.test(ch)) continue;
    const r = range.getClientRects()[0];
    if (!r || r.width === 0) continue;
    if (ellipsis && r.right > ellipsis.right - dotsW + 0.5) {
      cut = true;
      break;
    }
    const m = measurer.measureText(ch);
    const ascent = m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent;
    const descent = m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent;
    const baseline = r.top + (r.height - (ascent + descent)) / 2 + ascent;
    ops.push({ kind: 'text', x: r.left, y: baseline, text: cased(ch, s), font, color: s.color, alpha, clip });
    lastRight = r.right;
    lastY = baseline;
  }
  if (cut && lastRight >= 0) {
    ops.push({ kind: 'text', x: lastRight, y: lastY, text: dots, font, color: s.color, alpha, clip: null });
  }
}

function svgOp(svg: SVGSVGElement, root: Element, alpha: number): Op | null {
  const r = svg.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return null;
  const s = getComputedStyle(svg);
  if (s.visibility !== 'visible') return null;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', String(r.width));
  copy.setAttribute('height', String(r.height));
  // `currentColor` and the stroke the page's own CSS set, which a picture of
  // the SVG on its own would not know.
  copy.style.color = s.color;
  copy.setAttribute('color', s.color);
  if (s.strokeWidth) copy.setAttribute('stroke-width', s.strokeWidth);
  return { kind: 'svg', x: r.left, y: r.top, w: r.width, h: r.height,
    markup: new XMLSerializer().serializeToString(copy), alpha, clip: clipOf(svg, root) };
}

/** What `root` shows, as the operations that would draw it again. */
function collect(root: HTMLElement, skip: (el: Element) => boolean): Op[] {
  const ops: Op[] = [];
  const walk = (el: Element, alpha: number) => {
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        if ((child as Text).data.trim()) textOps(child as Text, root, alpha, ops);
        continue;
      }
      if (!(child instanceof Element) || skip(child)) continue;
      const s = getComputedStyle(child);
      if (s.display === 'none') continue;
      const a = alpha * (parseFloat(s.opacity) || 0);
      if (a < 0.01) continue;
      if (child instanceof SVGSVGElement) {
        const op = svgOp(child, root, a);
        if (op) ops.push(op);
        continue;
      }
      const r = child.getBoundingClientRect();
      // Kept for screen readers only (`sr-only`): a pixel, clipped away.
      if ((r.width <= 1 || r.height <= 1) && s.overflow !== 'visible') continue;
      const visible = s.visibility === 'visible' && r.width > 0 && r.height > 0;
      if (visible) {
        const radius = px(s.borderTopLeftRadius, Math.min(r.width, r.height));
        const lineW = parseFloat(s.borderTopWidth) || 0;
        const fill = clear(s.backgroundColor) ? null : s.backgroundColor;
        const line = lineW > 0 && !clear(s.borderTopColor) && s.borderTopStyle !== 'none' ? s.borderTopColor : null;
        if (fill || line) {
          ops.push({ kind: 'box', x: r.left, y: r.top, w: r.width, h: r.height, r: radius, fill, line,
            lineW, alpha: a, clip: clipOf(child.parentElement ?? child, root) });
        }
        if (child instanceof HTMLImageElement && child.complete && child.naturalWidth > 0) {
          // A photo is usually rounded by its frame (`overflow: hidden` on a
          // round parent), not by itself: without the frame's corner it was
          // painted square once the head was drawn natively on scroll.
          const frame = child.parentElement;
          let round = radius;
          if (frame && getComputedStyle(frame).overflow !== 'visible') {
            const fr = frame.getBoundingClientRect();
            round = Math.max(round, px(getComputedStyle(frame).borderTopLeftRadius, Math.min(fr.width, fr.height)));
          }
          ops.push({ kind: 'img', x: r.left, y: r.top, w: r.width, h: r.height, el: child, alpha: a,
            clip: clipOf(child, root), radius: round });
        }
      }
      walk(child, a);
    }
  };
  walk(root, 1);
  return ops;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + k, y);
  ctx.arcTo(x + w, y, x + w, y + h, k);
  ctx.arcTo(x + w, y + h, x, y + h, k);
  ctx.arcTo(x, y + h, x, y, k);
  ctx.arcTo(x, y, x + w, y, k);
  ctx.closePath();
}

function loadSvg(markup: string): Promise<HTMLImageElement | null> {
  return new Promise((done) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  });
}

function draw(ops: Op[], svgs: Map<Op, HTMLImageElement | null>, box: DOMRect, scale: number, images: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(box.width * scale);
  canvas.height = Math.ceil(box.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);
  ctx.translate(-box.left, -box.top);
  ctx.textBaseline = 'alphabetic';
  for (const op of ops) {
    ctx.save();
    ctx.globalAlpha = op.alpha;
    if (op.clip) {
      ctx.beginPath();
      ctx.rect(op.clip.left, op.clip.top, op.clip.width, op.clip.height);
      ctx.clip();
    }
    if (op.kind === 'box') {
      roundRect(ctx, op.x, op.y, op.w, op.h, op.r);
      if (op.fill) {
        ctx.fillStyle = op.fill;
        ctx.fill();
      }
      if (op.line) {
        roundRect(ctx, op.x + op.lineW / 2, op.y + op.lineW / 2, op.w - op.lineW, op.h - op.lineW, op.r);
        ctx.strokeStyle = op.line;
        ctx.lineWidth = op.lineW;
        ctx.stroke();
      }
    } else if (op.kind === 'text') {
      ctx.font = op.font;
      ctx.fillStyle = op.color;
      ctx.fillText(op.text, op.x, op.y);
    } else if (op.kind === 'svg') {
      const img = svgs.get(op);
      if (img) ctx.drawImage(img, op.x, op.y, op.w, op.h);
    } else if (op.kind === 'img' && images) {
      if (op.radius > 0) {
        roundRect(ctx, op.x, op.y, op.w, op.h, op.radius);
        ctx.clip();
      }
      ctx.drawImage(op.el, op.x, op.y, op.w, op.h);
    }
    ctx.restore();
  }
  return canvas;
}

/**
 * Draws what `root` shows inside `box` (in the viewport's CSS pixels), at
 * `scale` pixels to the point, as a PNG in base64. `skip` leaves out
 * whatever UIKit draws itself (the glass buttons). Taken in one go, so a
 * class put on for the page's own sake (`prepare`) can be lifted for the
 * moment of looking and put straight back, with no frame drawn between.
 */
export async function paintRegion(
  root: HTMLElement,
  box: DOMRect,
  opts: { scale?: number; skip?: (el: Element) => boolean; prepare?: () => () => void } = {},
): Promise<string | null> {
  if (box.width < 1 || box.height < 1) return null;
  try {
    await document.fonts?.ready;
  } catch {
    /* draw with what there is */
  }
  const restore = opts.prepare?.();
  let ops: Op[];
  try {
    ops = collect(root, opts.skip ?? (() => false));
  } finally {
    restore?.();
  }
  const svgs = new Map<Op, HTMLImageElement | null>();
  await Promise.all(
    ops.filter((o) => o.kind === 'svg').map(async (o) => {
      svgs.set(o, await loadSvg((o as Extract<Op, { kind: 'svg' }>).markup));
    }),
  );
  const scale = opts.scale ?? window.devicePixelRatio ?? 2;
  for (const images of [true, false]) {
    const canvas = draw(ops, svgs, box, scale, images);
    if (!canvas) return null;
    try {
      return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
    } catch {
      // An image from elsewhere spoils the canvas for reading: again without.
    }
  }
  return null;
}
