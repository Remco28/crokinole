// Online play rules that do not depend on the network library, so they can be
// tested on their own. Every message from another device is untrusted input.
import type { Mode } from '../game/rules';

// Codes avoid look-alike characters (0/O, 1/I/L) so they can be read aloud.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const CODE_PATTERN = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);

export function makeTableCode(random: (n: number) => Uint8Array = n => crypto.getRandomValues(new Uint8Array(n))): string {
  // Rejection sampling keeps every character equally likely.
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let code = '';
  while (code.length < CODE_LENGTH) {
    for (const byte of random(CODE_LENGTH)) if (byte < limit && code.length < CODE_LENGTH) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  }
  return code;
}
export const isTableCode = (value: string) => CODE_PATTERN.test(value);
export const formatTableCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
/** The table code in a link's #table=ABCD-EFGH fragment, or null. */
export function tableFromHash(hash: string): string | null {
  const match = /^#?table=([A-Za-z0-9-]+)$/.exec(hash.trim());
  if (!match) return null;
  const code = match[1].replace(/-/g, '').toUpperCase();
  return isTableCode(code) ? code : null;
}
export const tableHash = (code: string) => `#table=${formatTableCode(code)}`;

/**
 * Which device plays each seat (Red, Blue, Yellow, Green), from the devices at
 * the table in order, host first. Two devices share four seats by side in teams
 * (each device is one team) and alternate in free-for-all. Devices beyond the
 * seats needed watch. Returns null when there are too few devices.
 */
export function assignSeats(mode: Mode, members: readonly string[]): string[] | null {
  if (members.length < 2) return null;
  if (mode === 'duel') return [members[0], members[1]];
  if (members.length >= 4) return members.slice(0, 4);
  return [members[0], members[1], members[0], members[1]];
}

/** Lamport stamp: every authoritative change carries one, and the newer wins. */
export interface Stamp { seq: number; from: string }
export const ZERO_STAMP: Stamp = { seq: 0, from: '' };
// Equal counters mean two devices acted at once. Both settle on the same winner.
export const isNewer = (incoming: Stamp, local: Stamp) => incoming.seq > local.seq || (incoming.seq === local.seq && incoming.from > local.from);

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const natural = (v: unknown): v is number => finite(v) && Number.isInteger(v) && v >= 0;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const userId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;

// Far above the strongest flick, but keeps a hostile message from feeding the
// physics nonsense. Positions must be on the shooting line's circle.
export const MAX_LAUNCH_SPEED = 400;
export const MAX_LAUNCH_SPIN = 400;
export interface Launch { seq: number; discId: number; x: number; y: number; vx: number; vy: number; spin: number }
export function readLaunch(v: unknown): Launch | null {
  if (!record(v) || !natural(v.seq) || !natural(v.discId)) return null;
  if (!['x', 'y', 'vx', 'vy', 'spin'].every(k => finite(v[k]))) return null;
  const { x, y, vx, vy, spin } = v as unknown as Launch;
  if (Math.abs(Math.hypot(x, y) - 12) > 0.01) return null;
  if (Math.hypot(vx, vy) > MAX_LAUNCH_SPEED || Math.abs(spin) > MAX_LAUNCH_SPIN) return null;
  return { seq: v.seq as number, discId: v.discId as number, x, y, vx, vy, spin };
}

export interface Placement { discId: number; x: number; y: number }
export function readPlacement(v: unknown): Placement | null {
  if (!record(v) || !natural(v.discId) || !finite(v.x) || !finite(v.y)) return null;
  if (Math.abs(Math.hypot(v.x, v.y) - 12) > 0.01) return null;
  return { discId: v.discId, x: v.x, y: v.y };
}

/**
 * A whole match, sent when a device makes an authoritative change. `match` is
 * the same JSON the game saves locally, so it goes through the same checks.
 * The shot clock travels as milliseconds left, because device clocks disagree;
 * `clock` is the match's shot clock setting in seconds.
 */
export interface Sync { seq: number; seats: string[]; match: string; remaining: number | null; clock: number }
export const MAX_MATCH_LENGTH = 200_000;
export function readSync(v: unknown): Sync | null {
  if (!record(v) || !natural(v.seq) || typeof v.match !== 'string' || v.match.length > MAX_MATCH_LENGTH) return null;
  if (!Array.isArray(v.seats) || (v.seats.length !== 2 && v.seats.length !== 4) || !v.seats.every(userId)) return null;
  if (v.remaining !== null && (!finite(v.remaining) || v.remaining < 0 || v.remaining > 3_600_000)) return null;
  if (![0, 30, 60].includes(v.clock as number)) return null;
  return { seq: v.seq, seats: [...v.seats] as string[], match: v.match, remaining: v.remaining as number | null, clock: v.clock as number };
}

export interface Hello { host: boolean }
export const readHello = (v: unknown): Hello | null => record(v) && typeof v.host === 'boolean' ? { host: v.host } : null;
