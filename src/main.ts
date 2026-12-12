import { setupBoardArtwork } from './board-artwork';
import { setupDiscSettings } from './disc-settings';
import { BoardSound } from './audio/sound';
import { appendFlickContactSample, finalizeFlickContact, releaseShot, updateFlickContact, type FlickContact } from './game/flick';
import { startsFlick, turnsToView } from './game/flick-start';
import { liveRound, type LiveRound } from './game/live-score';
import { pointerMoveSamples } from './game/pointer';
import { createScene, SHOT_VIEW, TILT, isSeated, nearestStop, type CameraStop } from './render/scene';
import { makeDisc, moving, step, type Disc, type Shot } from './sim/physics';
import { completeRound, inspectShot, sideOf, type Mode, type RoundResult, type ShotVerdict } from './game/rules';
import { assignDitchSlots, beginReview, reviewDuration, type ShotReview } from './game/review';
import { PLAYER_NAMES as names, PLAYER_COLORS as colors } from './game/players';
import { remainingTime, resumeDeadline } from './game/clock';
import { CLASSIC, TOURNAMENT_ROUNDS, completeTournamentRound, discsPerPlayer, discsPerSide, formatAllowsMode, formatKey, isGameOver, parseFormatKey, readFormat, startingPlayer, type FormatRoundResult, type MatchFormat } from './game/format';
import { FOLLOW, GENTLE, fastestSpeed, pullbackFor, SETTLE_DELAY_MS, movingFocus, parseShotCamera, settleFocus, type ShotCamera } from './render/shot-camera';
import { dropFinished, SMALL_SCREEN_QUERY, anglesFor, angleFromPoint, parseTubePref, pushTubes, readTubeAngles, tubeSpecs, tubesVisible, type TubeAngleStore, type TubePref } from './tubes';
import { isFreshVisit, setupTutorial } from './tutorial';
import { beginLog, createPracticePanel, liveText, recordEvent, recordStep, summarize, type ShotLog } from './practice';
import { MATCH_STORAGE_KEY, readMatch, type Phase, type SavedMatch } from './game/session';
import type { OnlineTable } from './net/online';
import { assignSeats, formatTableCode, isNewer, makeTableCode, tableFromHash, tableHash, ZERO_STAMP, type Launch, type Placement, type Stamp, type Sync } from './net/protocol';
const firstVisit = isFreshVisit(localStorage);
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('board-canvas');
// A long press on the board is a context-menu gesture on desktop and mobile.
// It interrupts flicks and view drags, so keep the board surface menu-free.
canvas.addEventListener('contextmenu', event => event.preventDefault());
const banner = $('turn-banner'), hint = $('hint'), next = $<HTMLButtonElement>('continue');
const settings = $<HTMLDialogElement>('settings');
const pauseDialog = $<HTMLDialogElement>('pause-dialog');
let paused = false, pausedRemaining: number | null = null;
const sound = new BoardSound();
// A portrait phone starts a little further back so the whole rim fits its width.
// Portrait phones start further back so the whole board fits the width.
// The zoom is only remembered once the player pinches or scrolls; until then
// it follows the window, including a turn into portrait.
const defaultZoom = () => window.innerWidth < 600 && window.innerHeight > window.innerWidth ? 1 : 1.2;
let zoomChosen = false;
let volume = 0.65, muted = false, tilt: number = TILT.overview, zoom = defaultZoom(), theme: 'light' | 'dark' = 'light', activeDiscHighlight = true, liveScore = false, invertDrag = false, finalCountdown = true, shotCamera: ShotCamera = 'follow', tubePref: TubePref = 'on';
let tubeStore: TubeAngleStore = {};
const smallScreen = window.matchMedia(SMALL_SCREEN_QUERY);
const clampZoom = (value: number) => Math.max(0.75, Math.min(SHOT_VIEW.maxZoom, value));
// Flicks are measured in board inches, so the same finger or mouse movement
// would shoot harder on a small screen or in a foreshortened view and softer
// when zoomed in. Convert by screen pixels per board inch at the disc instead,
// so every device, view and zoom gives the same power for the same movement.
// Touch screens get a small boost: their CSS pixels are physically smaller, so
// the same finger travel covers fewer of them than a mouse on a monitor.
const REFERENCE_PIXELS_PER_INCH = 30;
const TOUCH_POWER = window.matchMedia('(pointer: coarse)').matches ? 1.15 : 1;
function flickSpeedScale(direction: { x: number; y: number }) {
  return staged ? scene.pixelsPerInch(staged, direction) / REFERENCE_PIXELS_PER_INCH * TOUCH_POWER : 1;
}
const inward = (disc: { x: number; y: number }) => {
  const radius = Math.hypot(disc.x, disc.y) || 1;
  return { x: -disc.x / radius, y: -disc.y / radius };
};
try {
  const prefs = JSON.parse(localStorage.getItem('crokinole-table') || '{}');
  if (typeof prefs.volume === 'number' && Number.isFinite(prefs.volume)) volume = Math.max(0, Math.min(1, prefs.volume));
  if (prefs.zoomChosen === true && typeof prefs.zoom === 'number' && Number.isFinite(prefs.zoom)) { zoom = clampZoom(prefs.zoom); zoomChosen = true; }
  muted = prefs.muted === true;
  if (typeof prefs.activeDiscHighlight === 'boolean') activeDiscHighlight = prefs.activeDiscHighlight;
  if (typeof prefs.liveScore === 'boolean') liveScore = prefs.liveScore;
  if (typeof prefs.tilt === 'number' && Number.isFinite(prefs.tilt)) tilt = Math.max(TILT.min, Math.min(TILT.max, prefs.tilt * Math.PI / 180));
  else if (prefs.view === 'seated') tilt = TILT.table;
  if (typeof prefs.invertDrag === 'boolean') invertDrag = prefs.invertDrag;
  if (typeof prefs.finalCountdown === 'boolean') finalCountdown = prefs.finalCountdown;
  shotCamera = parseShotCamera(prefs.shotCamera); tubePref = parseTubePref(prefs.tubes);
  tubeStore = readTubeAngles(prefs.tubeAngles);
  if (prefs.theme === 'dark') theme = 'dark';
} catch { /* Preferences are optional. */ }
document.body.dataset.theme = theme;
function tablePreferences() {
  sound.setPreferences(volume, muted);
  scene?.setTheme(theme);
  document.body.dataset.theme = theme;
  $('sound-toggle').textContent = muted || volume === 0 ? 'Sound off' : 'Sound on';
  $('sound-toggle').setAttribute('aria-pressed', String(muted));
  $('sound-toggle').setAttribute('aria-label', muted || volume === 0 ? 'Enable sound' : 'Mute sound');
  $<HTMLInputElement>('volume').value = String(Math.round(volume * 100));
  $('volume-value').textContent = `${Math.round(volume * 100)}%`;
  $<HTMLInputElement>('theme-toggle').checked = theme === 'dark';
  $<HTMLInputElement>('active-disc-highlight').checked = activeDiscHighlight;
  scene?.setActiveDiscHighlight(activeDiscHighlight);
  $<HTMLInputElement>('live-score').checked = liveScore;
  scene?.setInvertVerticalDrag(invertDrag);
  $<HTMLInputElement>('invert-drag').checked = invertDrag;
  $<HTMLInputElement>('final-countdown').checked = finalCountdown;
  $<HTMLSelectElement>('shot-camera').value = shotCamera;
  $<HTMLSelectElement>('tubes-setting').value = tubePref;
  if (scene) tilt = scene.getTilt();
  // view is kept for older builds that only know standing and seated.
  const view = tilt >= TILT.table - 0.01 ? 'seated' : 'standing', tiltDegrees = Math.round(tilt * 1800 / Math.PI) / 10;
  try { localStorage.setItem('crokinole-table', JSON.stringify({ volume, muted, view, tilt: tiltDegrees, zoom: zoomChosen ? zoom : undefined, zoomChosen, theme, activeDiscHighlight, liveScore, invertDrag, finalCountdown, shotCamera, tubes: tubePref, tubeAngles: tubeStore })); } catch { /* optional */ }
}
const activeDiscHighlightSetting = document.createElement('label');
activeDiscHighlightSetting.className = 'theme-setting';
activeDiscHighlightSetting.innerHTML = '<input id="active-disc-highlight" type="checkbox" checked><span>Blink active disc<small>Two quick flashes each turn, then a thin outline. Turn off for a natural board.</small></span>';
$('theme-toggle').parentElement!.after(activeDiscHighlightSetting);
// Real crokinole is only counted at the end of a round, so pass-and-play keeps
// that unless asked; online tables always show the running count.
const liveScoreSetting = document.createElement('label');
liveScoreSetting.className = 'theme-setting';
liveScoreSetting.innerHTML = '<input id="live-score" type="checkbox"><span>Live round score<small>Shows what each side has on the board after every shot. Always on at online tables.</small></span>';
activeDiscHighlightSetting.after(liveScoreSetting);
$<HTMLInputElement>('live-score').addEventListener('change', e => {
  liveScore = (e.target as HTMLInputElement).checked; tablePreferences(); hud();
});
async function unlockSound() {
  if (paused) return;
  await sound.unlock();
}
// Gesture listeners also recover audio after returning from a background tab.
document.addEventListener('pointerdown', () => { void unlockSound(); }, { passive: true });
document.addEventListener('keydown', () => { void unlockSound(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) sound.suspend(); });
// Leaving the page with a shot clock running pauses the game, so the clock waits
// (and a closed tab reopens at the Resume dialog instead of a forfeited shot).
document.addEventListener('visibilitychange', () => { if (document.hidden && phase === 'pass' && deadline !== null && !practice && !online()) pauseGame(); });
$('sound-toggle').addEventListener('click', () => {
  if (muted || volume === 0) { muted = false; if (volume === 0) volume = 0.65; } else muted = true;
  tablePreferences();
});
$<HTMLInputElement>('volume').addEventListener('input', e => {
  volume = Number((e.target as HTMLInputElement).value) / 100; muted = false; tablePreferences();
});
$<HTMLInputElement>('theme-toggle').addEventListener('change', e => {
  theme = (e.target as HTMLInputElement).checked ? 'dark' : 'light'; tablePreferences();
});
$<HTMLInputElement>('active-disc-highlight').addEventListener('change', e => {
  activeDiscHighlight = (e.target as HTMLInputElement).checked; tablePreferences();
});
$<HTMLInputElement>('invert-drag').addEventListener('change', e => {
  invertDrag = (e.target as HTMLInputElement).checked; tablePreferences();
});
$<HTMLSelectElement>('tubes-setting').addEventListener('change', e => {
  tubePref = parseTubePref((e.target as HTMLSelectElement).value); tablePreferences();
});
$<HTMLSelectElement>('shot-camera').addEventListener('change', e => {
  shotCamera = parseShotCamera((e.target as HTMLSelectElement).value); if (shotCamera === 'off') scene.setFocus(null); tablePreferences();
});
$<HTMLInputElement>('final-countdown').addEventListener('change', e => {
  finalCountdown = (e.target as HTMLInputElement).checked; tablePreferences();
});
let scene: ReturnType<typeof createScene>;
try { scene = createScene(canvas); } catch {
  banner.textContent = 'This table needs WebGL'; hint.textContent = 'Try a browser with hardware acceleration enabled.'; next.hidden = true;
  throw new Error('WebGL could not initialize');
}
// The tubes' loose discs make their own sounds: a drop clacks, a shove knocks,
// and a rocking disc ticks. These reuse the existing board sounds, played softer.
scene.setTubeListener((event, x, y) => {
  if (event.kind === 'land') sound.play('disc', Math.min(90, event.speed * 0.8), x, y);
  else if (event.kind === 'knock') sound.play('disc', Math.min(40, 6 + event.speed * 8), x, y);
  else sound.play('land', Math.min(35, 4 + event.speed * 10), x, y);
});
scene.setTilt(tilt); scene.setZoom(zoom); tablePreferences();
setupDiscSettings(scene);
let mode: Mode = 'duel', player = 0, round = 1, id = 0;
let format: MatchFormat = CLASSIC, game = 1, gamesWon: number[] = [0, 0];
let discs: Disc[] = [], scores = [0, 0], used = [0, 0], phase: Phase = 'pass';
let live: LiveRound | null = null;
// The last foul's explanation, kept with the match so a reload, a device
// joining online, or a round that ended on the foul still shows it.
let notice = '';
// Phones and tablets tap; a mouse clicks.
const tapWord = matchMedia('(pointer: fine)').matches ? 'Click' : 'Tap';
let restored = false, winnerDismissed = false;
const canInspectBoard = () => phase === 'pass' || phase === 'round' || (phase === 'won' && winnerDismissed);
// expired: the shot clock ran out, so the review shows a forfeit, not a shot.
let review: (ShotReview & { expired?: boolean }) | null = null, roundResult: RoundResult | null = null;
let shotSeconds = 0, deadline: number | null = null;
try {
  const saved = Number(localStorage.getItem('crokinole-clock') ?? 0);
  if ([0, 30, 60].includes(saved)) shotSeconds = saved;
} catch { /* optional */ }
const clockLabel = document.createElement('span');
clockLabel.id = 'shot-clock'; clockLabel.setAttribute('role', 'timer');
$('round-label').after(clockLabel);
const countdownBadge = document.createElement('div');
countdownBadge.id = 'final-countdown-badge'; countdownBadge.hidden = true; countdownBadge.setAttribute('aria-hidden', 'true');
canvas.parentElement!.append(countdownBadge);
const clockSetting = document.createElement('label');
clockSetting.textContent = 'Shot clock (applies next turn)';
const clockSelect = document.createElement('select'); clockSelect.id = 'shot-clock-setting';
clockSelect.innerHTML = '<option value="0">No time limit</option><option value="30">30 seconds</option><option value="60">60 seconds</option>';
clockSelect.value = String(shotSeconds); clockSetting.append(clockSelect);
$('scoring-note').after(clockSetting);
const scoringSelect = $<HTMLSelectElement>('scoring');
const scoringNotes: Record<string, string> = {
  classic: 'House rules: 12 discs each. Each round adds the difference in disc totals. First to 100, and if both sides pass 100 together the higher score wins.',
  race: 'Tournament scoring with no round limit: the higher round total scores 2, a tie scores 1 each, and the first side to reach 9 wins. The round that gets there is finished first.',
  tournament: 'World Crokinole Championship rules. 8 discs each, four rounds a game. The higher round total scores 2, a tie scores 1 each, and a tied game plays another round.',
};
function syncScoringOptions() {
  const ffa = $<HTMLSelectElement>('mode').value === 'ffa';
  for (const option of scoringSelect.options) option.disabled = ffa && option.value !== 'classic';
  if (ffa) scoringSelect.value = 'classic';
  $('scoring-note').textContent = ffa ? 'Free-for-all always uses House rules: everyone adds their own total, first to 100.' : scoringNotes[scoringSelect.value === 'classic' ? 'classic' : scoringSelect.value === 'tournament-race9' ? 'race' : 'tournament'];
}
$('mode').addEventListener('change', syncScoringOptions);
scoringSelect.addEventListener('change', syncScoringOptions);
syncScoringOptions();
clockSelect.addEventListener('change', () => {
  shotSeconds = Number(clockSelect.value);
  try { localStorage.setItem('crokinole-clock', String(shotSeconds)); } catch { /* optional */ }
});
let tutorialRemaining: number | null = null, tutorialOpen = false;
const tutorial = setupTutorial({
  onOpen: () => {
    tutorialOpen = true; cancel(); cancelOrbit(); placementPointer = null; touches.clear(); pinching = false; pinchDistance = 0;
    if (phase === 'pass') { tutorialRemaining = remainingTime(deadline, Date.now()); deadline = null; }
  },
  onClose: () => {
    tutorialOpen = false; last = performance.now(); accumulator = 0;
    if (tutorialRemaining !== null) { deadline = resumeDeadline(tutorialRemaining, Date.now()); tutorialRemaining = null; save(); }
  },
});
// Practice: free shooting that never touches the saved match. The match is
// saved on entry, no save happens while practising, and leaving reloads it.
let practice = false, practiceRemaining: number | null = null, practiceLog: ShotLog | null = null;
const practicePanel = createPracticePanel({ onSwitchSide: () => practiceSwitchSide(), onClear: () => practiceClear(), onExit: () => exitPractice() });
let shot: Shot | null = null, hadOpponent = false, staged: Disc | null = null, readyAt = 0;
const count = () => mode === 'duel' ? 2 : 4;
const allowance = () => discsPerPlayer(mode, format);
const yaw = () => player * Math.PI * 2 / count();
// Online play: each device shoots only for its own seats. The shooter's device
// decides every shot (browsers may round the physics differently), sends the
// launch so others watch it slide, then sends the settled board, which they
// adopt. `seats[p]` is the device playing player p; null until the host starts
// a game. Online matches save under their own key, so the local match is kept
// and comes back when the table is left.
const ONLINE_STORAGE_KEY = 'crokinole-online-match', ONLINE_HOST_KEY = 'crokinole-online-host';
let tableCode: string | null = null, tableHost = false, table: OnlineTable | null = null, leavingTable = false;
let seats: string[] | null = null, stamp: Stamp = ZERO_STAMP, tableMembers: string[] = [], tableProblem = '';
// A remote shot slides here too; its result arrives from the shooter's device.
let remoteShot = false, awaitingResult = false, pendingResult: { sync: Sync; from: string; at: number } | null = null;
// A launch can arrive while this device still shows the previous result (its
// tubes may animate a 20 the shooter's device skipped); it plays at the turn.
let pendingLaunch: { launch: Launch; from: string } | null = null;
const RESULT_WAIT_MS = 5000;
const online = () => tableCode !== null;
const isMine = (p: number) => !!table && seats?.[p] === table.self;
const myTurn = () => !online() || isMine(player);
// Watching someone else shoot, the view stays at this device's next seat.
function viewYaw() {
  if (myTurn() || !seats) return yaw();
  for (let k = 1; k <= count(); k++) { const p = (player + k) % count(); if (isMine(p)) return p * Math.PI * 2 / count(); }
  return yaw();
}
const side = (owner: number) => sideOf(mode, owner);
const label = (i: number) => mode === 'teams' ? [`${names[0]} + ${names[2]}`, `${names[1]} + ${names[3]}`][i] : names[i];
// notice: the last foul's explanation. readMatch keeps extra fields as they
// are, so it is checked to be text where it is read back (loadMatch).
type MatchSnapshot = SavedMatch & { scoring: string; game: number; gamesWon: number[]; notice?: string };
function snapshot(): MatchSnapshot {
  return { scoring: formatKey(format), game, gamesWon, version: 2, mode, player, round, id, discs, scores, used, phase, review, roundResult, winnerDismissed, deadline, paused, remaining: pausedRemaining, stagedId: staged?.id ?? null, hadOpponent, shot: shot ? { touched: [...shot.touched], opponentContact: shot.opponentContact, side: shot.side } : null, notice: notice || undefined };
}
function save() {
  // Nothing to keep before an online game starts, or once the table is left.
  if (practice || leavingTable || (online() && !seats)) return;
  try {
    if (online()) localStorage.setItem(ONLINE_STORAGE_KEY, JSON.stringify({ code: tableCode, seats, stamp, clock: shotSeconds, match: snapshot() }));
    else localStorage.setItem(MATCH_STORAGE_KEY, JSON.stringify(snapshot()));
  } catch { /* Storage is optional. */ }
}
function pauseGame() {
  // Other players' devices keep going, so an online game cannot pause.
  if (paused || phase === 'won' || online()) return;
  pausedRemaining = remainingTime(deadline, Date.now()); paused = true;
  cancel(); cancelOrbit(); placementPointer = null; touches.clear(); pinching = false; pinchDistance = 0;
  scene.setPaused(true); sound.suspend(); save(); pauseDialog.showModal();
}
function resumeGame() {
  deadline = resumeDeadline(pausedRemaining, Date.now()); paused = false;
  last = performance.now(); accumulator = 0;
  scene.setPaused(false); pauseDialog.close(); save();
  void unlockSound();
}
$('pause-button').addEventListener('click', pauseGame);
$('resume-game').addEventListener('click', resumeGame);
pauseDialog.addEventListener('cancel', event => { event.preventDefault(); resumeGame(); });
window.addEventListener('pagehide', save);
// Desktop has room for the score details, so they start open there; phones start collapsed.
let scoreboardExpanded = window.matchMedia('(min-width:900px)').matches, roundBoardFocus = false;
const eyeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.2 12s3.6-6 9.8-6 9.8 6 9.8 6-3.6 6-9.8 6-9.8-6-9.8-6Z"></path><circle cx="12" cy="12" r="2.6"></circle></svg>';
function roundLabel() {
  if (practice) return 'PRACTICE';
  if (format.scoring === 'classic') return `ROUND ${round} · HOUSE RULES · FIRST TO 100`;
  if (format.raceTo) return `ROUND ${round} · RACE TO ${format.raceTo}`;
  const prefix = format.games === 3 ? `GAME ${game} OF 3 · ` : '';
  return round > TOURNAMENT_ROUNDS ? `${prefix}EXTRA ROUND ${round - TOURNAMENT_ROUNDS}` : `${prefix}ROUND ${round} OF ${TOURNAMENT_ROUNDS}`;
}
function roundNote() {
  const result = roundResult as FormatRoundResult | null;
  if (format.scoring === 'classic') return `Disc counts × ring value = total. ${mode === 'ffa' ? 'Each player adds their own total.' : 'Only the difference is added to the winning side.'}`;
  const reached = format.raceTo ? Math.max(...scores) >= format.raceTo : round >= TOURNAMENT_ROUNDS;
  const outcome = result && result.gameOver && result.gameWinner !== null ? (format.raceTo ? '' : ` ${label(result.gameWinner)} ${mode === 'teams' ? 'win' : 'wins'} game ${game}.`) : result && reached ? ' The top scores are tied, so one more round is played.' : '';
  return `Disc counts × ring value = total. The higher total scores 2 points and a tie scores 1 each.${outcome}`;
}
function hud() {
  const scoreboard = $('scoreboard');
  scoreboard.dataset.expanded = String(scoreboardExpanded);
  scoreboard.style.setProperty('--sides', String(scores.length));
  $('score-details').setAttribute('aria-expanded', String(scoreboardExpanded));
  // Counted between shots only: while discs move or a shot is reviewed, the
  // last settled count stays up.
  const showLive = !roundResult && (online() || liveScore);
  if (!showLive) live = null;
  else if (phase === 'pass' || !live) live = liveRound(discs, mode, format);
  const anyPlayed = used.some(n => n > 0);
  scoreboard.innerHTML = scores.map((score, i) => {
    const onBoard = showLive && live ? live.onBoard[i] ?? 0 : null;
    const pending = showLive && live && mode !== 'ffa' && anyPlayed ? live.pending[i] ?? 0 : 0;
    const yours = online() && Array.from({ length: count() }, (_, p) => p).some(p => side(p) === i && isMine(p));
    const twenties = discs.filter(d => side(d.owner) === i && d.state === 'sunk').length;
    const played = mode === 'teams' ? used.filter((_, p) => side(p) === i).reduce((a, b) => a + b, 0) : used[i];
    // Between rounds nobody is shooting, so no card is marked as the current turn.
    const current = side(player) === i && !roundResult;
    return `<button type="button" class="score ${current ? 'active' : ''}" data-score-card="${i}" aria-expanded="${scoreboardExpanded}" aria-label="${label(i)}${yours ? ' (you)' : ''}, ${score} match points${current ? ', current turn' : ''}${onBoard !== null ? `, ${onBoard} this round${pending ? `, would add ${pending}` : ''}` : ''}. ${scoreboardExpanded ? 'Hide' : 'Show'} details" style="--player:${colors[i]}"><span class="score-identity"><span class="dot"></span><span class="name">${label(i)}${yours ? ' · you' : ''}</span></span><span class="match-total"><strong>${score}</strong><small>pts</small>${pending ? `<span class="pending" title="What ${label(i)} would add if the round ended now">+${pending}</span>` : ''}</span>${onBoard !== null ? `<span class="score-live"><span>This round</span><b>${onBoard}</b></span>` : ''}<span class="score-stats"><small><span>Twenties</span><b>${twenties}</b></small><small><span>Played</span><b>${played} / ${discsPerSide(mode, format)}</b></small>${format.games === 3 ? `<small><span>Games won</span><b>${gamesWon[i]}</b></small>` : ''}</span></button>`;
  }).join('');
  const liveTable = $('live-round');
  liveTable.hidden = !showLive || !live;
  if (showLive && live) {
    const leader = live.pending.findIndex(n => n > 0);
    const note = mode === 'ffa' ? 'Each player would add their own total.'
      : !anyPlayed ? 'Nothing on the board yet.'
      : format.scoring === 'tournament' ? (live.pending[0] === live.pending[1] ? 'Level: each side would take 1 round point.' : `${label(leader)} would take 2 round points.`)
      : leader < 0 ? 'Level: nobody would add points.' : `If the round ended now, ${label(leader)} would add ${live.pending[leader]}.`;
    liveTable.innerHTML = `<h2>This round, live <small>after each shot</small></h2><table><thead><tr><th scope="col">Side</th><th scope="col">20s</th><th scope="col">15s</th><th scope="col">10s</th><th scope="col">5s</th><th scope="col">Total</th></tr></thead><tbody>${live.sides.map((row, i) => `<tr><th scope="row">${label(i)}</th><td>${row.twenties}</td><td>${row.fifteens}</td><td>${row.tens}</td><td>${row.fives}</td><td>${row.total}</td></tr>`).join('')}</tbody></table><p>${note}</p>`;
  }
  $('round-label').textContent = roundLabel();
  assignDitchSlots(discs);
  scene.syncDiscs(discs, review);
  const summary = $('round-summary');
  summary.hidden = !roundResult;
  if (roundResult) {
    summary.dataset.boardFocus = String(roundBoardFocus);
    summary.innerHTML = `<div class="summary-heading"><h2>Round ${round} · score breakdown</h2><button class="round-board-toggle" type="button" aria-expanded="${!roundBoardFocus}" aria-label="${roundBoardFocus ? 'Show round scores' : 'Show game board'}">${eyeIcon}</button></div><table><thead><tr><th scope="col">Side</th><th scope="col">20s</th><th scope="col">15s</th><th scope="col">10s</th><th scope="col">5s</th><th scope="col">Total</th><th scope="col">Added</th></tr></thead><tbody>${roundResult.sides.map((row, i) => `<tr><th scope="row">${label(i)}</th><td>${row.twenties}</td><td>${row.fifteens}</td><td>${row.tens}</td><td>${row.fives}</td><td>${row.total}</td><td><strong>+${row.awarded}</strong></td></tr>`).join('')}</tbody></table>${notice ? `<p>Last shot: ${notice.replace(/[&<>]/g, c => `&#${c.charCodeAt(0)};`)}</p>` : ''}<p>${roundNote()}</p>`;
  } else summary.dataset.boardFocus = 'false';
  winnerPresentation();
}
$('scoreboard').addEventListener('click', event => {
  const card = (event.target as HTMLElement).closest<HTMLElement>('[data-score-card]');
  if (!card) return;
  scoreboardExpanded = !scoreboardExpanded; hud();
  document.querySelector<HTMLElement>(`[data-score-card="${card.dataset.scoreCard}"]`)?.focus({ preventScroll: true });
});
$('score-details').addEventListener('click', () => {
  scoreboardExpanded = !scoreboardExpanded; hud();
});
$('round-summary').addEventListener('click', event => {
  if (!(event.target as HTMLElement).closest('.round-board-toggle')) return;
  roundBoardFocus = !roundBoardFocus; hud();
});
function pass(message = '', restoreClock = false, note = '') {
  notice = note;
  // Practice has no review pause, so its glide ends when the next flick starts.
  if (!practice) scene.setFocus(null);
  scene.highlightDisc(null);
  for (const d of discs) if (d.state === 'sunk') d.holeCleared = true;
  phase = 'pass';
  if (!restoreClock || !staged) {
    const offsets = [0, ...Array.from({ length: 12 }, (_, i) => (i + 1) * Math.PI / 48).flatMap(a => [a, -a])];
    const angle = yaw() + (offsets.find(offset => {
      const x = Math.sin(yaw() + offset) * 12, y = Math.cos(yaw() + offset) * 12;
      return !discs.some(d => d.state === 'board' && Math.hypot(d.x - x, d.y - y) < 1.3);
    }) ?? 0);
    staged = makeDisc(++id, player, Math.sin(angle) * 12, Math.cos(angle) * 12);
    discs.push(staged);
  }
  if (!restoreClock) deadline = shotSeconds && !practice ? Date.now() + 850 + shotSeconds * 1000 : null;
  if (myTurn()) sitDown();
  scene.setYawTarget(viewYaw()); readyAt = performance.now() + 850;
  const turn = !online() ? `It's ${names[player]}'s turn` : myTurn() ? `Your turn · ${names[player]}` : `${names[player]}'s turn`;
  banner.textContent = practice ? `Practice · ${names[player]}` : `${message ? message + ' · ' : ''}${turn}`;
  hint.textContent = practice ? 'Shoot freely; nothing is scored. Switch side to place a target in the other color.'
    : note ? note
    : myTurn() ? `${tapWord} the shooting line to move your disc. Drag elsewhere to look around; flick through your disc to shoot.`
    : `Waiting for ${names[player]} to shoot. Drag to look around.`;
  next.hidden = true; scene.highlightDisc(staged.id); hud(); save();
  if (pendingLaunch) { const held = pendingLaunch; pendingLaunch = null; receiveLaunch(held.launch, held.from); }
}
function start() {
  if (online()) { startOnline(); return; }
  // A new game asked for from practice replaces the saved match and ends practice.
  if (practice) { practice = false; delete document.body.dataset.practice; practicePanel.show(false); practiceLog = null; practiceRemaining = null; }
  dropStarted = null;
  mode = $<HTMLSelectElement>('mode').value as Mode;
  format = parseFormatKey(scoringSelect.value) ?? CLASSIC;
  if (!formatAllowsMode(format, mode)) format = CLASSIC;
  game = 1; gamesWon = Array(mode === 'ffa' ? 4 : 2).fill(0);
  player = 0; round = 1; id = 0; discs = []; scores = Array(mode === 'ffa' ? 4 : 2).fill(0); used = Array(count()).fill(0);
  review = null; roundResult = null; shot = null; roundBoardFocus = false; winnerDismissed = false;
  settings.close(); pass();
}
// Only the host starts online games; seats go to the devices at the table then.
function startOnline() {
  if (!table || !tableHost) return;
  const assigned = assignSeats($<HTMLSelectElement>('mode').value as Mode, [table.self, ...tableMembers]);
  if (!assigned) { tableProblem = 'Waiting for another player to join this table.'; onlineUi(); return; }
  tableProblem = ''; seats = assigned;
  dropStarted = null; remoteShot = false; awaitingResult = false; pendingResult = null;
  mode = $<HTMLSelectElement>('mode').value as Mode;
  format = parseFormatKey(scoringSelect.value) ?? CLASSIC;
  if (!formatAllowsMode(format, mode)) format = CLASSIC;
  game = 1; gamesWon = Array(mode === 'ffa' ? 4 : 2).fill(0);
  player = 0; round = 1; id = 0; discs = []; staged = null; scores = Array(mode === 'ffa' ? 4 : 2).fill(0); used = Array(count()).fill(0);
  review = null; roundResult = null; shot = null; roundBoardFocus = false; winnerDismissed = false;
  settings.close(); pass(); shareMatch(); onlineUi();
}
function nextRound() {
  // After a finished game of a longer match, the next game starts from zero.
  if (isGameOver(roundResult)) { game++; round = 1; scores = scores.map(() => 0); } else round++;
  discs = []; used.fill(0); player = startingPlayer(round, game, count());
  roundResult = null; roundBoardFocus = false; pass();
  // Every device can move the table on; the others follow.
  if (online()) shareMatch();
}
function practiceReset() {
  cancel(); cancelOrbit(); placementPointer = null; touches.clear(); pinching = false; pinchDistance = 0;
  mode = 'duel'; format = CLASSIC; player = 0; game = 1; gamesWon = [0, 0]; round = 1; id = 0; discs = []; scores = [0, 0]; used = [0, 0];
  review = null; roundResult = null; shot = null; practiceLog = null; staged = null; roundBoardFocus = false; winnerDismissed = false; deadline = null;
  practicePanel.reset(); pass();
}
function enterPractice() {
  if (practice || paused || online()) return;
  save();
  practiceRemaining = remainingTime(deadline, Date.now());
  // Leave the saved match paused, so closing the tab mid-practice reopens it at
  // the Resume dialog instead of with a shot clock that kept running.
  try {
    const raw = localStorage.getItem(MATCH_STORAGE_KEY), saved = raw ? JSON.parse(raw) : null;
    if (saved && saved.phase === 'pass' && practiceRemaining !== null) {
      saved.paused = true; saved.remaining = practiceRemaining; localStorage.setItem(MATCH_STORAGE_KEY, JSON.stringify(saved));
    }
  } catch { /* Practice still works; the match just is not marked paused. */ }
  practice = true; document.body.dataset.practice = 'on';
  settings.close(); practicePanel.show(true); practiceReset();
  scene.snapView();
}
function practiceSwitchSide() {
  if (!practice || phase !== 'pass') return;
  cancel(); discs = discs.filter(d => d !== staged); staged = null;
  player = 1 - player; pass();
}
function practiceClear() {
  if (!practice || phase !== 'pass') return;
  practiceReset();
}
function finishPracticeShot() {
  if (practiceLog) practicePanel.summary(summarize(practiceLog, discs, shot));
  practiceLog = null; shot = null;
  // Keep what is still on the board; ditched and sunk discs leave.
  discs = discs.filter(d => d.state === 'board');
  pass();
}
function exitPractice() {
  if (!practice) return;
  try {
    const raw = localStorage.getItem(MATCH_STORAGE_KEY);
    if (raw) {
      const saved = JSON.parse(raw);
      // The shot clock paused for the whole practice session.
      if (saved.phase === 'pass' && practiceRemaining !== null) { saved.deadline = resumeDeadline(practiceRemaining, Date.now()); saved.paused = false; saved.remaining = null; }
      localStorage.setItem(MATCH_STORAGE_KEY, JSON.stringify(saved));
    }
  } catch { /* The saved match loads as it was when practice began. */ }
  // Stay in practice (saves stay off) until the page is gone: pagehide saves
  // the current state, which must not overwrite the restored match.
  location.reload();
}
// Back to the view each turn starts with: seated at Table, default zoom,
// centered on the player's quadrant.
function resetView() {
  if (!canInspectBoard() || pointer !== null || orbitPointer !== null || placementPointer !== null || pinching || settings.open) return;
  zoomChosen = false; zoom = defaultZoom(); scene.setZoom(zoom); scene.setTilt(TILT.table); scene.centerView();
  tablePreferences();
}
function sitDown() {
  if (isSeated(scene.getTargetLevel(), scene.getSeatView().polar, scene.getSeatView().distance)) return;
  scene.setTilt(TILT.table); tablePreferences();
}
next.addEventListener('click', () => {
  if (paused) return;
  if (phase === 'round') nextRound();
  else if (phase === 'won') start();
});

