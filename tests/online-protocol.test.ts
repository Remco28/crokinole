import { describe, expect, it } from 'vitest';
import { assignSeats, formatTableCode, isNewer, isTableCode, makeTableCode, readLaunch, readPlacement, readSync, tableFromHash, tableHash, ZERO_STAMP } from '../src/net/protocol';

describe('table codes', () => {
  it('makes readable eight-character codes that survive a link round trip', () => {
    for (let i = 0; i < 50; i++) {
      const code = makeTableCode();
      expect(isTableCode(code)).toBe(true);
      expect(code).not.toMatch(/[01IOL]/);
      expect(tableFromHash(tableHash(code))).toBe(code);
    }
  });
  it('rejects unusable bytes instead of skewing the letters', () => {
    // 248 and above would favour the first letters if taken modulo the alphabet.
    let calls = 0;
    const code = makeTableCode(n => { calls++; return new Uint8Array(n).fill(calls === 1 ? 250 : 0); });
    expect(code).toBe('AAAAAAAA'); expect(calls).toBe(2);
  });
  it('reads links typed loosely and ignores anything else', () => {
    expect(tableFromHash('#table=abcd-efgh')).toBe('ABCDEFGH');
    expect(tableFromHash('table=ABCDEFGH')).toBe('ABCDEFGH');
    expect(tableFromHash('')).toBeNull();
    expect(tableFromHash('#table=ABC')).toBeNull();
    expect(tableFromHash('#table=ABCD-EFG0')).toBeNull();
    expect(tableFromHash('#other=ABCDEFGH')).toBeNull();
    expect(formatTableCode('ABCDEFGH')).toBe('ABCD-EFGH');
  });
});

describe('seats', () => {
  it('needs a second device', () => {
    expect(assignSeats('duel', ['host'])).toBeNull();
    expect(assignSeats('teams', [])).toBeNull();
  });
  it('gives each device a player in a duel; later devices watch', () => {
    expect(assignSeats('duel', ['host', 'guest'])).toEqual(['host', 'guest']);
    expect(assignSeats('duel', ['host', 'guest', 'watcher'])).toEqual(['host', 'guest']);
  });
  it('gives two devices one team each, so partners sit opposite', () => {
    expect(assignSeats('teams', ['host', 'guest'])).toEqual(['host', 'guest', 'host', 'guest']);
    expect(assignSeats('teams', ['host', 'guest', 'third'])).toEqual(['host', 'guest', 'host', 'guest']);
  });
  it('gives four devices one seat each', () => {
    expect(assignSeats('teams', ['a', 'b', 'c', 'd', 'e'])).toEqual(['a', 'b', 'c', 'd']);
    expect(assignSeats('ffa', ['a', 'b', 'c', 'd'])).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('stamps', () => {
  it('prefers the later change, and agrees on a winner for simultaneous ones', () => {
    expect(isNewer({ seq: 1, from: 'a' }, ZERO_STAMP)).toBe(true);
    expect(isNewer({ seq: 2, from: 'a' }, { seq: 3, from: 'b' })).toBe(false);
    const a = { seq: 4, from: 'a' }, b = { seq: 4, from: 'b' };
    expect(isNewer(b, a)).toBe(true); expect(isNewer(a, b)).toBe(false);
    expect(isNewer(a, a)).toBe(false);
  });
});

describe('messages from other devices', () => {
  const launch = { seq: 3, discId: 7, x: 0, y: 12, vx: 1, vy: -40, spin: 2 };
  it('accepts a launch from the shooting line', () => {
    expect(readLaunch(launch)).toEqual(launch);
  });
  it('rejects launches that could not come from this game', () => {
    expect(readLaunch({ ...launch, x: 3 })).toBeNull();
    expect(readLaunch({ ...launch, vy: -1e6 })).toBeNull();
    expect(readLaunch({ ...launch, spin: Number.NaN })).toBeNull();
    expect(readLaunch({ ...launch, discId: -1 })).toBeNull();
    expect(readLaunch({ ...launch, seq: 1.5 })).toBeNull();
    expect(readLaunch(null)).toBeNull();
    expect(readLaunch([launch])).toBeNull();
  });
  it('accepts placements only on the shooting line', () => {
    expect(readPlacement({ discId: 2, x: 12, y: 0 })).toEqual({ discId: 2, x: 12, y: 0 });
    expect(readPlacement({ discId: 2, x: 0, y: 0 })).toBeNull();
    expect(readPlacement({ discId: 2, x: '12', y: 0 })).toBeNull();
  });
  it('checks the shape of a match update before reading the match itself', () => {
    const sync = { seq: 5, seats: ['a', 'b'], match: '{}', remaining: 12000, clock: 30 };
    expect(readSync(sync)).toEqual(sync);
    expect(readSync({ ...sync, remaining: null })).toEqual({ ...sync, remaining: null });
    expect(readSync({ ...sync, seats: ['a', 'b', 'c'] })).toBeNull();
    expect(readSync({ ...sync, seats: ['a', ''] })).toBeNull();
    expect(readSync({ ...sync, clock: 45 })).toBeNull();
    expect(readSync({ ...sync, remaining: -1 })).toBeNull();
    expect(readSync({ ...sync, match: 'x'.repeat(200_001) })).toBeNull();
    expect(readSync({ ...sync, match: { nested: true } })).toBeNull();
  });
});
