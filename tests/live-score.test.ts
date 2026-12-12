import { describe, expect, it } from 'vitest';
import { liveRound } from '../src/game/live-score';
import { completeRound } from '../src/game/rules';
import { CLASSIC, completeTournamentRound, type MatchFormat } from '../src/game/format';
import type { Disc } from '../src/sim/physics';

const disc = (id: number, owner: number, x: number, y: number, state: Disc['state'] = 'board') =>
  ({ id, owner, x, y, vx: 0, vy: 0, z: 0, vz: 0, spin: 0, angle: 0, state }) as Disc;
// Red: a 20, a 15 and a 5. Blue: two 10s and a disc in the ditch.
const board = [disc(0, 0, 0, 0, 'sunk'), disc(1, 0, 1, 1), disc(2, 0, 0, 10), disc(3, 1, 5, 0), disc(4, 1, 0, -5), disc(5, 1, 0, 14, 'out')];

describe('live round score', () => {
  it('counts what is on the board, as the end of round would', () => {
    const live = liveRound(board, 'duel', CLASSIC);
    expect(live.onBoard).toEqual([40, 20]);
    expect(live.pending).toEqual([20, 0]);
    expect(live.pending).toEqual(completeRound(board, 'duel', [0, 0]).sides.map(s => s.awarded));
  });

  it('gives tournament round points, matching the tournament round result', () => {
    const format: MatchFormat = { scoring: 'tournament', games: 1 };
    const live = liveRound(board, 'duel', format);
    expect(live.pending).toEqual([2, 0]);
    expect(live.pending).toEqual(completeTournamentRound(board, 'duel', [0, 0], 1, format, [0, 0]).sides.map(s => s.awarded));
    expect(liveRound([], 'duel', format).pending).toEqual([1, 1]);
  });

  it('adds teammates together and gives free-for-all players their own totals', () => {
    const teams = [disc(0, 0, 0, 0, 'sunk'), disc(1, 2, 1, 1), disc(2, 1, 5, 0), disc(3, 3, 0, -5)];
    expect(liveRound(teams, 'teams', CLASSIC).onBoard).toEqual([35, 20]);
    const ffa = [disc(0, 0, 0, 0, 'sunk'), disc(1, 1, 1, 1), disc(2, 2, 5, 0), disc(3, 3, 0, 10)];
    expect(liveRound(ffa, 'ffa', CLASSIC).pending).toEqual([20, 15, 10, 5]);
  });
});