function winnerPresentation() {
  const won = phase === 'won' && roundResult?.winner != null;
  $('winner-overlay').hidden = !won || winnerDismissed;
  $('show-winner').hidden = !won || !winnerDismissed;
  if (!won) return;
  $('winner-new-game').hidden = !canContinue();
  const winner = roundResult!.winner!;
  const title = `${label(winner)} ${mode === 'teams' ? 'Win' : 'Wins'}!`;
  $('winner-title').textContent = title;
  $('winner-overlay').style.setProperty('--winner-color', colors[winner]);
  $('winner-result').textContent = format.games === 3 ? `${gamesWon.join('–')} in games · ${scores.join('–')} last game` : `${scores.join('–')} · ${round} round${round === 1 ? '' : 's'}`;
}
$('inspect-board').addEventListener('click', () => {
  winnerDismissed = true; roundBoardFocus = true; hud(); save();
  requestAnimationFrame(() => $('camera-toggle').focus({ preventScroll: true }));
});
$('show-winner').addEventListener('click', () => {
  winnerDismissed = false; hud(); save(); $('inspect-board').focus({ preventScroll: true });
});
$('winner-new-game').addEventListener('click', start);
$('settings-button').addEventListener('click', () => settings.showModal());
// Mode and scoring only apply through Start a new game; closing Settings
// otherwise puts them back to the current match.
settings.addEventListener('close', () => {
  if (practice) return;
  $<HTMLSelectElement>('mode').value = mode; scoringSelect.value = formatKey(format); syncScoringOptions();
});
$('enter-practice').addEventListener('click', enterPractice);
$('new-game').addEventListener('click', start);
const skin = $<HTMLSelectElement>('skin');
let pointer: number | null = null;
let orbitPointer: number | null = null;
let orbitLast = { x: 0, y: 0 };
let placementPointer: number | null = null;
let placementPress = { x: 0, y: 0 };
function cancelOrbit() { orbitPointer = null; }
let trail: { x: number; y: number; t: number }[] = [];
let contactTrail: typeof trail = [];
let press = { x: 0, y: 0 };
let flickStart = { x: 0, y: 0 };
let discCrossed = false, flickContact: FlickContact | null = null;
function linePosition(clientX: number, clientY: number) {
  // Placement targets the painted surface, not the elevated flick plane.
  const p = scene.boardPoint(clientX, clientY, 0); if (!p) return null;
  const a = Math.atan2(p.x, p.y), delta = Math.atan2(Math.sin(a - yaw()), Math.cos(a - yaw()));
  // The quadrant borders are legal shooting positions. Accept a small touch
  // tolerance beyond the painted edge, then clamp onto the exact boundary.
  if (Math.abs(Math.hypot(p.x, p.y) - 12) > 1.25 || Math.abs(delta) > Math.PI / 4 + 0.08) return null;
  const legalDelta = Math.max(-Math.PI / 4, Math.min(Math.PI / 4, delta));
  const legalAngle = yaw() + legalDelta;
  return { x: Math.sin(legalAngle) * 12, y: Math.cos(legalAngle) * 12 };
}
function placeAt(clientX: number, clientY: number) {
  if (!staged || !myTurn()) return;
  const position = linePosition(clientX, clientY); if (!position) return;
  const { x, y } = position;
  if (!discs.some(d => d !== staged && d.state === 'board' && Math.hypot(d.x - x, d.y - y) < 1.3)) {
    staged.x = x; staged.y = y; hud(); save();
    table?.sendPlace({ discId: staged.id, x, y });
  } else hint.textContent = `That spot is occupied. ${tapWord} a clear spot on your shooting line.`;
}
const touches = new Map<number, { x: number; y: number }>();
let pinching = false, pinchDistance = 0;
function touchDistance() {
  const [a, b] = [...touches.values()];
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
}
function setZoom(value: number) {
  if (paused || !canInspectBoard() || pointer !== null || orbitPointer !== null || settings.open) return false;
  const next = clampZoom(value);
  if (Math.abs(next - zoom) < 1e-6) return false;
  zoom = next; zoomChosen = true; scene.setZoom(zoom); tablePreferences();
  return true;
}
window.addEventListener('resize', () => {
  if (zoomChosen || zoom === defaultZoom()) return;
  zoom = defaultZoom(); scene.setZoom(zoom);
});
// A mouse wheel (or a trackpad pinch, which arrives as a wheel with Ctrl)
// zooms like a two-finger pinch.
// Only a wheel that changes the zoom is kept from the page, so a short window
// still scrolls.
canvas.addEventListener('wheel', e => {
  const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  if (setZoom(zoom * Math.exp(-Math.max(-200, Math.min(200, step)) * (e.ctrlKey ? 0.01 : 0.0015)))) e.preventDefault();
}, { passive: false });
// Tubes slide around the rim by dragging them. A drag that starts on a tube
// moves only the tube, never the camera or a flick.
let tubePointer: number | null = null, tubeSide = 0;
const currentTubeAngles = () => tubeSpecs(discs, mode, side, anglesFor(tubeStore, mode)).map(s => s.angle);
function tubeGrab(e: PointerEvent): boolean {
  if (paused || settings.open || tutorialOpen || tubePointer !== null || pointer !== null || orbitPointer !== null || placementPointer !== null || pinching) return false;
  if (e.pointerType !== 'touch' && e.button !== 0) return false;
  if (!tubesVisible(tubePref, smallScreen.matches)) return false;
  const hit = scene.tubeHit(e.clientX, e.clientY); if (hit === null) return false;
  tubePointer = e.pointerId; tubeSide = hit; canvas.setPointerCapture(e.pointerId); canvas.classList.add('is-moving-tube');
  return true;
}
function tubeMove(e: PointerEvent): boolean {
  if (e.pointerId !== tubePointer) return false;
  const p = scene.boardPoint(e.clientX, e.clientY, scene.tubeRimHeight);
  if (p) {
    // Tubes pushed along by this one move too, so every angle is saved.
    tubeStore = { ...tubeStore, [mode]: pushTubes(currentTubeAngles(), tubeSide, angleFromPoint(p)) };
  }
  return true;
}
function tubeRelease(e: PointerEvent): boolean {
  if (e.pointerId !== tubePointer) return false;
  tubePointer = null; canvas.classList.remove('is-moving-tube'); tablePreferences();
  return true;
}
canvas.addEventListener('pointerdown', e => {
  if (paused) return;
  if (tubeGrab(e)) return;
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);
    if (touches.size >= 2) {
      cancel(); cancelOrbit(); placementPointer = null; pinching = true; pinchDistance = touchDistance();
      return;
    }
    if (pinching) return;
  }
  if (canInspectBoard() && !settings.open && (phase !== 'pass' || performance.now() >= readyAt) && orbitPointer === null && pointer === null && (e.pointerType === 'touch' || e.button === 0)) {
    const p = scene.boardPoint(e.clientX, e.clientY);
    if (phase === 'pass' && staged && p && myTurn() && !scene.isViewMoving() && startsFlick(p, staged, yaw())) {
      // A standing player reaching for the disc sits down; the next touch shoots.
      if (!isSeated(scene.getTargetLevel(), scene.getSeatView().polar, scene.getSeatView().distance)) { sitDown(); return; }
      pointer = e.pointerId; press = { x: e.clientX, y: e.clientY }; flickStart = p;
      discCrossed = false; flickContact = null;
      trail = [{ ...p, t: e.timeStamp }];
      contactTrail = [...trail];
    } else if (phase === 'pass' && myTurn() && linePosition(e.clientX, e.clientY)) {
      placementPointer = e.pointerId; placementPress = { x: e.clientX, y: e.clientY };
    } else {
      orbitPointer = e.pointerId; orbitLast = { x: e.clientX, y: e.clientY };
    }
    canvas.setPointerCapture(e.pointerId);
    return;
  }
});
canvas.addEventListener('pointermove', e => {
  if (paused) return;
  if (tubeMove(e)) return;
  if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinching) {
    const distance = touchDistance();
    if (pinchDistance > 10 && distance > 10) setZoom(zoom * distance / pinchDistance);
    pinchDistance = distance;
    return;
  }
  if (e.pointerId === placementPointer) {
    if (Math.hypot(e.clientX - placementPress.x, e.clientY - placementPress.y) > 5) {
      placementPointer = null; orbitPointer = e.pointerId;
      scene.dragView((e.clientX - placementPress.x) / canvas.clientWidth * Math.PI,
        (e.clientY - placementPress.y) / canvas.clientHeight);
      orbitLast = { x: e.clientX, y: e.clientY };
    }
    return;
  }
  if (e.pointerId === orbitPointer) {
    if (canInspectBoard() && !settings.open) scene.dragView(
      (e.clientX - orbitLast.x) / canvas.clientWidth * Math.PI,
      (e.clientY - orbitLast.y) / canvas.clientHeight,
    );
    orbitLast = { x: e.clientX, y: e.clientY };
    return;
  }
  if (e.pointerId !== pointer) return;
  // Preserve the real near-impact path and event times when browsers batch moves.
  for (const sample of pointerMoveSamples(e)) {
    const p = scene.boardPoint(sample.clientX, sample.clientY);
    if (p) sampleFlick(p, sample.timeStamp);
  }
  const p = scene.boardPoint(e.clientX, e.clientY); if (!p) return;
  if (!discCrossed && staged && turnsToView(flickStart, p, staged)) {
    cancel(); orbitPointer = e.pointerId;
    scene.dragView((e.clientX - press.x) / canvas.clientWidth * Math.PI,
      (e.clientY - press.y) / canvas.clientHeight);
    orbitLast = { x: e.clientX, y: e.clientY };
  }
});
function sampleFlick(p: { x: number; y: number }, t: number) {
  if (phase !== 'pass' || !staged || settings.open || scene.isViewMoving()) return;
  if (deadline !== null && Date.now() >= deadline) { expireShot(); return; }
  trail.push({ ...p, t });
  contactTrail = appendFlickContactSample(contactTrail, { ...p, t });
  flickContact = updateFlickContact(flickContact, contactTrail, staged, flickSpeedScale(inward(staged)));
  discCrossed = flickContact !== null;
  trail = trail.filter(sample => t - sample.t <= 120);
}
function releaseFlick() {
  if (phase !== 'pass' || !staged || !flickContact?.powered || !myTurn()) return;
  const velocity = releaseShot(trail, staged, flickContact, flickSpeedScale(flickContact.finishDirection ?? flickContact.direction));
  if (!velocity) return;
  if (table) {
    stamp = { seq: stamp.seq + 1, from: table.self };
    table.sendLaunch({ seq: stamp.seq, discId: staged.id, x: staged.x, y: staged.y, vx: velocity.x, vy: velocity.y, spin: velocity.spin });
  }
  remoteShot = false;
  launch(velocity);
}
// Another device's shot: slide it here as it was launched there.
function receiveLaunch(message: Launch, from: string) {
  if (phase === 'review' && isNewer({ seq: message.seq, from }, stamp)) { pendingLaunch = { launch: message, from }; return; }
  if (phase !== 'pass' || !staged || staged.id !== message.discId || seats?.[player] !== from) return;
  const incoming = { seq: message.seq, from };
  if (!isNewer(incoming, stamp)) return;
  stamp = incoming; staged.x = message.x; staged.y = message.y;
  remoteShot = true; awaitingResult = false;
  launch({ x: message.vx, y: message.vy, spin: message.spin });
}
function receivePlacement(message: Placement, from: string) {
  if (phase !== 'pass' || !staged || staged.id !== message.discId || seats?.[player] !== from) return;
  staged.x = message.x; staged.y = message.y; hud(); save();
}
function launch(velocity: { x: number; y: number; spin: number }) {
  if (!staged) return;
  cancel();
  hadOpponent = discs.some(d => d.state === 'board' && side(d.owner) !== side(player));
  shot = { touched: new Set([staged.id]), opponentContact: false, side: side(player), sideOf: side };
  sound.play('flick', Math.hypot(velocity.x, velocity.y), staged.x, staged.y);
  staged.vx = velocity.x; staged.vy = velocity.y; staged.spin = velocity.spin; used[player]++; phase = 'moving';
  if (practice) { practiceLog = beginLog(staged); scene.setFocus(null); }
  next.hidden = true;
  scene.highlightDisc(null);
  banner.textContent = 'Let it slide'; hint.textContent = 'Waiting for the board to settle…'; hud(); save();
}
function cancel() { pointer = null; trail = []; contactTrail = []; discCrossed = false; flickContact = null; }
function endPointer(e: PointerEvent) {
  tubeRelease(e);
  touches.delete(e.pointerId);
  if (touches.size === 0) { pinching = false; pinchDistance = 0; }
  if (pointer === e.pointerId) cancel();
  if (orbitPointer === e.pointerId) { cancelOrbit(); tablePreferences(); }
  if (placementPointer === e.pointerId) placementPointer = null;
}
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('lostpointercapture', endPointer);
window.addEventListener('blur', () => { cancel(); cancelOrbit(); placementPointer = null; touches.clear(); pinching = false; pinchDistance = 0; });
canvas.addEventListener('pointerup', e => {
  if (paused) return;
  if (tubeRelease(e)) return;
  if (e.pointerId === placementPointer) {
    placementPointer = null; touches.delete(e.pointerId);
    if (phase === 'pass' && !pinching && !scene.isViewMoving()) placeAt(e.clientX, e.clientY);
    return;
  }
  if (e.pointerId === orbitPointer) { endPointer(e); return; }
  const wasPinching = pinching;
  touches.delete(e.pointerId);
  if (wasPinching) {
    endPointer(e); cancel();
    return;
  }
  if (scene.isViewMoving() || e.pointerId !== pointer || !staged || phase !== 'pass') return;
  if (deadline !== null && Date.now() >= deadline) { expireShot(); return; }
  const p = scene.boardPoint(e.clientX, e.clientY);
  if (p) {
    sampleFlick(p, e.timeStamp);
    flickContact = finalizeFlickContact(flickContact, contactTrail, staged, flickSpeedScale(inward(staged)));
  }
  // A board-space powered strike takes precedence over a screen-space tap.
  // A hold can still cancel release power; it must not relocate the struck disc.
  if (!flickContact?.powered && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) {
    cancel(); placeAt(e.clientX, e.clientY); return;
  }
  if (p) releaseFlick();
  cancel();
});
function finishShot() {
  if (remoteShot) {
    // The shooter's device judges the shot; adopt its board once it arrives.
    if (!awaitingResult) {
      awaitingResult = true;
      if (shotCamera !== 'off' && staged) scene.setFocus(settleFocus(discs, staged.id), SETTLE_DELAY_MS / 1000, GENTLE);
      hint.textContent = `Waiting for ${names[player]}'s device to confirm the shot…`;
    }
    if (pendingResult) { const result = pendingResult; pendingResult = null; applySync(result.sync, result.from); }
    return;
  }
  // Optionally glide, slowly, to where the shot ended once everything has rested.
  if (shotCamera !== 'off' && staged) scene.setFocus(settleFocus(discs, staged.id), SETTLE_DELAY_MS / 1000, GENTLE);
  if (practice) { finishPracticeShot(); return; }
  review = beginReview(discs, inspectShot(discs, shot!, hadOpponent)); shot = null;
  phase = 'review'; next.hidden = true;
  reviewMessage(); hud(); save();
  if (online()) shareMatch();
}
function expireShot() {
  scene.highlightDisc(null);
  cancel(); cancelOrbit(); placementPointer = null; touches.clear(); pinching = false;
  if (!staged) {
    staged = makeDisc(++id, player, Math.sin(yaw()) * 12, Math.cos(yaw()) * 12);
    discs.push(staged);
  }
  used[player]++;
  review = { ...beginReview(discs, { valid: true, reason: null, foulIds: [], removalIds: [staged.id], revokedTwenties: 0 }), expired: true };
  deadline = null; phase = 'review'; next.hidden = true;
  reviewMessage();
  hud(); save();
  if (online()) shareMatch();
}
function reviewMessage() {
  if (!review) return;
  if (review.expired) {
    banner.textContent = 'Time expired';
    hint.textContent = `${names[player]} ran out of time. The unplayed disc moves to the ditch.`;
    return;
  }
  const { verdict, removed } = review;
  // Discs that dropped into the hole on this shot (earlier 20s are already cleared).
  const twenties = verdict.valid ? discs.filter(d => d.state === 'sunk' && !d.holeCleared) : [];
  banner.textContent = !verdict.valid ? 'Foul' : twenties.length ? `Twenty! · ${twenties.map(d => names[d.owner]).join(' and ')} scores 20` : 'Shot complete';
  const twenty = !twenties.length ? '' : tubesVisible(tubePref, smallScreen.matches)
    ? `The 20 goes to the tube on the rim and counts at the end of the round.`
    : `The 20 is set aside and counts at the end of the round.`;
  const parts = [foulReason(verdict.reason), removalText(verdict, removed, false), twenty].filter(Boolean);
  hint.textContent = parts.length ? parts.join(' ') : 'Take a moment to see where everything landed.';
}
// What left the board on this shot, and why. `past` words it for the note
// shown once the turn has moved on.
function removalText(verdict: ShotVerdict, removed: { id: number; owner: number }[], past: boolean) {
  const fouled = removed.filter(d => verdict.foulIds.includes(d.id));
  const outside = removed.filter(d => !verdict.foulIds.includes(d.id));
  const go = (n: number) => past ? 'went' : n === 1 ? 'goes' : 'go';
  const parts: string[] = [];
  if (fouled.length === 1) parts.push(`${removedText(fouled)} ${go(1)} to the ditch.`);
  if (fouled.length > 1) parts.push(`${removedText(fouled)} ${go(2)} to the ditch: a foul removes every disc of the shooter's side that the shot touched.`);
  const revoked = verdict.revokedTwenties;
  if (revoked) parts.push(revoked === 1 ? `A disc in the 20 hole was part of the foul, so its 20 ${past ? 'did' : 'does'} not count.` : `${revoked} discs in the 20 hole were part of the foul, so their 20s ${past ? 'did' : 'do'} not count.`);
  if (outside.length) parts.push(`${removedText(outside)} ${past ? 'ended' : outside.length === 1 ? 'ends' : 'end'} on or outside the shooting line and ${go(outside.length)} to the ditch.`);
  return parts.join(' ');
}
function foulReason(reason: string | null) {
  return reason === 'opponent-missed' ? 'No opponent disc was hit.'
    : reason === 'inner-ring-missed' ? 'With no opponent disc on the board, a disc in the shot must end touching or inside the 15 ring, or in the 20 hole.' : '';
}
// "1 Red disc", "2 Red discs", "1 Red and 1 Blue disc".
function removedText(removed: { owner: number }[]) {
  const counts = new Map<string, number>();
  for (const d of removed) counts.set(names[d.owner], (counts.get(names[d.owner]) ?? 0) + 1);
  const parts = [...counts].map(([name, n]) => `${n} ${name}`);
  return `${parts.join(' and ')} disc${removed.length === 1 ? '' : 's'}`;
}
// A valid 20 is cleared from the hole into its tube at handover. While it falls
// the view stays where it is; the turn moves on once the drop has been seen.
let dropStarted: number | null = null;
function awaitTubeDrop(): boolean {
  const pending = discs.some(d => d.state === 'sunk' && !d.holeCleared);
  if (dropStarted === null) {
    if (!pending || !tubesVisible(tubePref, smallScreen.matches)) return false;
    for (const d of discs) if (d.state === 'sunk') d.holeCleared = true;
    dropStarted = scene.tubeDrops().now; return true;
  }
  const { now, lastLand, falling } = scene.tubeDrops();
  if (!dropFinished(now, dropStarted, lastLand, falling)) return true;
  dropStarted = null; return false;
}
// Online, only the host starts a new game; anyone can move on to the next round.
const canContinue = () => !online() || phase !== 'won' || tableHost;
function finishReview() {
  if (awaitTubeDrop()) return;
  const valid = review!.verdict.valid, expired = review!.expired === true;
  const foulNote = review!.expired ? `${names[player]} ran out of time; the unplayed disc went to the ditch.` : valid ? '' : `${names[player]}'s foul: ${foulReason(review!.verdict.reason).replace(/^./, c => c.toLowerCase())} ${removalText(review!.verdict, review!.removed, true)}`.trim();
  review = null;
  if (used.every(n => n === allowance())) {
    // A 20 from the last shot goes to its tube, as at any other turn.
    for (const d of discs) if (d.state === 'sunk') d.holeCleared = true;
    if (format.scoring === 'tournament') {
      const result = completeTournamentRound(discs, mode, scores, round, format, gamesWon);
      roundResult = result; gamesWon = result.gamesWon;
    } else roundResult = completeRound(discs, mode, scores);
    scores = roundResult.after; notice = foulNote;
    phase = roundResult.winner !== null ? 'won' : 'round'; winnerDismissed = false;
    const gameDone = isGameOver(roundResult);
    banner.textContent = roundResult.winner !== null ? `${label(roundResult.winner)} wins!` : gameDone ? 'Game complete' : 'Round complete';
    hint.textContent = roundResult.sides.map((row, i) => `${label(i)} +${row.awarded}`).join(' · ');
    next.textContent = phase === 'won' ? 'Start a new game' : gameDone ? 'Next game' : 'Next round'; next.setAttribute('aria-label', next.textContent); next.dataset.mode = 'result'; next.hidden = !canContinue(); hud(); save();
    if (phase === 'won') $('inspect-board').focus({ preventScroll: true });
  } else { player = (player + 1) % count(); pass(expired ? 'After a timeout' : valid ? '' : 'After a foul', false, foulNote); }
}
// The camera icon's figure stands, sits or leans for the current stop; tapping
// it resets the view. The badge's cheek hovers while standing; seated, it slides toward the disc's end
// of the shooting line and perches on the stool's edge.
const seatBadge = $('seat-badge'), cameraToggle = $<HTMLButtonElement>('camera-toggle');
const stopNames: Record<CameraStop, string> = { overview: 'Overview', table: 'Table', shooter: 'Shooter' };
cameraToggle.addEventListener('click', resetView);
// Fullscreen covers the whole app, so scores and turn guidance stay visible.
// Hidden where the browser offers no Fullscreen API (iPhone Safari).
const fullscreenToggle = $<HTMLButtonElement>('fullscreen-toggle');
fullscreenToggle.hidden = !document.fullscreenEnabled;
fullscreenToggle.addEventListener('click', () => {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen().catch(() => {});
});
document.addEventListener('fullscreenchange', () => {
  const on = !!document.fullscreenElement;
  fullscreenToggle.dataset.on = String(on);
  fullscreenToggle.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
  fullscreenToggle.title = on ? 'Exit full screen' : 'Full screen';
});
let shownStop = '', shownSeat = '', shownCheek = '';
function cameraControls(locked: boolean, seated: boolean) {
  const stop = nearestStop(scene.getTargetLevel());
  if (stop !== shownStop) {
    cameraToggle.dataset.stop = stop;
    cameraToggle.setAttribute('aria-label', `Camera: ${stopNames[stop]}. Reset view`);
    shownStop = stop;
  }
  cameraToggle.disabled = locked;
  const seat = seated ? 'seated' : 'standing';
  if (seat !== shownSeat) {
    // Sitting down drops the cheek onto the chair.
    if (seated && shownSeat) { seatBadge.classList.remove('plop'); void seatBadge.offsetWidth; seatBadge.classList.add('plop'); }
    // Standing must clear the plop, or its later, equally specific rule keeps overriding the hover.
    if (!seated) seatBadge.classList.remove('plop');
    seatBadge.dataset.seat = seat;
    shownSeat = seat;
  }
  // Only the player whose turn it is is told they may shoot.
  const shooting = phase === 'pass' && myTurn();
  const seatLabel = !shooting ? (seated ? 'Seated' : 'Standing') : seated ? 'Seated: you may shoot' : 'Standing: sit down to shoot';
  if (seatBadge.getAttribute('aria-label') !== seatLabel) seatBadge.setAttribute('aria-label', seatLabel);
  let reach = 0;
  if (staged && phase === 'pass') {
    const delta = Math.atan2(Math.sin(Math.atan2(staged.x, staged.y) - yaw()), Math.cos(Math.atan2(staged.x, staged.y) - yaw()));
    reach = Math.max(-1, Math.min(1, delta / (Math.PI / 4)));
  }
  const cheek = reach.toFixed(2);
  if (cheek !== shownCheek) { seatBadge.style.setProperty('--reach', cheek); shownCheek = cheek; }
}
let last = performance.now(), accumulator = 0, followPoint: { x: number; y: number } | null = null;
function tick(now: number) {
  if (paused) { last = now; requestAnimationFrame(tick); return; }
  $<HTMLButtonElement>('pause-button').disabled = phase === 'won' || practice || online();
  const modeLabel = online() && !seats ? 'Online table' : practice ? (phase === 'pass' ? 'Practice · place and shoot' : 'Practice · shot in motion') : phase === 'pass' ? (myTurn() ? 'Place and shoot' : 'Watching') : phase === 'moving' ? 'Shot in motion' : phase === 'review' ? 'Shot review' : phase === 'won' ? 'Game complete' : 'Round complete';
  if ($('board-mode').textContent !== modeLabel) $('board-mode').textContent = modeLabel;
  canvas.parentElement!.dataset.mode = phase === 'pass' && myTurn() ? 'play' : 'view';
  const boardLabel = phase === 'pass' && myTurn() ? 'Crokinole board. Start behind your disc and flick through it.' : 'Crokinole board. Drag to look around.';
  if (canvas.getAttribute('aria-label') !== boardLabel) canvas.setAttribute('aria-label', boardLabel);
  const seated = isSeated(scene.getTargetLevel(), scene.getSeatView().polar, scene.getSeatView().distance);
  const guidance = phase !== 'pass' ? '' : !myTurn() ? `${names[player]} is shooting · drag to look` : seated ? `${tapWord} line to place · drag to look · flick through disc to shoot`
    : 'Standing to look · touch your disc to sit down and shoot';
  if ($('board-guidance').textContent !== guidance) $('board-guidance').textContent = guidance;
  const awaitingShot = phase === 'pass';
  // The shot clock stands still while Settings is open; shooting is blocked there too.
  if (awaitingShot && deadline !== null && settings.open) deadline += now - last;
  // Online, the shooter's device alone runs out the clock and tells the others.
  if (awaitingShot && deadline !== null && Date.now() >= deadline && myTurn()) expireShot();
  if (pendingResult && performance.now() - pendingResult.at > RESULT_WAIT_MS) {
    // This device fell behind (a background tab runs slowly); catch up.
    awaitingResult = true; const result = pendingResult; pendingResult = null; applySync(result.sync, result.from);
  }
  clockLabel.hidden = !awaitingShot || practice;
  const remaining = deadline === null ? null : Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  clockLabel.textContent = remaining === null ? ' · Clock off' : ` · ${remaining}s`;
  clockLabel.classList.toggle('urgent', remaining !== null && remaining <= 10);
  const showCountdown = finalCountdown && awaitingShot && remaining !== null && remaining <= 10;
  if (countdownBadge.hidden === showCountdown) countdownBadge.hidden = !showCountdown;
  if (showCountdown && countdownBadge.textContent !== String(remaining)) countdownBadge.textContent = String(remaining);
  const elapsed = Math.min((now - last) / 1000, 0.25);
  const dt = Math.min(elapsed, 0.05); last = now;
  accumulator += dt;
  while (accumulator >= 1 / 120) {
    if (phase === 'moving' && shot) {
      step(discs, 1 / 120, shot, true, practice && practiceLog ? event => { sound.impact(event); recordEvent(practiceLog!, event); } : sound.impact);
      if (practice && practiceLog) recordStep(practiceLog, discs, 1 / 120);
      if (shotCamera === 'follow') followPoint = movingFocus(discs);
      if (!discs.some(moving)) finishShot();
    }
    accumulator -= 1 / 120;
  }
  if (!document.hidden && !settings.open && !tutorialOpen) {
    if (phase === 'review' && review) {
      review.elapsed += elapsed * 1000;
      if (review.elapsed >= reviewDuration(review)) finishReview();
    }
  }
  if (shotCamera === 'follow' && phase === 'moving' && followPoint) scene.setFocus(followPoint, 0, FOLLOW);
  scene.setPullback(shotCamera === 'follow' && phase === 'moving' ? pullbackFor(fastestSpeed(discs)) : 0);
  if (practice) { practicePanel.busy(phase !== 'pass'); if (phase === 'moving' && practiceLog) practicePanel.live(liveText(practiceLog, discs)); }
  sound.setListenerYaw(scene.getYaw());
  const controlsLocked = !canInspectBoard() || pointer !== null || orbitPointer !== null || placementPointer !== null || pinching;
  canvas.classList.toggle('can-orbit', canInspectBoard());
  canvas.classList.toggle('is-orbiting', orbitPointer !== null);
  cameraControls(controlsLocked, seated);
  assignDitchSlots(discs);
  // Hold the shooter view through the shot and its review; the next turn
  // moves it to the new disc, and round results return to the overview.
  if (phase === 'pass') scene.setShotDisc(myTurn() ? staged : null);
  else if (phase !== 'moving' && phase !== 'review') scene.setShotDisc(null);
  scene.setTubes(tubesVisible(tubePref, smallScreen.matches) ? tubeSpecs(discs, mode, side, anglesFor(tubeStore, mode)) : []);
  scene.syncDiscs(discs, review); requestAnimationFrame(tick);
}
// Load a checked match into play, from storage or from another device.
function loadMatch(data: SavedMatch, saved: NonNullable<ReturnType<typeof readFormat>>) {
  format = saved.format; game = saved.game; gamesWon = saved.gamesWon;
  mode = data.mode; player = data.player; round = data.round; id = data.id; discs = data.discs; scores = data.scores; used = data.used;
  deadline = data.deadline; phase = data.phase;
  paused = data.paused; pausedRemaining = data.remaining;
  staged = discs.find(d => d.id === data.stagedId) ?? null;
  hadOpponent = data.hadOpponent;
  shot = data.shot ? { ...data.shot, touched: new Set(data.shot.touched), sideOf: side } : null;
  $<HTMLSelectElement>('mode').value = mode; scoringSelect.value = formatKey(format); syncScoringOptions();
  roundResult = data.roundResult; review = data.review; winnerDismissed = data.winnerDismissed === true;
  const kept = (data as SavedMatch & { notice?: unknown }).notice;
  notice = typeof kept === 'string' ? kept.slice(0, 400) : '';
}
// Show a loaded match as it stands, whatever phase it is in.
function presentLoaded() {
  if (phase === 'pass' && myTurn()) sitDown();
  scene.setYawTarget(viewYaw()); hud();
  if (phase === 'review') { next.hidden = true; reviewMessage(); }
  else if (phase === 'moving') { next.hidden = true; banner.textContent = 'Let it slide'; hint.textContent = 'Waiting for the board to settle…'; }
  else if (phase === 'round' || phase === 'won') {
    banner.textContent = phase === 'won' ? `${label(roundResult?.winner ?? scores.indexOf(Math.max(...scores)))} wins!` : isGameOver(roundResult) ? 'Game complete' : 'Round complete';
    hint.textContent = online() ? roundResult!.sides.map((row, i) => `${label(i)} +${row.awarded}`).join(' · ') : 'Your table has been restored.';
    next.textContent = phase === 'won' ? 'Start a new game' : isGameOver(roundResult) ? 'Next game' : 'Next round'; next.setAttribute('aria-label', next.textContent); next.dataset.mode = 'result'; next.hidden = !canContinue();
  } else {
    pass(!notice ? '' : notice.includes('ran out of time') ? 'After a timeout' : 'After a foul', true, notice);
  }
  winnerPresentation();
}

