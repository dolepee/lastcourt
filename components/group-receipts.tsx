'use client';

import Link from 'next/link';
import { ArrowRight, Check, RefreshCw, Trophy, Undo2 } from 'lucide-react';
import { HashLink, StatusPill, TestMoneyNote, btnPrimary, btnSecondary, panelClass } from './ui';
import { cx } from '@/lib/shared/cx';
import { formatSlotTime, formatXlm, shortAddress, shortHash } from '@/lib/shared/format';
import { stroopsToXlm } from '@/lib/shared/price';
import type { SeatState } from '@/lib/shared/slot-view';
import { SEATS_PER_GROUP, type GroupRecord, type PlayerRecord, type SlotRecord } from '@/lib/shared/types';

export type BalanceMap = Record<string, { exists: boolean; balanceXlm: string | null }>;

function cardClassFor(state: SeatState): string {
  switch (state) {
    case 'won':
      return 'border-ball-pressed bg-ball/45';
    case 'signed':
      return 'border-court/40 bg-surface';
    case 'joined':
      return 'border-line-strong bg-surface';
    case 'lost':
      return 'border-line bg-canvas';
    case 'empty':
      return 'border-dashed border-line-strong bg-court-tint/45';
  }
}

export function SeatCard({
  seat,
  player,
  state,
  isLocal,
  settled,
  balanceXlm,
}: {
  seat: number;
  player?: PlayerRecord;
  state: SeatState;
  isLocal: boolean;
  settled: boolean;
  balanceXlm?: string | null;
}) {
  const emptyLabel = settled ? 'Empty at settlement' : 'Open seat';
  return (
    <li className={cx('flex min-h-[116px] flex-col rounded-base border p-3.5', cardClassFor(state))}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-xs text-ink-muted">Seat {seat + 1}</span>
        <span className="flex items-center gap-1.5">
          {isLocal ? (
            <span className="rounded-full bg-court px-2 py-0.5 text-[11px] font-semibold leading-none text-white">You</span>
          ) : null}
          {state === 'won' ? (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
              <Check aria-hidden="true" className="h-3.5 w-3.5" />
              Paid
            </span>
          ) : state === 'signed' ? (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-ink">
              <Check aria-hidden="true" className="h-3.5 w-3.5" />
              Signed
            </span>
          ) : state === 'joined' ? (
            <span className="text-xs font-semibold text-ink-muted">Joined</span>
          ) : state === 'lost' && player ? (
            <span className="text-xs font-semibold text-ink-muted">Not charged</span>
          ) : null}
        </span>
      </div>

      <div className="mt-2 min-w-0 flex-1">
        {player ? (
          <>
            <p className={cx('truncate text-base font-bold leading-snug', state === 'lost' ? 'text-ink-muted' : 'text-ink')}>
              {player.name}
            </p>
            <p className="mt-0.5 truncate font-mono text-xs text-ink-muted" title={player.address}>
              {shortAddress(player.address, 7, 6)}
            </p>
          </>
        ) : (
          <p className={cx('text-base font-semibold', !settled ? 'text-court' : 'text-ink-muted')}>{emptyLabel}</p>
        )}
        {!player && !settled ? (
          <p className="mt-1 text-[13px] leading-snug text-ink-muted">One player, one testnet wallet, one signature.</p>
        ) : null}
      </div>

      {player && balanceXlm ? (
        <p className="tabular mt-2.5 border-t border-ink/10 pt-2 font-mono text-[11px] leading-snug text-ink-muted">
          Balance {formatXlm(balanceXlm)} test XLM
        </p>
      ) : null}
    </li>
  );
}

function BalanceDelta({
  address,
  balances,
  baselines,
}: {
  address: string;
  balances: BalanceMap;
  baselines: Record<string, string>;
}) {
  const after = balances[address]?.balanceXlm;
  const before = baselines[address];
  if (!after) return null;
  return (
    <span className="tabular block font-mono text-[11px] leading-snug text-ink-muted">
      {before ? `${formatXlm(before)} → ${formatXlm(after)} test XLM` : `Balance ${formatXlm(after)} test XLM`}
    </span>
  );
}

function RefreshBalancesButton({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="pressable inline-flex min-h-11 items-center gap-1.5 rounded-base px-2 text-[13px] font-semibold text-court hover:underline disabled:opacity-50"
    >
      <RefreshCw aria-hidden="true" className={cx('h-3.5 w-3.5', busy && 'animate-spin motion-reduce:animate-none')} />
      {busy ? 'Checking Horizon…' : 'Re-check balances'}
    </button>
  );
}

