'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Check, LoaderCircle, ShieldCheck, Trophy } from 'lucide-react';
import { MatchBoard } from './match-board';
import { CopyButton } from './copy-button';
import { HashLink, ProofLine, StatusPill, TestMoneyNote, btnPrimary, btnSecondary, panelClass } from './ui';
import { ApiClientError, apiFetch, errorMessage } from '@/lib/client/api';
import { cx } from '@/lib/shared/cx';
import { formatSlotTime, shortAddress, shortHash } from '@/lib/shared/format';
import { stroopsToXlm } from '@/lib/shared/price';
import { groupCounts, groupSeatStates, pickNextLane, type SeatState } from '@/lib/shared/slot-view';
import { GROUP_KEYS, SEATS_PER_GROUP, groupStatusLabel, type GroupKey, type GroupRecord, type PlayerRecord, type SlotRecord } from '@/lib/shared/types';

function seatRowClass(state: SeatState): string {
  switch (state) {
    case 'won':
      return 'border-ball-pressed bg-ball/45';
    case 'signed':
      return 'border-court/35 bg-surface';
    case 'joined':
      return 'border-line bg-canvas';
    case 'lost':
      return 'border-line bg-canvas/70';
    case 'empty':
      return 'border-dashed border-line-strong bg-court-tint/50';
  }
}

function seatRightLabel(state: SeatState): string | null {
  switch (state) {
    case 'won':
      return 'Paid share';
    case 'signed':
      return 'Signed';
    case 'lost':
      return 'Not charged';
    default:
      return null;
  }
}

function LaneSeat({
  seat,
  player,
  state,
  settled,
}: {
  seat: number;
  player?: PlayerRecord;
  state: SeatState;
  settled: boolean;
}) {
  const emptyLabel = settled ? 'Empty at settlement' : 'Open seat';
  return (
    <li className={cx('flex min-h-[54px] items-center gap-3 rounded-base border px-3 py-2.5', seatRowClass(state))}>
      <span
        aria-hidden="true"
        className={cx(
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border font-mono text-xs',
          state === 'empty' ? 'border-line-strong bg-surface text-court' : 'border-line-strong bg-surface text-ink',
        )}
      >
        {seat + 1}
      </span>
      <span className="min-w-0 flex-1">
        {player ? (
          <>
            <span className={cx('block truncate text-sm font-semibold', state === 'lost' ? 'text-ink-muted' : 'text-ink')}>
              {player.name}
            </span>
            <span className="block truncate font-mono text-xs text-ink-muted">{shortAddress(player.address, 6, 5)}</span>
          </>
        ) : (
          <span className={cx('block text-sm', state === 'empty' && !settled ? 'font-semibold text-court' : 'text-ink-muted')}>
            {emptyLabel}
          </span>
        )}
      </span>
      {seatRightLabel(state) ? (
        <span
          className={cx(
            'inline-flex shrink-0 items-center gap-1 text-xs font-semibold',
            state === 'won' || state === 'signed' ? 'text-ink' : 'text-ink-muted',
          )}
        >
          {state === 'won' || state === 'signed' ? <Check aria-hidden="true" className="h-3.5 w-3.5" /> : null}
          {seatRightLabel(state)}
        </span>
      ) : null}
    </li>
  );
}

function groupPillTone(group: GroupRecord): 'live' | 'neutral' | 'muted' | 'settled' {
  if (group.status === 'won') return 'live';
  if (group.status === 'lost' || group.status === 'closed') return 'muted';
  if (group.status === 'ready' || group.status === 'submitting') return 'live';
  if (group.players.length === SEATS_PER_GROUP) return 'neutral';
  return 'muted';
}

function laneActionLabel(group: GroupRecord, slot: SlotRecord): string {
  if (slot.status === 'settled') {
    return group.status === 'won' ? `View Group ${group.key} winning receipt` : `View Group ${group.key} losing receipt`;
  }
  if (group.status === 'won' || group.status === 'lost') return `View Group ${group.key} receipt`;
  if (group.status === 'submitting' || group.status === 'ready') return `Watch Group ${group.key} checkout`;
  if (group.players.length < SEATS_PER_GROUP) return `Take seat ${group.players.length + 1} in Group ${group.key}`;
  const { signed } = groupCounts(group);
  return signed < SEATS_PER_GROUP ? `Sign Group ${group.key} checkout` : `Watch Group ${group.key} checkout`;
}