// ── Online table ────────────────────────────────────────────────────────────
function syncMessage(): Sync | null {
  if (!seats) return null;
  return { seq: stamp.seq, seats, match: JSON.stringify(snapshot()), remaining: phase === 'pass' ? remainingTime(deadline, Date.now()) : null, clock: shotSeconds };
}
// After a change this device decides, send the whole match to the others.
function shareMatch() {
  if (!table || !seats) return;
  stamp = { seq: stamp.seq + 1, from: table.self };
  const message = syncMessage(); if (message) table.sendSync(message);
  save();
}
function applySync(sync: Sync, from: string) {
  const incoming = { seq: sync.seq, from };
  if (!isNewer(incoming, stamp)) return;
  const data = readMatch(sync.match), saved = data ? readFormat(data, data as unknown as Record<string, unknown>) : null;
  if (!data || !saved || sync.seats.length !== (data.mode === 'duel' ? 2 : 4)) return;
  // A remote shot still sliding here finishes before its result replaces it.
  if (phase === 'moving' && remoteShot && !awaitingResult && data.phase === 'review') { pendingResult = { sync, from, at: performance.now() }; return; }
  stamp = incoming; seats = sync.seats;
  // The match's shot clock is the host's; this device's own setting returns after.
  shotSeconds = sync.clock; clockSelect.value = String(shotSeconds);
  data.deadline = sync.remaining === null ? null : resumeDeadline(sync.remaining, Date.now());
  data.paused = false; data.remaining = null;
  // Winner screen dismissal is this device's own choice.
  data.winnerDismissed = phase === 'won' && data.phase === 'won' ? winnerDismissed : false;
  cancel(); cancelOrbit(); placementPointer = null; touches.clear(); pinching = false; pinchDistance = 0;
  dropStarted = null; awaitingResult = false; pendingResult = null; pendingLaunch = null;
  loadMatch(data, saved);
  // Joining mid-shot: the shot belongs to whichever device shoots this turn.
  remoteShot = phase === 'moving' && !myTurn();
  presentLoaded(); onlineUi(); save();
}
const onlineSection = document.createElement('section');
onlineSection.className = 'online-settings'; onlineSection.setAttribute('aria-labelledby', 'online-title');
onlineSection.innerHTML = '<h3 id="online-title">Play online</h3><p id="online-note"></p><div id="online-link-row" hidden><input id="online-link" readonly aria-label="Table link"><button type="button" id="online-copy">Copy link</button></div><button type="button" id="online-create">Open an online table</button><button type="button" id="online-leave" hidden>Leave online table</button>';
$('settings').querySelector('.new-match-settings')!.after(onlineSection);
const onlineStatus = document.createElement('span');
onlineStatus.id = 'online-status'; onlineStatus.hidden = true;
$('board-status').append(onlineStatus);
const tableLink = () => tableCode ? `${location.origin}${location.pathname}${tableHash(tableCode)}` : '';
function onlineUi() {
  const on = online();
  // At a table, the table comes first: a guest reads why the controls below are off.
  const newMatchSection = $('settings').querySelector('.new-match-settings')!;
  if (on) newMatchSection.before(onlineSection); else newMatchSection.after(onlineSection);
  $('online-create').hidden = on; $('online-leave').hidden = !on; $('online-link-row').hidden = !on; onlineStatus.hidden = !on;
  document.querySelector<HTMLElement>('.practice-entry')!.hidden = on;
  const guest = on && !tableHost;
  for (const control of [$<HTMLSelectElement>('mode'), scoringSelect, clockSelect, $<HTMLButtonElement>('new-game')]) control.disabled = guest;
  syncScoringOptions();
  if (!on) {
    $('online-note').textContent = 'Play with friends on their own phones or computers. You get a link to send them; nothing is stored on a server.';
    return;
  }
  $<HTMLInputElement>('online-link').value = tableLink();
  const others = tableMembers.length;
  const missing = seats && table ? seats.filter(s => s !== table!.self && !tableMembers.includes(s)).length : 0;
  const status = tableProblem || (!table ? 'Connecting…'
    : !seats ? (others === 0 ? 'Waiting for players' : tableHost ? `${others + 1} at the table` : 'Waiting for the host')
    : missing ? 'A player is disconnected' : !seats.includes(table.self) ? 'Watching' : `${others + 1} connected`);
  onlineStatus.textContent = `Online ${formatTableCode(tableCode!)} · ${status}`;
  onlineStatus.dataset.state = tableProblem || missing ? 'problem' : table && others > 0 ? 'ok' : 'waiting';
  $('online-note').textContent = tableHost
    ? (seats ? 'Send this link to anyone who should join. Press Start a new game below to play again; seats go to the devices here then.'
      : `Send this link to the other players. When they have joined, choose a mode below and press Start a new game. Two players need two devices; four players need two or four.`)
    : 'You joined from a link. The host chooses the mode and starts each new game.';
  if (!seats && !practice) {
    banner.textContent = tableHost ? 'Your online table is open' : 'Joining an online table';
    hint.textContent = tableHost ? (others ? 'Open Settings and press Start a new game.' : 'Open Settings to copy the link and send it to the other players.') : table ? 'Waiting for the host to start the game.' : 'Connecting to the table…';
  }
}
$('online-copy').addEventListener('click', async () => {
  const link = tableLink(); if (!link) return;
  try {
    if (navigator.share && window.matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Crokinole', text: 'Join my crokinole table', url: link });
    else { await navigator.clipboard.writeText(link); $('online-copy').textContent = 'Copied'; setTimeout(() => { $('online-copy').textContent = 'Copy link'; }, 1600); }
  } catch { $<HTMLInputElement>('online-link').select(); }
});
// Opening and leaving a table reload the page, as leaving practice does, so the
// local match is saved first and comes back exactly as it was.
$('online-create').addEventListener('click', () => {
  if (online() || practice) return;
  save();
  const code = makeTableCode();
  try { localStorage.setItem(ONLINE_HOST_KEY, code); localStorage.removeItem(ONLINE_STORAGE_KEY); } catch { /* The table still opens; a reload loses host status. */ }
  location.hash = tableHash(code); location.reload();
});
$('online-leave').addEventListener('click', () => {
  if (!online()) return;
  leavingTable = true; void table?.leave();
  try { localStorage.removeItem(ONLINE_STORAGE_KEY); if (localStorage.getItem(ONLINE_HOST_KEY) === tableCode) localStorage.removeItem(ONLINE_HOST_KEY); } catch { /* optional */ }
  history.replaceState(null, '', location.pathname + location.search); location.reload();
});
// A different table link pasted into this tab opens that table.
window.addEventListener('hashchange', () => { if (tableFromHash(location.hash) !== tableCode) { leavingTable = online(); location.reload(); } });
async function connectTable(code: string) {
  onlineUi();
  try {
    const { openTable } = await import('./net/online');
    table = await openTable(code, {
      onSync: applySync, onLaunch: receiveLaunch, onPlace: receivePlacement,
      // A device arriving (or coming back) gets the match as it stands here.
      onJoin: (_userId, peerId) => { const message = syncMessage(); if (message) table?.sendSync(message, peerId); },
      // Someone arriving means the connection works again.
      onMembers: members => { if (members.length > tableMembers.length) tableProblem = ''; tableMembers = members; onlineUi(); hud(); },
      onProblem: message => { tableProblem = message; onlineUi(); },
    });
  } catch {
    tableProblem = 'Online play could not start in this browser.';
  }
  // This device's seats are known now, so the turn can be shown properly, and a
  // shot that was sliding at reload is judged here only if it was this device's.
  if (phase === 'moving') { remoteShot = !myTurn(); awaitingResult = false; }
  if (seats) presentLoaded(); else hud();
  onlineUi();
}

try {
  const savedSkin = localStorage.getItem('crokinole-skin'); if (savedSkin && ['maple', 'walnut', 'slate'].includes(savedSkin)) { skin.value = savedSkin; scene.setSkin(savedSkin); }
  tableCode = tableFromHash(location.hash);
  if (tableCode) {
    // Online: pick the table up where this device left it, if it was here before.
    tableHost = localStorage.getItem(ONLINE_HOST_KEY) === tableCode;
    const kept = JSON.parse(localStorage.getItem(ONLINE_STORAGE_KEY) ?? 'null');
    if (kept && kept.code === tableCode && Array.isArray(kept.seats) && kept.stamp && Number.isInteger(kept.stamp.seq) && typeof kept.stamp.from === 'string') {
      const data = readMatch(JSON.stringify(kept.match)), saved = data ? readFormat(data, data as unknown as Record<string, unknown>) : null;
      if (data && saved && kept.seats.length === (data.mode === 'duel' ? 2 : 4) && kept.seats.every((s: unknown) => typeof s === 'string')) {
        loadMatch(data, saved); seats = kept.seats; stamp = { seq: kept.stamp.seq, from: kept.stamp.from }; paused = false;
        // Until connected, no shot here counts as this device's to judge.
        remoteShot = data.phase === 'moving';
        if ([0, 30, 60].includes(kept.clock)) { shotSeconds = kept.clock; clockSelect.value = String(shotSeconds); }
        restored = true;
      }
    }
  } else {
    const raw = localStorage.getItem(MATCH_STORAGE_KEY) ?? localStorage.getItem('crokinole-match');
    if (raw) {
      const data = readMatch(raw), saved = data ? readFormat(data, data as unknown as Record<string, unknown>) : null;
      if (data && saved) { loadMatch(data, saved); restored = true; }
    }
  }
} catch { /* Start fresh if storage is unavailable. */ }
setupBoardArtwork(scene, skin);
if (restored) presentLoaded();
else if (tableCode) {
  // An empty board until the host starts a game.
  discs = []; staged = null; review = null; roundResult = null; shot = null; deadline = null; phase = 'round';
  next.hidden = true; hud();
} else pass();
// Open the page with the camera already in place, not gliding into it.
if (phase === 'pass') scene.setShotDisc(myTurn() ? staged : null);
scene.snapView();
winnerPresentation();
if (paused) { scene.setPaused(true); pauseDialog.showModal(); }
requestAnimationFrame(tick);
if (tableCode) void connectTable(tableCode); else onlineUi();
if (firstVisit && !paused) tutorial.open();
