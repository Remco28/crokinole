// The network side of online play. Devices find each other through public
// Nostr relays (Trystero's default) and then talk directly over WebRTC, so the
// game needs no server of its own. The table code doubles as the password that
// encrypts the introduction, so relay operators cannot read or join it.
import { joinRoom } from 'trystero';
import { readHello, readLaunch, readPlacement, readSync, type Launch, type Placement, type Sync } from './protocol';

// Bump the suffix when messages change shape, so old and new builds never meet.
const APP_ID = 'crokinole-around-the-board/online-v1';
// Two to four players, plus a few watchers.
const MAX_USERS = 8;

export interface OnlineHandlers {
  onSync: (sync: Sync, from: string) => void;
  onLaunch: (launch: Launch, from: string) => void;
  onPlace: (placement: Placement, from: string) => void;
  /** A device arrived; reply with the current match if there is one. */
  onJoin: (userId: string, peerId: string) => void;
  /** Connected devices changed. `members` lists everyone but this device, in arrival order. */
  onMembers: (members: string[], hostId: string | null) => void;
  onProblem: (message: string) => void;
}
export interface OnlineTable {
  code: string;
  self: string;
  host: boolean;
  members: () => string[];
  sendSync: (sync: Sync, peerId?: string) => void;
  sendLaunch: (launch: Launch) => void;
  sendPlace: (placement: Placement) => void;
  leave: () => Promise<void>;
}

export async function openTable(code: string, host: boolean, handlers: OnlineHandlers): Promise<OnlineTable> {
  const room = joinRoom({ appId: APP_ID, password: code, maxUsers: MAX_USERS }, code);
  const { userId: self } = await room.getSelf();
  const sync = room.makeAction<Sync>('sync');
  const launch = room.makeAction<Launch>('launch');
  const place = room.makeAction<Placement>('place');
  const hello = room.makeAction<{ host: boolean }>('hello');
  // Arrival order decides seats, so keep it rather than reading the peer map.
  const members: string[] = [];
  let hostId: string | null = host ? self : null;
  const changed = () => handlers.onMembers([...members], hostId);
  // A message can arrive just before its sender's join event; it still proves
  // the device is connected. Echoes of this device's own identity are ignored.
  const known = (from: string) => {
    if (from === self) return false;
    if (!members.includes(from)) { members.push(from); changed(); }
    return true;
  };

  sync.onMessage((data, { userId }) => { const v = readSync(data); if (v && known(userId)) handlers.onSync(v, userId); });
  launch.onMessage((data, { userId }) => { const v = readLaunch(data); if (v && known(userId)) handlers.onLaunch(v, userId); });
  place.onMessage((data, { userId }) => { const v = readPlacement(data); if (v && known(userId)) handlers.onPlace(v, userId); });
  hello.onMessage((data, { userId }) => {
    const v = readHello(data);
    if (!v || !known(userId)) return;
    if (v.host && !host) { hostId = userId; changed(); }
  });
  room.onUserJoin(({ userId, peerId }) => {
    // Another tab in this same browser shares this device's identity.
    if (userId === self) { handlers.onProblem('This table is also open in another tab of this browser.'); return; }
    if (!members.includes(userId)) members.push(userId);
    void hello.send({ host }, { target: peerId });
    changed();
    handlers.onJoin(userId, peerId);
  });
  room.onUserLeave(({ userId }) => {
    const at = members.indexOf(userId);
    if (at >= 0) members.splice(at, 1);
    if (userId === hostId && !host) hostId = null;
    changed();
  });
  room.onError(error => {
    if (error.code === 'room-full') handlers.onProblem('This table is full.');
    else if (error.code === 'relay-failed') handlers.onProblem('Could not reach the matchmaking relays. Check your connection.');
    else if (error.code === 'peer-connect-failed') handlers.onProblem('A player could not connect directly. Some networks block this; try another network.');
  });

  return {
    code, self, host,
    members: () => [...members],
    sendSync: (data, peerId) => { void sync.send(data, peerId ? { target: peerId } : undefined); },
    sendLaunch: data => { void launch.send(data); },
    sendPlace: data => { void place.send(data); },
    leave: () => room.leave(),
  };
}
