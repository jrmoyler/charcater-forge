/**
 * Frame-rate independent damped springs. `frequency` is in Hz, `damping` is the ratio
 * (1 = critical, <1 overshoots). Sub-stepped so hitches and hit-stop never explode.
 */
export class Spring {
  constructor(frequency = 4, damping = 1, value = 0) {
    this.frequency = frequency;
    this.damping = damping;
    this.value = value;
    this.velocity = 0;
    this.target = value;
  }

  update(dt, target = this.target) {
    this.target = target;
    const omega = 2 * Math.PI * this.frequency;
    const k = omega * omega, c = 2 * this.damping * omega;
    for (let left = Math.min(dt, 0.1); left > 1e-7;) {
      const h = Math.min(left, 1 / 240);
      this.velocity += (k * (target - this.value) - c * this.velocity) * h;
      this.value += this.velocity * h;
      left -= h;
    }
    return this.value;
  }

  impulse(velocity) {
    this.velocity += velocity;
    return this;
  }

  reset(value = 0) {
    this.value = this.target = value;
    this.velocity = 0;
    return this;
  }
}

/** A chain of springs where each link chases the previous one: follow-through and drag. */
export class SpringChain {
  constructor(links) {
    this.links = links.map(([frequency, damping]) => new Spring(frequency, damping));
  }

  update(dt, target) {
    let drive = target;
    for (const link of this.links) drive = link.update(dt, drive);
    return this.links.map((link) => link.value);
  }

  impulse(index, velocity) {
    this.links[index]?.impulse(velocity);
  }

  reset() {
    for (const link of this.links) link.reset();
  }
}

/** Minimum-jerk crossfade curve. */
export const smootherstep = (t) => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * u * (u * (u * 6 - 15) + 10);
};

/**
 * A blend weight that eases in and out over a duration, retargetable mid-fade
 * without discontinuity in value (crossfades that are interrupted never pop).
 */
export class FadeWeight {
  constructor(value = 0) {
    this.value = value;
    this.from = value;
    this.to = value;
    this.elapsed = 0;
    this.duration = 0;
  }

  set(to, duration) {
    if (to === this.to) return;
    this.from = this.value;
    this.to = to;
    this.elapsed = 0;
    this.duration = Math.max(1e-4, duration);
  }

  update(dt) {
    if (this.value === this.to) return this.value;
    this.elapsed += dt;
    this.value = this.from + (this.to - this.from) * smootherstep(this.elapsed / this.duration);
    if (this.elapsed >= this.duration) this.value = this.to;
    return this.value;
  }
}
