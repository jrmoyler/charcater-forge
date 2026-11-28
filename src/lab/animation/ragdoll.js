import { Quaternion, Vector3 } from 'three';

/**
 * Knockdown/death state machine for the powered ragdoll. The body is never limp during
 * play: it only leaves `animated` through `knockdown()`, its joint motors are always
 * driving toward the fall clip, and with `recover` it gets up through the same clip run
 * backwards before handing control back to the animation graph.
 *
 * animated --knockdown--> falling --clip lands--> grounded
 * grounded --recover after hold--> rising --clip start--> animated
 * grounded (no recover) stays down until reset() or recover().
 */
export class RagdollState {
  constructor({ fallDuration = 1.2, hold = 0.55, riseDuration = 0.95 } = {}) {
    Object.assign(this, { fallDuration, hold, riseDuration });
    this.reset();
  }

  reset() {
    this.state = 'animated';
    this.time = 0;
    this.clip = 0;
    this.recover = false;
    this.direction = { x: 0, z: -1 };
    this.strength = 1;
    this.slide = 0;
  }

  get active() {
    return this.state !== 'animated';
  }

  /** dir is the local push direction (x right, z forward) the hit drives the body toward. */
  knockdown(direction = { x: 0, z: -1 }, strength = 1, { recover = false } = {}) {
    if (this.state === 'falling') {
      this.strength = Math.max(this.strength, strength);
      return false;
    }
    const length = Math.hypot(direction.x, direction.z) || 1;
    this.direction = { x: direction.x / length, z: direction.z / length };
    this.strength = strength;
    this.recover = recover;
    this.state = 'falling';
    this.time = 0;
    this.clip = 0;
    this.slide = 0.35 * strength;
    return true;
  }

  /** Request a get-up from the ground (or abort a fall into a recovery). */
  getUp() {
    this.recover = true;
    if (this.state === 'grounded') this.time = Math.max(this.time, this.hold);
  }

  /**
   * Joint motor strength 0..1. Low at the moment of impact so joints lag and overshoot
   * the clip (the ragdoll read), rising quickly so the body never goes limp.
   */
  get motor() {
    if (this.state === 'falling') return 0.25 + 0.75 * Math.min(1, (this.time / this.fallDuration) ** 1.5);
    return 1;
  }

  update(dt) {
    this.time += dt;
    switch (this.state) {
      case 'falling':
        this.clip = Math.min(1, this.time / this.fallDuration);
        if (this.clip >= 1) { this.state = 'grounded'; this.time = 0; }
        break;
      case 'grounded':
        this.clip = 1;
        if (this.recover && this.time >= this.hold) { this.state = 'rising'; this.time = 0; }
        break;
      case 'rising':
        // Ease out of the floor: fast push-up, slow settle into stance.
        this.clip = 1 - Math.min(1, this.time / this.riseDuration) ** 0.7;
        if (this.time >= this.riseDuration) { this.state = 'animated'; this.time = 0; this.clip = 0; }
        break;
      default:
        this.clip = 0;
    }
    return this.state;
  }

  /** Weight of the ragdoll layer over the animation graph. */
  get blend() {
    if (this.state === 'falling') return Math.min(1, this.time / 0.08);
    if (this.state === 'rising') return 1 - Math.max(0, (this.time / this.riseDuration - 0.72) / 0.28);
    return this.state === 'grounded' ? 1 : 0;
  }
}

const error = new Quaternion(), inverse = new Quaternion(), step = new Quaternion();
const axis = new Vector3();

/**
 * Pose-space powered ragdoll: each joint is a damped angular spring chasing the animated
 * target rotation with the current motor strength. Impulses add angular velocity so a hit
 * direction carries through the chain. No colliders: the fall clip owns ground contact.
 */
export class PoweredJoints {
  constructor(bones, { stiffness = 260, damping = 0.62 } = {}) {
    this.joints = bones.map((bone) => ({ bone, rotation: new Quaternion(), velocity: new Vector3(), live: false }));
    this.stiffness = stiffness;
    this.damping = damping;
  }

  reset() {
    for (const joint of this.joints) { joint.live = false; joint.velocity.set(0, 0, 0); }
  }

  /** Add angular velocity (local axis-angle per second) to the joint at index. */
  impulse(index, x, y, z) {
    this.joints[index]?.velocity.add(axis.set(x, y, z));
  }

  /** Run after the mixer has written the target pose; writes the displayed pose. */
  drive(dt, motor, weight = 1) {
    const k = this.stiffness * motor;
    const c = 2 * this.damping * Math.sqrt(k);
    for (const joint of this.joints) {
      const target = joint.bone.quaternion;
      if (!joint.live) { joint.rotation.copy(target); joint.live = true; }
      for (let left = Math.min(dt, 0.1); left > 1e-7;) {
        const h = Math.min(left, 1 / 240);
        // error = target * current^-1 as a rotation vector
        error.copy(target).multiply(inverse.copy(joint.rotation).invert());
        if (error.w < 0) { error.x = -error.x; error.y = -error.y; error.z = -error.z; error.w = -error.w; }
        const angle = 2 * Math.acos(Math.min(1, error.w));
        const s = Math.sqrt(Math.max(1e-12, 1 - error.w * error.w));
        axis.set(error.x / s, error.y / s, error.z / s).multiplyScalar(angle);
        joint.velocity.addScaledVector(axis, k * h).multiplyScalar(Math.max(0, 1 - c * h));
        const speed = joint.velocity.length();
        if (speed > 1e-8) {
          step.setFromAxisAngle(axis.copy(joint.velocity).multiplyScalar(1 / speed), speed * h);
          joint.rotation.premultiply(step).normalize();
        }
        left -= h;
      }
      if (weight >= 1) target.copy(joint.rotation);
      else target.slerp(joint.rotation, weight);
    }
  }
}
