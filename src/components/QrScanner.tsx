import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Button, Sheet } from './ui';
import { Icon } from './Icon';

/**
 * Reads a QR code with the camera and hands back what it says.
 *
 * The live view is the camera through the web view, a frame at a time into
 * jsQR. Where the web view can't have the camera (permission refused, or a
 * build that doesn't allow it), a photo of the code does the same job: the
 * system camera takes it and the same reader looks at it.
 *
 * `accept` decides whether what was read is the code wanted; anything else
 * is passed over and the scan keeps looking.
 */
export function QrScanner({
  open, onClose, onRead, accept, title = 'Scan QR code', hint,
}: {
  open: boolean;
  onClose: () => void;
  onRead: (text: string) => void;
  accept: (text: string) => boolean;
  title?: string;
  hint?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [live, setLive] = useState<'starting' | 'on' | 'off'>('starting');
  const [wrong, setWrong] = useState(false);
  const done = useRef(false);
  const latest = useRef({ onRead, accept });
  latest.current = { onRead, accept };

  /** What one picture says, or null. */
  const read = (source: CanvasImageSource, w: number, h: number) => {
    if (!w || !h) return null;
    const c = (canvas.current ??= document.createElement('canvas'));
    // Big enough to read, small enough to read quickly.
    const scale = Math.min(1, 900 / Math.max(w, h));
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, c.width, c.height);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    return jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' })?.data ?? null;
  };

  const found = (text: string | null) => {
    if (!text || done.current) return false;
    if (!latest.current.accept(text)) {
      setWrong(true);
      return false;
    }
    done.current = true;
    latest.current.onRead(text);
    return true;
  };

  useEffect(() => {
    if (!open) return;
    done.current = false;
    setWrong(false);
    setLive('starting');
    let stream: MediaStream | null = null;
    let frame = 0;
    let stopped = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera');
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (stopped) return;
        const v = video.current;
        if (!v) return;
        v.srcObject = stream;
        v.setAttribute('playsinline', 'true');
        await v.play();
        setLive('on');
        const tick = () => {
          if (stopped || done.current) return;
          if (v.readyState >= 2 && found(read(v, v.videoWidth, v.videoHeight))) return;
          frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      } catch {
        if (!stopped) setLive('off');
      }
    })();
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open]);

  const fromPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      const bmp = await createImageBitmap(file);
      if (!found(read(bmp, bmp.width, bmp.height))) setWrong(true);
    } catch {
      setWrong(true);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <div className="qr-scan">
        <div className={`qr-view is-${live}`}>
          <video ref={video} muted playsInline />
          {live === 'on' && <span className="qr-frame" aria-hidden />}
          {live !== 'on' && (
            <div className="qr-view-note">
              <Icon name="scan-line" size={28} />
              <p>{live === 'starting' ? 'Opening the camera…' : "The camera can't open here. Take a photo of the code instead."}</p>
            </div>
          )}
        </div>
        <p className="qr-hint">
          {wrong ? "That isn't a flow pairing code. Point at the code on your Mac." : hint}
        </p>
        <label className="qr-photo">
          <input
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => {
              void fromPhoto(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <Button icon="camera" tone={live === 'off' ? 'primary' : undefined} onClick={(e) => {
            (e.currentTarget.parentElement?.querySelector('input') as HTMLInputElement | null)?.click();
          }}>
            Take a photo instead
          </Button>
        </label>
      </div>
    </Sheet>
  );
}
