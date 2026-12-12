// Which touches begin a shot, and when a shot attempt becomes a view drag.
//
// The original rule (canStartFlick / shouldRotateInstead in flick.ts) only
// accepts a start in a narrow corridor straight behind the disc, measured
// along the line from the board's centre. Once the disc is moved along the
// shooting line, a swipe straight up the screen approaches it at an angle,
// starts outside that corridor and turns the view instead of shooting.
//
// The wider rule also accepts any approach aimed at the disc from behind,
// within APPROACH_CONE of straight inward: every shot direction a player can
// take from their quadrant. Set STRAIGHT_SWIPES to false to return to the
// original rule exactly.
import { DISC } from '../sim/constants';
import { canStartFlick, shouldRotateInstead } from './flick';

type Point = { x: number; y: number };

export const STRAIGHT_SWIPES = true;
const APPROACH_CONE = 50 * Math.PI / 180;
const REACH = 8; // inches behind the disc, as in the original corridor

// Angle between the start→disc direction and straight inward at the disc.
function approachAngle(start: Point, disc: Point) {
  const vx = disc.x - start.x, vy = disc.y - start.y, length = Math.hypot(vx, vy);
  const radius = Math.hypot(disc.x, disc.y);
  if (length < 1e-9 || radius < 1e-9) return 0;
  const cos = -(vx * disc.x + vy * disc.y) / (length * radius);
  return Math.acos(Math.max(-1, Math.min(1, cos)));
}

export function startsFlick(p: Point, disc: Point) {
  if (canStartFlick(p, disc) || !STRAIGHT_SWIPES) return canStartFlick(p, disc);
  const distance = Math.hypot(p.x - disc.x, p.y - disc.y);
  return distance <= REACH + DISC.radius && approachAngle(p, disc) <= APPROACH_CONE;
}

// Before the stroke reaches the disc, it becomes a view drag once it clearly
// heads somewhere other than the disc.
export function turnsToView(start: Point, current: Point, disc: Point) {
  if (!STRAIGHT_SWIPES) return shouldRotateInstead(start, current, disc);
  const mx = current.x - start.x, my = current.y - start.y, moved = Math.hypot(mx, my);
  if (moved < DISC.radius * 0.7) return false;
  const tx = disc.x - start.x, ty = disc.y - start.y, toDisc = Math.hypot(tx, ty);
  // A start on the disc itself: only a backward (outward) move turns the view.
  if (toDisc <= DISC.radius) return shouldRotateInstead(start, current, disc);
  const cos = (mx * tx + my * ty) / (moved * toDisc);
  return cos < Math.cos(APPROACH_CONE);
}
