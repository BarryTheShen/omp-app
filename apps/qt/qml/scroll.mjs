// How the lists scroll (`SmoothScroll.qml`), after Firefox's release defaults on Linux, which Zen keeps
// (.data/docs/native-desktop/SCROLL-RESEARCH.md has the sources):
// - a mouse wheel moves smoothly, each move lasting twice the mean of the last three notches' spacing, 50 to 200 ms,
//   and a notch during a move starts from the move's speed (ScrollAnimationBezierPhysics);
// - a touchpad follows the fingers one to one, and on lift-off glides from the fingers' speed, slowing by 0.2 % each
//   millisecond until 0.01 px/ms (APZ's DesktopFlingPhysics, SimpleVelocityTracker).
// Times are in milliseconds, distances in pixels, speeds in px/ms.

export const WHEEL_MIN_MS = 50;
export const WHEEL_MAX_MS = 200;
/** A move lasts this many times the notches' mean spacing. */
export const WHEEL_RATIO = 2;
/** The spacing assumed before there are three notches: a lone notch moves for 200 ms. */
export const WHEEL_SEED_MS = WHEEL_MAX_MS / WHEEL_RATIO;
export const FLING_FRICTION = 0.002;
export const FLING_STOP = 0.01;
/** The finger samples the lift-off speed is read from: the last five, none closer than 5 ms, none older than 150 ms. */
export const VELOCITY_SAMPLES = 5;
export const VELOCITY_MIN_GAP_MS = 5;
export const VELOCITY_RELEVANT_MS = 150;

/** How long a wheel move lasts after notches at `times` (ascending, the newest last). */
export function wheelDuration(times) {
  const gaps = [];
  for (let i = Math.max(1, times.length - 3); i < times.length; i += 1) gaps.push(times[i] - times[i - 1]);
  while (gaps.length < 3) gaps.unshift(WHEEL_SEED_MS);
  const mean = (gaps[0] + gaps[1] + gaps[2]) / 3;
  return Math.min(WHEEL_MAX_MS, Math.max(WHEEL_MIN_MS, mean * WHEEL_RATIO));
}

/**
 * A wheel move from `from` at speed `speed` to `to` over `duration`: where it is and how fast at `t` (a cubic that
 * starts at the speed it had and ends at rest, so a notch during a move does not jolt).
 */
export function wheelAt(from, speed, to, duration, t) {
  if (t >= duration) return { position: to, speed: 0, done: true };
  const s = Math.max(0, t) / duration;
  const distance = to - from;
  const v0 = speed * duration; // the start speed as distance per whole move
  // Hermite: p(s) = h00·0 + h10·v0 + h01·d + h11·0
  const h10 = s * s * s - 2 * s * s + s;
  const h01 = -2 * s * s * s + 3 * s * s;
  const dh10 = 3 * s * s - 4 * s + 1;
  const dh01 = -6 * s * s + 6 * s;
  return {
    position: from + h10 * v0 + h01 * distance,
    speed: (dh10 * v0 + dh01 * distance) / duration,
    done: false,
  };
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
