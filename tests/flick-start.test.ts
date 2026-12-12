import { describe, expect, it } from 'vitest';
import { canStartFlick, shouldRotateInstead } from '../src/game/flick';
import { STRAIGHT_SWIPES, startsFlick, turnsToView } from '../src/game/flick-start';
import { DISC } from '../src/sim/constants';

// Red shoots from +y. A disc slid along the line to 25° off centre.
const angle = 25 * Math.PI / 180;
const offCentre = { x: 12 * Math.sin(angle), y: 12 * Math.cos(angle) };
const centred = { x: 0, y: 12 };

describe('straight swipes at a disc moved along the line', () => {
  it('is switched on', () => expect(STRAIGHT_SWIPES).toBe(true));

  it('accepts a start straight below the off-centre disc, which the original corridor refuses', () => {
    const below = { x: offCentre.x, y: offCentre.y + 4 };
    expect(canStartFlick(below, offCentre)).toBe(false);
    expect(startsFlick(below, offCentre)).toBe(true);
  });

  it('keeps that straight-up stroke a shot until it reaches the disc', () => {
    const start = { x: offCentre.x, y: offCentre.y + 4 }, nearer = { x: offCentre.x, y: offCentre.y + 1.5 };
    expect(turnsToView(start, nearer, offCentre)).toBe(false);
  });

  it('accepts every approach the original corridor accepted', () => {
    for (let x = -3; x <= 3; x += 0.25) for (let y = 9; y <= 21; y += 0.25)
      if (canStartFlick({ x, y }, centred)) expect(startsFlick({ x, y }, centred), `${x},${y}`).toBe(true);
  });

  it('still leaves touches beside, in front of or far behind the disc to the camera', () => {
    expect(startsFlick({ x: 4, y: 12 }, centred)).toBe(false); // beside, along the line
    expect(startsFlick({ x: 0, y: 8 }, centred)).toBe(false); // in front, toward the centre
    expect(startsFlick({ x: 0, y: 26 }, centred)).toBe(false); // too far behind
    expect(startsFlick({ x: 10, y: 15 }, centred)).toBe(false); // well outside the cone
  });

  it('turns a sideways or backward drag from behind the disc into a view drag', () => {
    const start = { x: 0, y: 14 };
    expect(turnsToView(start, { x: 2, y: 14 }, centred)).toBe(true);
    expect(turnsToView(start, { x: 0, y: 15 }, centred)).toBe(true);
    expect(turnsToView(start, { x: 0, y: 12.4 }, centred)).toBe(false);
    expect(turnsToView(start, { x: 0, y: 14 - DISC.radius * 0.5 }, centred)).toBe(false); // too small to judge
  });

  it('still lets a stroke started on the disc turn the view only when it moves backward', () => {
    expect(turnsToView({ x: 0, y: 12 }, { x: 0, y: 13 }, centred)).toBe(shouldRotateInstead({ x: 0, y: 12 }, { x: 0, y: 13 }, centred));
    expect(turnsToView({ x: 0, y: 12 }, { x: 0, y: 11 }, centred)).toBe(false);
  });

  it('accepts a swipe straight up the screen at the quadrant end', () => {
    // A legal 45° placement; the seated camera projects a vertical swipe to
    // about 55° from straight inward (round-2 audit), 10° past straight ahead.
    const end = { x: 12 * Math.sin(Math.PI / 4), y: 12 * Math.cos(Math.PI / 4) };
    const heading = (225 - 55.5) * Math.PI / 180;
    const dir = { x: Math.sin(heading), y: Math.cos(heading) };
    const start = { x: end.x - 4 * dir.x, y: end.y - 4 * dir.y };
    expect(canStartFlick(start, end)).toBe(false);
    expect(startsFlick(start, end)).toBe(false); // without the seat, inward only
    expect(startsFlick(start, end, 0)).toBe(true);
    expect(turnsToView(start, { x: start.x + 1.5 * dir.x, y: start.y + 1.5 * dir.y }, end)).toBe(false);
  });

  it('keeps a curved flick from behind the disc a shot, as the original rule did', () => {
    const start = { x: 0, y: 14 }, current = { x: 0.6, y: 13.8 };
    expect(shouldRotateInstead(start, current, centred)).toBe(false);
    expect(turnsToView(start, current, centred)).toBe(false);
  });

  it('never turns the view where the original rule kept a shot from the original corridor', () => {
    for (let x = -1.5; x <= 1.5; x += 0.5) for (let y = 12.5; y <= 19; y += 0.5) {
      const start = { x, y };
      if (!canStartFlick(start, centred)) continue;
      for (let a = 0; a < 360; a += 15) {
        const current = { x: x + Math.sin(a * Math.PI / 180), y: y + Math.cos(a * Math.PI / 180) };
        expect(turnsToView(start, current, centred)).toBe(shouldRotateInstead(start, current, centred));
      }
    }
  });
});
