import { describe, expect, it } from 'vitest';
import { TUNE } from '../src/sim/constants';
import { makeDisc, moving, step, type Shot } from '../src/sim/physics';

// A straight shot from the shooting line at a speed that, without the hole,
// would roll `past` inches beyond the center. Pegs leave this lane open.
const shot = (): Shot => ({ touched: new Set([1]), opponentContact: false, side: 0, sideOf: n => n });
const glide = (v: number) => {
  const k = TUNE.frictionMu * TUNE.surfaceGravity, c = TUNE.frictionViscous;
  return (v - (k / c) * Math.log(1 + c * v / k)) / c;
};
function straight(past: number) {
  let lo = 0, hi = 400;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (glide(m) < 12 + past) lo = m; else hi = m; }
  const d = makeDisc(1, 0, 0, 12); d.vy = -lo;
  for (let i = 0; i < 2400 && moving(d); i++) step([d], 1 / 120, shot(), true);
  return d.state;
}
describe('twenty hole difficulty (gameplay tuning step 1)', () => {
  it('uses the eased capture speed', () => {
    expect(TUNE.holeCaptureSpeed).toBe(29);
    expect(TUNE.holeWeightShiftSpeed).toBe(72);
  });
  it('still drops a well-judged straight shot', () => {
    for (const past of [0.5, 3, 6, 9]) expect(straight(past), `past ${past}`).toBe('sunk');
  });
  it('lets a shot that would roll 11 inches past the center ride over, which the old gate caught', () => {
    expect(straight(11)).toBe('board');
    const tune = TUNE as { holeCaptureSpeed: number }, saved = tune.holeCaptureSpeed;
    try { tune.holeCaptureSpeed = 32; expect(straight(11)).toBe('sunk'); } finally { tune.holeCaptureSpeed = saved; }
  });
});
