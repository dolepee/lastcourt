import type { SlotRecord } from '@/lib/shared/types';
import { groupSeatStates, slotSeatSummary, type SeatState } from '@/lib/shared/slot-view';

const SEAT_POSITIONS: Record<'A' | 'B', Array<{ x: number; y: number }>> = {
  A: [
    { x: 76, y: 92 },
    { x: 76, y: 248 },
    { x: 194, y: 112 },
    { x: 194, y: 228 },
  ],
  B: [
    { x: 444, y: 92 },
    { x: 444, y: 248 },
    { x: 326, y: 112 },
    { x: 326, y: 228 },
  ],
};

function SeatMark({ state, x, y, label }: { state: SeatState; x: number; y: number; label: string }) {
  if (state === 'empty') {
    return (
      <g>
        <circle cx={x} cy={y} r={9} fill="none" stroke="#ffffff" strokeOpacity={0.55} strokeWidth={1.5} strokeDasharray="3 4" />
        <title>{label}: open seat</title>
      </g>
    );
  }
  if (state === 'joined') {
    return (
      <g>
        <circle cx={x} cy={y} r={10} fill="#ffffff" />
        <text x={x} y={y + 3.6} textAnchor="middle" fontSize={10} fontWeight={700} fill="#10212C" fontFamily="Instrument Sans Variable, sans-serif">
          {label}
        </text>
      </g>
    );
  }
  if (state === 'signed') {
    return (
      <g>
        <circle cx={x} cy={y} r={15.5} fill="none" stroke="#DDF247" strokeOpacity={0.55} strokeWidth={1.5} />
        <circle cx={x} cy={y} r={10} fill="#DDF247" />
        <text x={x} y={y + 3.6} textAnchor="middle" fontSize={10} fontWeight={700} fill="#10212C" fontFamily="Instrument Sans Variable, sans-serif">
          {label}
        </text>
      </g>
    );
  }
  if (state === 'won') {
    return (
      <g>
        <circle cx={x} cy={y} r={16} fill="none" stroke="#DDF247" strokeWidth={2.5} />
        <circle cx={x} cy={y} r={10} fill="#DDF247" />
        <text x={x} y={y + 3.6} textAnchor="middle" fontSize={10} fontWeight={700} fill="#10212C" fontFamily="Instrument Sans Variable, sans-serif">
          {label}
        </text>
      </g>
    );
  }
  return (
    <g>
      <circle cx={x} cy={y} r={10} fill="#ffffff" fillOpacity={0.22} stroke="#ffffff" strokeOpacity={0.35} strokeWidth={1.5} />
      <text x={x} y={y + 3.6} textAnchor="middle" fontSize={10} fontWeight={700} fill="#ffffff" fillOpacity={0.6} fontFamily="Instrument Sans Variable, sans-serif">
        {label}
      </text>
    </g>
  );
}

/** Flat, top-down padel court diagram that doubles as the live seat scorecard. */
export function CourtDiagram({ slot, title }: { slot: Pick<SlotRecord, 'groups' | 'status'>; title?: string }) {
  const groupA = slot.groups.find((g) => g.key === 'A');
  const groupB = slot.groups.find((g) => g.key === 'B');
  const statesA = groupSeatStates(groupA, slot.status);
  const statesB = groupSeatStates(groupB, slot.status);

  return (
    <figure className="m-0">
      <svg
        viewBox="0 0 520 340"
        role="img"
        aria-label={`${title ? `${title}. ` : ''}Court diagram. ${slotSeatSummary(slot)}.`}
        className="block h-auto w-full"
      >
        {/* Outer court walls */}
        <rect x="24" y="24" width="472" height="292" fill="none" stroke="#ffffff" strokeWidth="2.5" strokeOpacity="0.92" />
        {/* Net */}
        <line x1="260" y1="20" x2="260" y2="320" stroke="#ffffff" strokeWidth="3" />
        <circle cx="260" cy="20" r="3" fill="#ffffff" />
        <circle cx="260" cy="320" r="3" fill="#ffffff" />
        {/* Service boxes */}
        <line x1="140" y1="24" x2="140" y2="316" stroke="#ffffff" strokeWidth="2" strokeOpacity="0.85" />
        <line x1="380" y1="24" x2="380" y2="316" stroke="#ffffff" strokeWidth="2" strokeOpacity="0.85" />
        <line x1="140" y1="170" x2="380" y2="170" stroke="#ffffff" strokeWidth="2" strokeOpacity="0.85" />

        {/* Lane labels */}
        <text x="38" y="47" fontSize="11" fontWeight="600" fill="#ffffff" fillOpacity="0.8" fontFamily="Instrument Sans Variable, sans-serif">
          Group A
        </text>
        <text x="482" y="47" fontSize="11" fontWeight="600" textAnchor="end" fill="#ffffff" fillOpacity="0.8" fontFamily="Instrument Sans Variable, sans-serif">
          Group B
        </text>

        {SEAT_POSITIONS.A.map((pos, i) => (
          <SeatMark key={`a${i}`} state={statesA[i]} x={pos.x} y={pos.y} label={String(i + 1)} />
        ))}
        {SEAT_POSITIONS.B.map((pos, i) => (
          <SeatMark key={`b${i}`} state={statesB[i]} x={pos.x} y={pos.y} label={String(i + 1)} />
        ))}
      </svg>

      <figcaption className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-white/75">
        <span className="inline-flex items-center gap-1.5">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <circle cx="7" cy="7" r="5" fill="none" stroke="#ffffff" strokeOpacity="0.6" strokeWidth="1.4" strokeDasharray="2 2.5" />
          </svg>
          Open seat
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <circle cx="7" cy="7" r="5.5" fill="#ffffff" />
          </svg>
          Joined
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <circle cx="7" cy="7" r="6.5" fill="none" stroke="#DDF247" strokeOpacity="0.6" />
            <circle cx="7" cy="7" r="4.5" fill="#DDF247" />
          </svg>
          Signed
        </span>
      </figcaption>
    </figure>
  );
}
