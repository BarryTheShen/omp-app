// How the lists scroll (`SmoothScroll.qml`), as Zen does on Linux, measured with the scroll bench
// (.data/docs/native-desktop/SCROLL-PLAN.md has the numbers; SCROLL-RESEARCH.md the sources):
// - a mouse wheel notch moves the aim 114 px, and the list follows the aim as a critically damped spring with a 45 ms
//   time constant (Firefox's spring physics: half way in about 60 ms, at rest in about 300 ms); notches in a row move
//   the aim on and the spring keeps its speed, so they chain without a jolt;
// - a touchpad moves the list 7.6 px for each pixel the system reports (GTK hands Firefox a tenth of it, which Firefox
//   turns into lines; Zen moved 7 to 8 times the input in the bench), and on lift-off glides from the fingers' speed,
//   slowing by 0.2 % each millisecond until 0.01 px/ms (APZ's DesktopFlingPhysics, SimpleVelocityTracker).
// Times are in milliseconds, distances in pixels, speeds in px/ms.

/** Pixels a wheel notch moves. */
export const WHEEL_NOTCH_PX = 114;
/** The wheel spring's time constant. */
export const WHEEL_TAU_MS = 45;
/** The wheel move is at rest within half a pixel of its aim, slower than this. */
export const WHEEL_REST_SPEED = 0.02;
/** List pixels per touchpad pixel. */
export const TOUCHPAD_SCALE = 7.6;
export const FLING_FRICTION = 0.002;
export const FLING_STOP = 0.01;
/** The finger samples the lift-off speed is read from: the last five, none closer than 5 ms, none older than 150 ms. */
export const VELOCITY_SAMPLES = 5;
export const VELOCITY_MIN_GAP_MS = 5;
export const VELOCITY_RELEVANT_MS = 150;

/**
 * One step of the wheel's spring: `offset` from the aim and `speed` now, `elapsed` ms later (the exact solution of a
 * critically damped spring, so a long frame does not overshoot). `done` once it is at rest on the aim.
 */
export function springStep(offset, speed, elapsed) {
  const w = 1 / WHEEL_TAU_MS;
  const decay = Math.exp(-w * elapsed);
  const c2 = speed + w * offset;
  const next = (offset + c2 * elapsed) * decay;
  const nextSpeed = (c2 - w * (offset + c2 * elapsed)) * decay;
  const done = Math.abs(next) < 0.5 && Math.abs(nextSpeed) < WHEEL_REST_SPEED;
  return { offset: done ? 0 : next, speed: done ? 0 : nextSpeed, done };
}

/** The fingers' speed at lift-off from `samples` ([{t, position}], oldest first), or 0. */
export function liftOffSpeed(samples) {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1].t;
  const kept = [];
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i];
    const before = kept.length > 0 ? kept[kept.length - 1] : null;
    if (before !== null && sample.t - before.t < VELOCITY_MIN_GAP_MS) continue;
    kept.push(sample);
  }
  const speeds = [];
  for (let i = 1; i < kept.length; i += 1) {
    if (last - kept[i].t > VELOCITY_RELEVANT_MS) continue;
    speeds.push((kept[i].position - kept[i - 1].position) / (kept[i].t - kept[i - 1].t));
  }
  const recent = speeds.slice(-VELOCITY_SAMPLES);
  if (recent.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < recent.length; i += 1) sum += recent[i];
  return sum / recent.length;
}

/** One step of a glide: `elapsed` ms later, the distance moved and the speed left; `done` once it stopped. */
export function flingStep(speed, elapsed) {
  const next = speed * Math.pow(1 - FLING_FRICTION, elapsed);
  // The distance is the speed's integral over the step: v·(r^Δt − 1)/ln r with r = 1 − friction.
  const rate = Math.log(1 - FLING_FRICTION);
  const moved = (speed * (Math.pow(1 - FLING_FRICTION, elapsed) - 1)) / rate;
  const done = Math.abs(next) <= FLING_STOP;
  return { moved, speed: done ? 0 : next, done };
}

/** The whole distance a glide from `speed` goes (for tests and for clamping at the list's ends). */
export function flingDistance(speed) {
  if (Math.abs(speed) <= FLING_STOP) return 0;
  const rate = Math.log(1 - FLING_FRICTION);
  return (FLING_STOP * Math.sign(speed) - speed) / rate;
}
