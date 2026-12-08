/** Plays a list of audio URLs in order on loop, with short fades between tracks. */
export class PlaylistPlayer {
  private el: HTMLAudioElement | null = null;
  private urls: string[] = [];
  private index = 0;
  private key = '';
  private fadeTimer = 0;
  volume = 0.55;
  onTrack: (i: number) => void = () => {};

  play(urls: string[], key: string) {
    if (key === this.key && this.el && !this.el.paused) return;
    this.stop();
    if (!urls.length) return;
    this.urls = urls;
    this.key = key;
    this.index = 0;
    this.start();
  }

  private start() {
    const el = new Audio(this.urls[this.index]);
    el.volume = 0;
    el.addEventListener('ended', () => this.next());
    this.el = el;
    void el.play().catch(() => {});
    this.fade(this.volume);
    this.onTrack(this.index);
  }

  next() {
    if (!this.urls.length) return;
    this.el?.pause();
    this.index = (this.index + 1) % this.urls.length;
    this.start();
  }

  private fade(to: number) {
    clearInterval(this.fadeTimer);
    const el = this.el;
    if (!el) return;
    this.fadeTimer = window.setInterval(() => {
      const v = el.volume + (to - el.volume) * 0.15;
      el.volume = Math.max(0, Math.min(1, Math.abs(to - v) < 0.01 ? to : v));
      if (el.volume === to) clearInterval(this.fadeTimer);
    }, 50);
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.el) this.fade(v);
  }

  stop() {
    clearInterval(this.fadeTimer);
    this.el?.pause();
    this.el = null;
    this.key = '';
  }

  get current(): number {
    return this.index;
  }
}
