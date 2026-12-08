const PIP_LAYOUT: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function face(el: HTMLElement, n: number) {
  el.replaceChildren(
    ...Array.from({ length: 9 }, (_, i) => {
      const d = document.createElement('i');
      if (PIP_LAYOUT[n].includes(i)) d.className = 'pip';
      return d;
    }),
  );
}

/** Two dice that tumble across the board and settle on the rolled values. */
export class DiceOverlay {
  readonly el = document.createElement('div');
  private dice = [document.createElement('div'), document.createElement('div')];
  private total = document.createElement('div');
  private timers: number[] = [];

  constructor() {
    this.el.className = 'dice-overlay';
    this.total.className = 'dice-total';
    for (const d of this.dice) {
      d.className = 'die';
      face(d, 1);
      this.el.append(d);
    }
    this.el.append(this.total);
  }

  show(values: [number, number], duration = 900) {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    const quick = duration < 300;
    this.el.classList.remove('settled', 'rolling', 'hidden');
    this.total.textContent = '';
    void this.el.offsetWidth;
    this.el.classList.add('rolling');
    this.dice.forEach((d, i) => {
      d.style.setProperty('--dx', `${(i ? 1 : -1) * (30 + Math.random() * 40)}px`);
      d.style.setProperty('--rot', `${(Math.random() < 0.5 ? -1 : 1) * (540 + Math.random() * 360)}deg`);
      d.style.setProperty('--dur', `${duration}ms`);
    });
    const flips = quick ? 0 : Math.floor(duration / 70);
    for (let k = 0; k < flips; k++)
      this.timers.push(window.setTimeout(() => this.dice.forEach((d) => face(d, 1 + Math.floor(Math.random() * 6))), k * 70));
    this.timers.push(
      window.setTimeout(() => {
        this.dice.forEach((d, i) => face(d, values[i]));
        this.el.classList.remove('rolling');
        this.el.classList.add('settled');
        const sum = values[0] + values[1];
        this.total.textContent = String(sum);
        this.total.classList.toggle('seven', sum === 7);
      }, quick ? 0 : duration),
    );
  }

  /** Shows the last roll without animation (e.g. after a resume). */
  rest(values: [number, number] | null) {
    if (!values) {
      this.el.classList.add('hidden');
      return;
    }
    this.dice.forEach((d, i) => face(d, values[i]));
    this.total.textContent = String(values[0] + values[1]);
    this.el.classList.remove('rolling', 'hidden');
    this.el.classList.add('settled');
  }
}
