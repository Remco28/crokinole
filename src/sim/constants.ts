// NCA tournament dimensions. 1 unit = 1 inch. Board center at (0,0).
// Locked decisions: airborne = impact-pops only, aim = fading ghost, FFA = cutthroat.

export const BOARD = {
  playRadius: 13.0,
  ditchOuterRadius: 14.75, // 1.75-inch gutter comfortably fits a flat 1.25-inch disc
  ring15: 4.0,
  ring10: 8.0,
  ring5: 12.0,
  holeRadius: 1.375 / 2,
  holeDepth: 0.24, // about 64% of the disc height; top sits closer to flush
  holeCaptureRadius: 0.6, // wider slow inward settling region; full clearance required to score
  lineWidth: 1 / 16,
} as const;

export const DISC = {
  radius: 1.25 / 2,
  height: 3 / 8,
  edgeRadius: 1 / 16,
  contactRadius: 1.25 / 2 - 1 / 16, // flat bottom footprint, inside the rounded edge
} as const;

export const PEGS = {
  count: 8,
  radius: 0.5 / 2.54, // ~1cm dia -> inches (~0.197)
  ringRadius: 4.0, // on the 15-circle, every 45deg
  angleOffset: Math.PI / 8, // leave each player’s center shooting lane open
  height: 0.8, // exposed rubber-covered post; mounting thread is below the board
} as const;

// Dimensionless padding on the peg plus tilt-aware projected disc radius.
export const PEG_COLLISION_MARGIN = 1.02;

// Gameplay tunables; see the center-hole guide in README.md.
export const TUNE = {
  surfaceGravity: 386, // in/s^2; physical 1 g for sliding/axial friction, independent of stylized vertical motion
  frictionMu: 0.114, // a touch less grip than 0.1175 so discs glide a little farther; power and bounce unchanged
  frictionViscous: 0.05,
  spinFrictionRatio: 0.12, // axial Coulomb torque only; strong grounded spin rests in ~1–2s
  restitutionDisc: 0.8,
  restitutionPeg: 0.62,
  gravityZ: 180.0, // in/s^2 for hop channel
  landBounce: 0.35,
  maxStepMove: 0.2, // inches per substep (CCD guard)
  sleepSpeed: 0.15,
  sleepSpin: 0.04, // rad/s; finite axial rest below imperceptible rim speed
  contactFrictionDisc: 0.18, // wood rims: Coulomb bound on tangential impulse
  contactFrictionPeg: 0.28, // rubber posts have more tangential grip
  contactFrictionLip: 0.12, // conservative wood lip contact; no free-flight curl
  holeCaptureSpeed: 29, // eased from 32: a disc that would roll ~10 in past center (was ~11.5) still drops
  holeWeightShiftSpeed: 72, // grounded crossings can still receive a weaker weight-shift pull
  holeSinkDip: 0.03, // modest engagement threshold for a mostly-submerged disc
  holeDropOverlap: 0.48, // unsupported footprint fraction needed for a dipped disc to tip through
  holeMaxSinkTilt: 0.7, // about 40 degrees; a tipped disc may still fall into the opening
  holeLipBevel: 0.025, // effective rounded lip contact depth
  holeLipLoss: 0.65, // fraction of outward normal speed lost at full engagement
  holeTiltSpring: 24,
  holeTiltDamping: 7,
  rollingFrictionRatio: 0.2,
} as const;

export function pegPositions(): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < PEGS.count; i++) {
    const a = (i / PEGS.count) * Math.PI * 2 + PEGS.angleOffset;
    out.push({ x: Math.cos(a) * PEGS.ringRadius, y: Math.sin(a) * PEGS.ringRadius });
  }
  return out;
}