function laneSummaryLine(group: GroupRecord | undefined): string {
  if (!group) return 'Lane not opened yet.';
  if (group.status === 'won') {
    return `Won the court. Four shares went straight to the venue${group.result?.txHash ? ` in ledger ${group.result.ledger?.toLocaleString('en-US') ?? ''}` : ''}.`;
  }
  if (group.status === 'lost') {
    return group.result?.reason === 'slot_taken'
      ? 'Both groups sent a full checkout; the other group landed first. This group was rolled back as a whole — 0 test XLM charged.'
      : 'The slot settled before this group’s checkout reached the network. 0 test XLM charged.';
  }
  if (group.players.length < SEATS_PER_GROUP) {
    return `${SEATS_PER_GROUP - group.players.length} ${SEATS_PER_GROUP - group.players.length === 1 ? 'seat' : 'seats'} still open. Each player joins with their own testnet wallet.`;
  }
  const { signed } = groupCounts(group);
  if (group.status === 'collecting' && signed < SEATS_PER_GROUP) {
    return `${signed} of ${SEATS_PER_GROUP} signatures collected. The checkout is sent the moment the fourth player signs.`;
  }
  return 'All four signatures collected. The atomic checkout is on its way to Stellar testnet.';
}

export function SlotLive({ initialSlot }: { initialSlot: SlotRecord }) {
  const router = useRouter();
  const [slot, setSlot] = useState(initialSlot);
  const [creating, setCreating] = useState<GroupKey | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (slot.status !== 'open') return;
    let cancelled = false;
    const tick = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const data = await apiFetch<{ slot: SlotRecord }>(`/api/slots/${slot.id}`);
        if (cancelled) return;
        setSlot((prev) => (Date.parse(data.slot.updatedAt) >= Date.parse(prev.updatedAt) ? data.slot : prev));
      } catch {
        // Keep showing the current board state; the next poll will retry.
      }
    };
    const timer = window.setInterval(tick, 3000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [slot.id, slot.status]);

  const isOpen = slot.status === 'open';
  const nextLane = pickNextLane(slot);
  let focusKey: GroupKey | undefined;
  if (isOpen) {
    focusKey = nextLane?.key ?? GROUP_KEYS.find((k) => !slot.groups.some((g) => g.key === k));
  } else {
    focusKey = slot.winnerGroupKey;
  }

  async function openLane(key: GroupKey) {
    if (creating) return;
    setCreating(key);
    setActionError(null);
    try {
      const data = await apiFetch<{ slot: SlotRecord }>(`/api/slots/${slot.id}/groups`, {
        method: 'POST',
        body: JSON.stringify({ key }),
      });
      setSlot((prev) => (Date.parse(data.slot.updatedAt) >= Date.parse(prev.updatedAt) ? data.slot : prev));
      router.push(`/slots/${slot.id}/g/${key}`);
    } catch (err) {
      setActionError(err instanceof ApiClientError ? err.message : errorMessage(err));
      setCreating(null);
    }
  }

  const termsJson = JSON.stringify({
    v: 1,
    slotId: slot.id,
    venue: slot.venue,
    court: slot.court,
    startsAt: slot.startsAt,
    priceStroops: slot.priceStroops,
    asset: 'native',
    balanceId: slot.balanceId,
  });

  const when = formatSlotTime(slot.startsAt);
  const winner = slot.winnerGroupKey ? slot.groups.find((g) => g.key === slot.winnerGroupKey) : undefined;
  const loserKey: GroupKey | undefined = slot.winnerGroupKey ? (slot.winnerGroupKey === 'A' ? 'B' : 'A') : undefined;
  const loser = loserKey ? slot.groups.find((g) => g.key === loserKey) : undefined;
  const potXlm = stroopsToXlm(slot.priceStroops * SEATS_PER_GROUP);

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pb-4 pt-5 md:px-8 md:pt-7">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Link
          href="/board"
          className="pressable inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-ink-muted hover:text-ink"
        >
          <ArrowRight aria-hidden="true" className="h-4 w-4 rotate-180" />
          Court board
        </Link>
        <span className="font-mono text-xs text-ink-muted">
          {slot.venueName} · {when.full}
        </span>
      </div>

      <MatchBoard
        slot={slot}
        titleAs="h1"
        primary={isOpen ? { href: '#lanes', label: nextLane ? `Go to Group ${nextLane.key} lane` : 'Choose a group lane' } : undefined}
      />

      {isOpen ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm leading-relaxed text-ink-muted">
            This board refreshes by itself while the court is open. Share a group lane link with the four players.
          </p>
          {slot.demo ? <StatusPill tone="neutral">Scripted race demo slot</StatusPill> : null}
        </div>
      ) : null}

      {slot.notes ? (
        <div className={cx(panelClass, 'mt-4 p-4 md:p-5')}>
          <h2 className="text-[13px] font-semibold text-ink-muted">From the venue</h2>
          <p className="mt-1 max-w-[75ch] text-base leading-relaxed text-ink">{slot.notes}</p>
        </div>
      ) : null}

      {!isOpen ? (
        <section aria-labelledby="settlement" className={cx(panelClass, 'mt-6 overflow-hidden')}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-success-tint px-4 py-3.5 md:px-6">
            <h2 id="settlement" className="flex items-center gap-2 text-base font-bold text-ink">
              <Trophy aria-hidden="true" className="h-4 w-4 text-success" />
              Settlement receipt
            </h2>
            <span className="tabular font-mono text-xs text-ink-muted">
              {slot.settledAt ? `${formatSlotTime(slot.settledAt).full}` : 'Settled on Stellar testnet'}
            </span>
          </div>
          <div className="grid gap-0 md:grid-cols-2">
            <div className="p-4 md:p-6">
              <StatusPill tone="live">Won the court</StatusPill>
              <h3 className="mt-3 font-display text-[26px] leading-tight text-ink md:text-[30px]">
                {slot.winnerGroupKey ? `Group ${slot.winnerGroupKey} took ${slot.court}` : `${slot.court} settled`}
              </h3>
              <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-ink-muted">
                {winner
                  ? `Four signed shares were applied together with the lock claim. The venue received ${potXlm} test XLM directly from the players, and the 1-stroop lock returned to the claim agent.`
                  : 'The court was settled by a group checkout on Stellar testnet.'}
              </p>
              <dl className="mt-4 space-y-1.5 text-sm">
                {slot.winningTxHash ? (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <dt className="text-ink-muted">Winning transaction</dt>
                    <dd>
                      <HashLink hash={slot.winningTxHash} label={shortHash(slot.winningTxHash, 10, 8)} />
                    </dd>
                  </div>
                ) : null}
                {typeof slot.winningLedger === 'number' ? (
                  <div className="flex flex-wrap items-center gap-x-2">
                    <dt className="text-ink-muted">Ledger</dt>
                    <dd className="tabular font-mono text-[13px]">{slot.winningLedger.toLocaleString('en-US')}</dd>
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-x-2">
                  <dt className="text-ink-muted">Lock balance</dt>
                  <dd className="font-mono text-xs break-anywhere">
                    {slot.balanceId.slice(0, 10)}…{slot.balanceId.slice(-8)}{' '}
                    <span className="font-sans font-semibold text-success">consumed</span>
                  </dd>
                </div>
              </dl>
              {slot.winnerGroupKey ? (
                <Link href={`/slots/${slot.id}/g/${slot.winnerGroupKey}`} className={cx(btnPrimary, 'mt-4')}>
                  Open Group {slot.winnerGroupKey} receipt
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
              ) : null}
            </div>

            <div className="border-t border-line bg-canvas p-4 md:border-l md:border-t-0 md:p-6">
              <StatusPill tone="muted">Missed the court · 0 charged</StatusPill>
              <h3 className="mt-3 font-display text-[26px] leading-tight text-ink md:text-[30px]">
                {loserKey ? `Group ${loserKey} paid 0 test XLM` : 'Losing checkout paid 0'}
              </h3>
              <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-ink-muted">
                {loser?.result?.reason === 'slot_taken'
                  ? `Group ${loserKey} also collected all four signatures, but its transaction arrived after the lock was already claimed. Stellar rejected the whole checkout (op_does_not_exist), so every payment reverted.`
                  : 'The losing group’s checkout never settled on-chain. Nothing left any player’s account, so there is no refund to claim.'}
              </p>
              <dl className="mt-4 space-y-1.5 text-sm">
                {loser?.result?.txHash ? (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <dt className="text-ink-muted">Rejected transaction</dt>
                    <dd>
                      <HashLink hash={loser.result.txHash} label={shortHash(loser.result.txHash, 10, 8)} />
                    </dd>
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-x-2">
                  <dt className="text-ink-muted">Players debited</dt>
                  <dd className="font-semibold text-ink">0 test XLM</dd>
                </div>
                <div className="flex flex-wrap items-center gap-x-2">
                  <dt className="text-ink-muted">Refund needed</dt>
                  <dd className="font-semibold text-ink">None</dd>
                </div>
              </dl>
              {loserKey ? (
                <Link href={`/slots/${slot.id}/g/${loserKey}`} className={cx(btnSecondary, 'mt-4')}>
                  Open Group {loserKey} receipt
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
              ) : null}
            </div>
          </div>
          <div className="border-t border-line px-4 py-3 md:px-6">
            <TestMoneyNote />
          </div>
        </section>
      ) : null}

      <section id="lanes" aria-labelledby="lanes-heading" className="scroll-mt-4 pt-8 md:pt-10">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="lanes-heading" className="font-display text-2xl leading-tight text-ink md:text-[30px]">
            Group lanes
          </h2>
          <span className="font-mono text-xs text-ink-muted">4 seats per lane · 1 signature per player</span>
        </div>
        <p className="mt-2 max-w-[75ch] text-base leading-relaxed text-ink-muted">
          {isOpen
            ? 'Each lane needs four players with their own testnet wallets. When a lane fills, Last Court builds one unsigned checkout: claim the slot lock and send four shares straight to the venue. The first fully signed checkout to land takes the court.'
            : 'Both lanes stay on the board with their final receipts. The winner’s four payments landed with the lock claim; the other lane was charged nothing.'}
        </p>

        {actionError ? (
          <p className="mt-3 rounded-base border border-danger/30 bg-danger-tint px-3 py-2 text-sm font-medium text-danger" role="alert">
            {actionError}
          </p>
        ) : null}

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          {GROUP_KEYS.map((key) => {
            const group = slot.groups.find((g) => g.key === key);
            const states = groupSeatStates(group, slot.status);
            const isPrimary = key === focusKey;
            const label = group ? laneActionLabel(group, slot) : `Open Group ${key} lane`;
            const actionClass = isPrimary ? btnPrimary : btnSecondary;

            return (
              <article
                key={key}
                aria-label={`Group ${key} lane`}
                className={cx(panelClass, 'flex flex-col overflow-hidden')}
              >
                <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3.5 md:px-5">
                  <div className="flex items-center gap-2.5">
                    <h3 className="font-display text-xl leading-none text-ink">Group {key}</h3>
                    {slot.status === 'settled' && slot.winnerGroupKey === key ? (
                      <Trophy aria-hidden="true" className="h-4 w-4 text-success" />
                    ) : null}
                  </div>
                  <StatusPill tone={group ? groupPillTone(group) : 'muted'}>
                    {group ? groupStatusLabel(group) : 'Not opened'}
                  </StatusPill>
                </div>

                <div className="flex flex-1 flex-col p-4 md:p-5">
                  <ol className="space-y-2" aria-label={`Group ${key} seats`}>
                    {Array.from({ length: SEATS_PER_GROUP }, (_, seat) => {
                      const player = group?.players.find((p) => p.seat === seat);
                      return (
                        <LaneSeat
                          key={seat}
                          seat={seat}
                          player={player}
                          state={states[seat]}
                          settled={slot.status === 'settled'}
                        />
                      );
                    })}
                  </ol>

                  <p className="mt-4 flex-1 text-sm leading-relaxed text-ink-muted">{laneSummaryLine(group)}</p>

                  <div className="mt-4">
                    {group ? (
                      <Link href={`/slots/${slot.id}/g/${key}`} className={cx(actionClass, 'w-full sm:w-auto')}>
                        {label}
                        <ArrowRight aria-hidden="true" className="h-4 w-4" />
                      </Link>
                    ) : isOpen ? (
                      <button
                        type="button"
                        onClick={() => openLane(key)}
                        disabled={creating !== null}
                        className={cx(actionClass, 'w-full sm:w-auto')}
                      >
                        {creating === key ? (
                          <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                        ) : null}
                        {creating === key ? 'Opening lane…' : label}
                        {creating === key ? null : <ArrowRight aria-hidden="true" className="h-4 w-4" />}
                      </button>
                    ) : (
                      <span className="text-sm text-ink-muted">This lane was never opened.</span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
        <div className="mt-3">
          <TestMoneyNote />
        </div>
      </section>

      <section aria-labelledby="proof-heading" className="pt-10 md:pt-14">
        <h2 id="proof-heading" className="font-display text-2xl leading-tight text-ink md:text-[30px]">
          Terms committed on Stellar
        </h2>
        <p className="mt-2 max-w-[75ch] text-base leading-relaxed text-ink-muted">
          Every value below is public on Stellar testnet. The lock memo commits to the exact terms, so a group checkout can
          only spend the lock by paying the right venue the right price for the right court at the right time.
        </p>

        <div className={cx(panelClass, 'mt-4 p-4 md:p-6')}>
          <dl>
            <ProofLine label="Venue payout">
              <div className="flex flex-wrap items-start gap-2">
                <code className="break-anywhere font-mono text-[13px] leading-relaxed text-ink">{slot.venue}</code>
                <CopyButton value={slot.venue} label="venue payout address" />
              </div>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
                Receives all four player shares directly. Never signs a group checkout.
              </p>
            </ProofLine>
            <ProofLine label="Claim agent">
              <div className="flex flex-wrap items-start gap-2">
                <code className="break-anywhere font-mono text-[13px] leading-relaxed text-ink">{slot.claimAgent}</code>
                <CopyButton value={slot.claimAgent} label="claim agent address" />
              </div>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
                The sole claimant of every 1-stroop slot lock. It only co-signs a claim inside a complete group checkout with
                four verified player signatures. It never receives player shares; the 1-stroop lock returns to it when the
                court settles.
              </p>
            </ProofLine>
            <ProofLine label="Slot lock balance ID">
              <div className="flex flex-wrap items-start gap-2">
                <code className="break-anywhere font-mono text-[13px] leading-relaxed text-ink">{slot.balanceId}</code>
                <CopyButton value={slot.balanceId} label="lock balance ID" />
              </div>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
                1 stroop (0.0000001 test XLM) claimable balance created by the slot lock transaction.
              </p>
            </ProofLine>
            <ProofLine label="Lock transaction">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <HashLink hash={slot.lockTxHash} label={slot.lockTxHash} lead={64} tail={0} />
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-ink-muted">
                <span>Ledger {slot.lockLedger.toLocaleString('en-US')}</span>
                <span aria-hidden="true">·</span>
                <CopyButton value={slot.lockTxHash} label="lock transaction hash" />
              </p>
            </ProofLine>
            <ProofLine label="Terms hash (memo)">
              <div className="flex flex-wrap items-start gap-2">
                <code className="break-anywhere font-mono text-[13px] leading-relaxed text-ink">{slot.termsHash}</code>
                <CopyButton value={slot.termsHash} label="terms hash" />
              </div>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
                SHA-256 of the canonical terms below. The slot lock memo and every group checkout memo carry this exact
                32-byte hash.
              </p>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-anywhere rounded-base border border-line bg-canvas px-3 py-2 font-mono text-xs leading-relaxed text-ink">
{termsJson}
              </pre>
            </ProofLine>
            <ProofLine label="Settlement rule">
              <div className="flex items-start gap-2 text-sm leading-relaxed text-ink">
                <ShieldCheck aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-court" />
                <p className="max-w-[68ch]">
                  A group checkout has five operations: claim the slot lock, then four payments to the venue. Stellar applies
                  all five or none. The 1-stroop lock can be claimed once, so the first group checkout to land wins the court
                  and every other group checkout rolls back with zero debits.
                </p>
              </div>
            </ProofLine>
          </dl>
        </div>
      </section>
    </div>
  );
}
