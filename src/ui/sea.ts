import type { Theme } from '../themes/theme';

interface Ripple {
  x: number;
  y: number;
  born: number;
}

function shade(hex: string, f: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${ch(n >> 16)}, ${ch((n >> 8) & 255)}, ${ch(n & 255)})`;
}

/** Animated sea drawn on a canvas behind the board: drifting swell lines, glints, and tap ripples. */
export class Sea {
  readonly canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private ripples: Ripple[] = [];
  private raf = 0;
  private running = true;
  private reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private glints = Array.from({ length: 40 }, () => ({ x: Math.random(), y: Math.random(), p: Math.random() * Math.PI * 2 }));
  private pointer: { x: number; y: number } | null = null;

  constructor(private theme: Theme) {
    this.canvas.className = 'sea';
    this.canvas.addEventListener('pointermove', (e) => (this.pointer = this.local(e)));
    this.canvas.addEventListener('pointerleave', () => (this.pointer = null));
    this.loop(performance.now());
  }

  setTheme(t: Theme) {
    this.theme = t;
  }

  private local(e: { clientX: number; clientY: number }) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** Called for taps anywhere on the board that are not on a playable target. */
  ripple(e: { clientX: number; clientY: number }) {
    const p = this.local(e);
    this.ripples.push({ ...p, born: performance.now() });
    if (this.ripples.length > 12) this.ripples.shift();
  }

  hover(e: { clientX: number; clientY: number } | null) {
    this.pointer = e ? this.local(e) : null;
  }

  destroy() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private loop = (now: number) => {
    if (!this.running) return;
    this.draw(now);
    this.raf = requestAnimationFrame(this.loop);
  };

  private draw(now: number) {
    const c = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth;
    const hgt = c.clientHeight;
    if (!w || !hgt) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hgt * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(hgt * dpr);
    }
    const g = this.ctx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const t = this.reduced ? 0 : now / 1000;
    const sea = this.theme.colors.sea;

    const grad = g.createRadialGradient(w / 2, hgt / 2, Math.min(w, hgt) * 0.15, w / 2, hgt / 2, Math.max(w, hgt) * 0.75);
    grad.addColorStop(0, shade(sea, 1.35));
    grad.addColorStop(0.6, sea);
    grad.addColorStop(1, shade(sea, 0.55));
    g.fillStyle = grad;
    g.fillRect(0, 0, w, hgt);

    // Swell lines: layered sines drifting at different speeds give depth.
    g.lineWidth = 1.5;
    for (let layer = 0; layer < 3; layer++) {
      const speed = 12 + layer * 9;
      const amp = 4 + layer * 2;
      const gap = 26 + layer * 10;
      g.strokeStyle = `rgba(255,255,255,${0.05 + layer * 0.025})`;
      for (let y0 = ((t * speed) % gap) - gap; y0 < hgt + gap; y0 += gap) {
        g.beginPath();
        for (let x = 0; x <= w; x += 8) {
          let y = y0 + Math.sin(x / (60 + layer * 25) + t * (0.6 + layer * 0.3) + y0 * 0.05) * amp;
          if (this.pointer) {
            const dx = x - this.pointer.x;
            const dy = y - this.pointer.y;
            const d2 = dx * dx + dy * dy;
            y += (Math.exp(-d2 / 5000) * 10 * dy) / Math.sqrt(d2 + 1);
          }
          if (x === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      }
    }

    for (const s of this.glints) {
      const a = Math.max(0, Math.sin(t * 1.3 + s.p)) ** 6;
      if (a < 0.02) continue;
      g.fillStyle = `rgba(255,255,240,${a * 0.6})`;
      const x = ((s.x * w + t * 6) % w + w) % w;
      g.fillRect(x, s.y * hgt, 3, 1.2);
    }

    const keep: Ripple[] = [];
    for (const r of this.ripples) {
      const age = (now - r.born) / 1000;
      if (age > 1.8) continue;
      keep.push(r);
      for (let k = 0; k < 3; k++) {
        const a = age - k * 0.18;
        if (a <= 0) continue;
        g.strokeStyle = `rgba(255,255,255,${0.55 * (1 - a / 1.8)})`;
        g.lineWidth = 2 - k * 0.5;
        g.beginPath();
        g.ellipse(r.x, r.y, a * 70, a * 42, 0, 0, Math.PI * 2);
        g.stroke();
      }
    }
    this.ripples = keep;
  }
}
