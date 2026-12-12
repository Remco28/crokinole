// What the board is worth right now, scored exactly as the round would be if
// it ended now. The match score itself still only changes at round end.
import type { Disc } from '../sim/physics';
import { roundBreakdown, type Mode, type SideBreakdown } from './rules';
import { roundPoints, type MatchFormat } from './format';

export interface LiveRound {
  sides: SideBreakdown[];
  onBoard: number[]; // each side's board total
  pending: number[]; // what each side would add if the round ended now
}

export function liveRound(discs: Disc[], mode: Mode, format: MatchFormat): LiveRound {
  const sides = roundBreakdown(discs, mode), onBoard = sides.map(row => row.total);
  const pending = format.scoring === 'tournament' && mode !== 'ffa'
    ? onBoard.map((total, i) => roundPoints(total, onBoard[1 - i]))
    : sides.map(row => row.awarded);
  return { sides, onBoard, pending };
}
