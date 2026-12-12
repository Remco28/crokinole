// Which touches begin a shot, and when a shot attempt becomes a view drag.
//
// The original rule (canStartFlick / shouldRotateInstead in flick.ts) only
// accepts a start in a narrow corridor straight behind the disc, measured
// along the line from the board's centre. Once the disc is moved along the
// shooting line, a swipe straight up the screen approaches it at an angle,
// starts outside that corridor and turns the view instead of shooting.
//
// The wider rule also accepts any approach aimed at the disc from behind,
// within APPROACH_CONE of straight inward or of straight ahead from the seat:
// every shot direction a player can take from their quadrant. Set STRAIGHT_SWIPES to false to return to the
// original rule exactly.
import { DISC } from '../sim/constants';
import { canStartFlick, shouldRotateInstead } from './flick';

type Point = { x: number; y: number };

export const STRAIGHT_SWIPES = true;
const APPROACH_CONE = 50 * Math.PI / 180;
const CURVE_CONE = 65 * Math.PI / 180; // how far a stroke may bend before it is a view drag
const REACH = 12; // inches from the disc; a zoomed-out view puts the rim close to the disc

// Angle between the start→disc direction and a direction (unit vector).
function angleFrom(start: Point, disc: Point, dir: Point) {
  const vx = disc.x - start.x, vy = disc.y - start.y, length = Math.hypot(vx, vy);
  if (length < 1e-9) return 0;
  const cos = (vx * dir.x + vy * dir.y) / length;
  return Math.acos(Math.max(-1, Math.min(1, cos)));
}

// seatAngle is the shooter's seat (board direction (sin, cos)); with it, a
// swipe straight ahead from the seat also counts, which matters at the
// quadrant ends where straight inward is 45 degrees off straight ahead.
export function startsFlick(p: Point, disc: Point, seatAngle?: number) {
  if (canStartFlick(p, disc) || !STRAIGHT_SWIPES) return canStartFlick(p, disc);
  const distance = Math.hypot(p.x - disc.x, p.y - disc.y);
  if (distance > REACH + DISC.radius) return false;
  const radius = Math.hypot(disc.x, disc.y);
  const inward = radius < 1e-9 ? { x: 0, y: -1 } : { x: -disc.x / radius, y: -disc.y / radius };
  if (angleFrom(p, disc, inward) <= APPROACH_CONE) return true;
  if (seatAngle === undefined) return false;
  return angleFrom(p, disc, { x: -Math.sin(seatAngle), y: -Math.cos(seatAngle) }) <= APPROACH_CONE;
}

// Before the stroke reaches the disc, it becomes a view drag once it clearly
// heads somewhere other than the disc. A start inside the original corridor
// keeps the original rule exactly, so a curved flick from behind the disc is
// never turned into a view drag by the wider rule.
export function turnsToView(start: Point, current: Point, disc: Point) {
  if (!STRAIGHT_SWIPES || canStartFlick(start, disc)) return shouldRotateInstead(start, current, disc);
  const mx = current.x - start.x, my = current.y - start.y, moved = Math.hypot(mx, my);
  if (moved < DISC.radius * 0.7) return false;
  const tx = disc.x - start.x, ty = disc.y - start.y, toDisc = Math.hypot(tx, ty);
  const cos = (mx * tx + my * ty) / (moved * toDisc);
  return cos < Math.cos(CURVE_CONE);
}
