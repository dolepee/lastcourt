import { GROUP_KEYS, SEATS_PER_GROUP, type GroupKey, type GroupRecord, type SlotRecord } from './types';

export type SeatState = 'empty' | 'joined' | 'signed' | 'won' | 'lost';

export function findGroupInSlot(slot: SlotRecord, key: GroupKey): GroupRecord | undefined {
  return slot.groups.find((g) => g.key === key);
}

/** Visual state for each of the four seats (index 0–3) in a group lane. */
export function groupSeatStates(group: GroupRecord | undefined, slotStatus?: SlotRecord['status']): SeatState[] {
  const states: SeatState[] = Array.from({ length: SEATS_PER_GROUP }, () => 'empty');
  if (!group) return states;
  for (const player of group.players) {
    if (player.seat < 0 || player.seat >= SEATS_PER_GROUP) continue;
    if (group.status === 'won') {
      states[player.seat] = 'won';
    } else if (group.status === 'lost' || group.status === 'closed' || slotStatus === 'settled') {
      states[player.seat] = 'lost';
    } else if (group.attempt?.signatures[String(player.seat)]) {
      states[player.seat] = 'signed';
    } else {
      states[player.seat] = 'joined';
    }
  }
  return states;
}

export function groupCounts(group: GroupRecord | undefined): { joined: number; signed: number } {
  if (!group) return { joined: 0, signed: 0 };
  const signed =
    group.status === 'won' || group.status === 'submitting' || group.status === 'ready'
      ? SEATS_PER_GROUP
      : Object.keys(group.attempt?.signatures ?? {}).length;
  return { joined: group.players.length, signed };
}

/** The open slot with the most players assembled, newest first on ties. */
export function pickFeaturedSlot(slots: SlotRecord[]): SlotRecord | undefined {
  const open = slots.filter((s) => s.status === 'open');
  if (open.length === 0) return undefined;
  return [...open].sort((a, b) => {
    const pa = a.groups.reduce((n, g) => n + g.players.length, 0);
    const pb = b.groups.reduce((n, g) => n + g.players.length, 0);
    if (pb !== pa) return pb - pa;
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  })[0];
}

/** The lane a newcomer should be sent to first on an open slot. */
export function pickNextLane(slot: SlotRecord): GroupRecord | undefined {
  if (slot.status !== 'open') return undefined;
  const collecting = slot.groups.filter((g) => g.status === 'collecting');
  const withSpace = collecting.filter((g) => g.players.length < SEATS_PER_GROUP);
  if (withSpace.length > 0) {
    return [...withSpace].sort((a, b) => {
      if (b.players.length !== a.players.length) return b.players.length - a.players.length;
      return a.key.localeCompare(b.key);
    })[0];
  }
  return collecting[0];
}

/** Ordered lanes, always returning Group A then Group B when present. */
export function orderedGroups(slot: SlotRecord): GroupRecord[] {
  return GROUP_KEYS.map((key) => slot.groups.find((g) => g.key === key)).filter(
    (g): g is GroupRecord => Boolean(g),
  );
}

export function seatName(group: GroupRecord | undefined, seat: number): string | undefined {
  return group?.players.find((p) => p.seat === seat)?.name;
}

export function slotSeatSummary(slot: Pick<SlotRecord, 'groups' | 'status'>): string {
  return GROUP_KEYS.map((key) => {
    const group = slot.groups.find((g) => g.key === key);
    const states = groupSeatStates(group, slot.status);
    const joined = states.filter((s) => s !== 'empty').length;
    const signed = states.filter((s) => s === 'signed' || s === 'won').length;
    return `Group ${key}: ${joined} of ${SEATS_PER_GROUP} seats filled${joined === SEATS_PER_GROUP ? `, ${signed} signed` : ''}`;
  }).join('. ');
}