export function WinReceipt({
  slot,
  group,
  balances,
  baselines,
  localAddresses,
  onRefreshBalances,
  refreshingBalances,
}: {
  slot: SlotRecord;
  group: GroupRecord;
  balances: BalanceMap;
  baselines: Record<string, string>;
  localAddresses: Set<string>;
  onRefreshBalances: () => void;
  refreshingBalances: boolean;
}) {
  const players = [...group.players].sort((a, b) => a.seat - b.seat);
  const winnerTx = group.result?.txHash ?? slot.winningTxHash;
  const ledger = group.result?.ledger ?? slot.winningLedger;
  const potXlm = stroopsToXlm(slot.priceStroops * SEATS_PER_GROUP);
  const otherKey = group.key === 'A' ? 'B' : 'A';
  const otherGroup = slot.groups.find((g) => g.key === otherKey);
  const settledWhen = formatSlotTime(group.result?.at ?? slot.settledAt ?? slot.updatedAt);

  return (
    <section aria-labelledby="group-result-heading" className={cx(panelClass, 'overflow-hidden')}>
      <div className="bg-ball px-4 py-5 md:px-7 md:py-6">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill tone="live">
            <Trophy aria-hidden="true" className="h-3.5 w-3.5" />
            Won the court
          </StatusPill>
          <span className="font-mono text-xs text-ink/70">Settled {settledWhen.full}</span>
        </div>
        <h2 id="group-result-heading" className="mt-3 font-display text-[30px] leading-[1.02] tracking-[-0.01em] text-ink md:text-[40px]">
          Group {group.key} won the court.
        </h2>
        <p className="mt-2 max-w-[62ch] text-base font-semibold leading-relaxed text-ink/85">
          All four signed shares and the 1-stroop lock claim landed in one atomic Stellar transaction.
        </p>
      </div>

      <div className="p-4 md:p-7">
        <p className="max-w-[72ch] text-base leading-relaxed text-ink">
          {slot.venueName} received <strong className="font-bold">{potXlm} test XLM</strong> directly — four {slot.priceXlm}{' '}
          test XLM shares from the players, with no pooled account in between. The 1-stroop lock returned to the claim agent
          and is consumed, so no other group checkout can settle for {slot.court}.
        </p>

        <dl className="mt-5 grid gap-0 rounded-base border border-line sm:grid-cols-3">
          <div className="border-b border-line p-3.5 sm:border-b-0 sm:border-r">
            <dt className="text-xs font-semibold text-ink-muted">Winning transaction</dt>
            <dd className="mt-1.5">
              {winnerTx ? <HashLink hash={winnerTx} label={shortHash(winnerTx, 10, 8)} /> : <span className="text-sm text-ink-muted">—</span>}
            </dd>
          </div>
          <div className="border-b border-line p-3.5 sm:border-b-0 sm:border-r">
            <dt className="text-xs font-semibold text-ink-muted">Ledger</dt>
            <dd className="tabular mt-1.5 font-mono text-sm text-ink">
              {typeof ledger === 'number' && ledger > 0 ? ledger.toLocaleString('en-US') : 'Confirmed on testnet'}
            </dd>
          </div>
          <div className="p-3.5">
            <dt className="text-xs font-semibold text-ink-muted">Slot lock</dt>
            <dd className="mt-1.5 text-sm font-semibold text-success">Consumed · single use</dd>
          </div>
        </dl>

        <div className="mt-6">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
            <div>
              <h3 className="text-base font-bold text-ink">What each player paid</h3>
              <p className="mt-0.5 text-[13px] text-ink-muted">
                Every share went straight from the player&apos;s account to the venue. No pooled funds in between.
              </p>
            </div>
            <RefreshBalancesButton onClick={onRefreshBalances} busy={refreshingBalances} />
          </div>

          <ul className="mt-3 divide-y divide-line border-y border-line">
            {players.map((player) => (
              <li key={player.seat} className="flex items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border border-line-strong bg-canvas font-mono text-xs">
                    {player.seat + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-ink">{player.name}</span>
                      {localAddresses.has(player.address) ? (
                        <span className="rounded-full bg-court px-2 py-0.5 text-[11px] font-semibold leading-none text-white">You</span>
                      ) : null}
                    </div>
                    <span className="block truncate font-mono text-xs text-ink-muted" title={player.address}>
                      {shortAddress(player.address, 8, 6)}
                    </span>
                    <BalanceDelta address={player.address} balances={balances} baselines={baselines} />
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <span className="tabular block text-sm font-bold text-ink">−{slot.priceXlm} test XLM</span>
                  <span className="block text-[11px] text-ink-muted">Paid share</span>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs leading-relaxed text-ink-muted">
            Balances are read live from Stellar testnet Horizon. Before → after uses the snapshot taken while this checkout was
            collecting signatures. Free test XLM — worth nothing.
          </p>
        </div>

        {slot.notes ? (
          <p className="mt-5 border-t border-line pt-4 text-sm leading-relaxed text-ink-muted">
            <span className="font-semibold text-ink">From {slot.venueName}:</span> {slot.notes}
          </p>
        ) : null}

        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <Link href="/board" className={btnPrimary}>
            Back to the court board
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
          <Link href={`/slots/${slot.id}`} className={btnSecondary}>
            Court receipt & terms
          </Link>
          {otherGroup ? (
            <Link href={`/slots/${slot.id}/g/${otherGroup.key}`} className={btnSecondary}>
              See Group {otherGroup.key}&apos;s 0-charge receipt
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export function LostReceipt({
  slot,
  group,
  balances,
  baselines,
  localAddresses,
  onRefreshBalances,
  refreshingBalances,
}: {
  slot: SlotRecord;
  group: GroupRecord;
  balances: BalanceMap;
  baselines: Record<string, string>;
  localAddresses: Set<string>;
  onRefreshBalances: () => void;
  refreshingBalances: boolean;
}) {
  const players = [...group.players].sort((a, b) => a.seat - b.seat);
  const winnerKey = slot.winnerGroupKey;
  const otherKey = group.key === 'A' ? 'B' : 'A';
  const winnerGroup = winnerKey ? slot.groups.find((g) => g.key === winnerKey) : slot.groups.find((g) => g.key === otherKey);
  const reason = group.result?.reason;
  const slotTaken = reason === 'slot_taken';
  const settledWhen = formatSlotTime(group.result?.at ?? slot.settledAt ?? slot.updatedAt);
  const signedCount = Object.keys(group.attempt?.signatures ?? {}).length;

  let headline: string;
  let explanation: string;
  if (slotTaken) {
    headline = `Group ${winnerKey ?? otherKey} took the court first.`;
    explanation = `Both groups signed complete checkouts. Group ${winnerKey ?? otherKey}'s transaction landed first and consumed the 1-stroop slot lock, so Stellar rejected Group ${group.key}'s checkout as a single unit (op_does_not_exist). All four payments rolled back together.`;
  } else {
    headline = `Group ${winnerKey ?? otherKey} took the court before Group ${group.key} checked out.`;
    if (players.length < SEATS_PER_GROUP) {
      explanation = `Group ${group.key} had ${players.length} of ${SEATS_PER_GROUP} seats filled when the slot settled, so no checkout was ever built or sent. Nobody in Group ${group.key} was charged.`;
    } else if (signedCount > 0 && signedCount < SEATS_PER_GROUP) {
      explanation = `Group ${group.key} had ${signedCount} of ${SEATS_PER_GROUP} signatures when the slot settled. The fourth signature never arrived, so the checkout never left the browser. Nobody in Group ${group.key} was charged.`;
    } else {
      explanation = `Group ${group.key}'s signed checkout did not land before the slot settled. Stellar never applied it, so every payment was left untouched. Nobody in Group ${group.key} was charged.`;
    }
  }

  return (
    <section aria-labelledby="group-result-heading" className={cx(panelClass, 'overflow-hidden')}>
      <div className="border-b border-line bg-court-tint px-4 py-5 md:px-7 md:py-6">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill tone="muted">Missed the court · 0 charged</StatusPill>
          <span className="font-mono text-xs text-ink-muted">Settled {settledWhen.full}</span>
        </div>
        <h2 id="group-result-heading" className="mt-3 font-display text-[28px] leading-[1.04] tracking-[-0.01em] text-ink md:text-[36px]">
          {headline}
        </h2>
        <p className="mt-2 max-w-[62ch] text-base font-semibold leading-relaxed text-ink/85">
          Group {group.key} was charged nothing, and there is no refund to claim.
        </p>
      </div>

      <div className="p-4 md:p-7">
        <div className="flex flex-col gap-4 rounded-base border-2 border-court bg-surface p-4 sm:flex-row sm:items-center sm:justify-between md:p-5">
          <div>
            <div className="tabular font-display text-[42px] leading-none tracking-[-0.02em] text-ink md:text-[52px]">
              0 <span className="font-sans text-base font-semibold tracking-normal">test XLM charged</span>
            </div>
            <p className="mt-2 max-w-[56ch] text-sm leading-relaxed text-ink-muted">{explanation}</p>
          </div>
          <Undo2 aria-hidden="true" className="hidden h-10 w-10 shrink-0 text-court sm:block" />
        </div>

        <div className="mt-6">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
            <div>
              <h3 className="text-base font-bold text-ink">What each player paid</h3>
              <p className="mt-0.5 text-[13px] text-ink-muted">
                {slotTaken
                  ? 'The rejected transaction was atomic: none of these four payments was applied.'
                  : 'No checkout from this group was applied by Stellar testnet.'}
              </p>
            </div>
            <RefreshBalancesButton onClick={onRefreshBalances} busy={refreshingBalances} />
          </div>

          {players.length > 0 ? (
            <ul className="mt-3 divide-y divide-line border-y border-line">
              {players.map((player) => (
                <li key={player.seat} className="flex items-center justify-between gap-3 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-sm border border-line-strong bg-canvas font-mono text-xs">
                      {player.seat + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-bold text-ink">{player.name}</span>
                        {localAddresses.has(player.address) ? (
                          <span className="rounded-full bg-court px-2 py-0.5 text-[11px] font-semibold leading-none text-white">You</span>
                        ) : null}
                      </div>
                      <span className="block truncate font-mono text-xs text-ink-muted" title={player.address}>
                        {shortAddress(player.address, 8, 6)}
                      </span>
                      <BalanceDelta address={player.address} balances={balances} baselines={baselines} />
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="tabular block text-sm font-bold text-ink">0 test XLM</span>
                    <span className="block text-[11px] text-ink-muted">Not charged</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 rounded-base border border-line bg-canvas p-4 text-sm text-ink-muted">
              Nobody had joined Group {group.key} when {slot.court} settled.
            </p>
          )}
          <p className="mt-2 text-xs leading-relaxed text-ink-muted">
            Balances are read live from Stellar testnet Horizon. Before → after uses the snapshot taken while this slot was
            open. Free test XLM — worth nothing.
          </p>
        </div>

        <dl className="mt-6 rounded-base border border-line">
          {slotTaken && group.result?.txHash ? (
            <div className="flex flex-col gap-1 border-b border-line px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <dt className="text-[13px] font-semibold text-ink-muted">Rejected checkout transaction</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <HashLink
                  hash={group.result.txHash}
                  label={shortHash(group.result.txHash, 10, 8)}
                />
                <span className="rounded-sm border border-line-strong bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
                  {group.result.errorCode ?? 'op_does_not_exist'}
                </span>
              </dd>
            </div>
          ) : null}
          {slot.winningTxHash ? (
            <div className="flex flex-col gap-1 border-b border-line px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <dt className="text-[13px] font-semibold text-ink-muted">
                Winning transaction{winnerGroup ? ` · Group ${winnerGroup.key}` : ''}
              </dt>
              <dd>
                <HashLink hash={slot.winningTxHash} label={shortHash(slot.winningTxHash, 10, 8)} />
              </dd>
            </div>
          ) : null}
          <div className="flex flex-col gap-1 border-b border-line px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <dt className="text-[13px] font-semibold text-ink-muted">Venue payout on the winning checkout</dt>
            <dd className="text-sm font-semibold text-ink">
              {stroopsToXlm(slot.priceStroops * SEATS_PER_GROUP)} test XLM to{' '}
              <HashLink hash={slot.venue} kind="account" label={shortAddress(slot.venue, 7, 6)} />
            </dd>
          </div>
          <div className="flex flex-col gap-1 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
            <dt className="text-[13px] font-semibold text-ink-muted">Slot lock</dt>
            <dd className="text-sm text-ink">Consumed by the winning checkout · single use</dd>
          </div>
        </dl>

        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <Link href="/board" className={btnPrimary}>
            Back to the court board
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </Link>
          <Link href={`/slots/${slot.id}`} className={btnSecondary}>
            Court receipt & terms
          </Link>
          {winnerKey ? (
            <Link href={`/slots/${slot.id}/g/${winnerKey}`} className={btnSecondary}>
              See Group {winnerKey}&apos;s winning receipt
            </Link>
          ) : null}
        </div>
        <div className="mt-4 border-t border-line pt-3">
          <TestMoneyNote />
        </div>
      </div>
    </section>
  );
}
