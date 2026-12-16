import Link from 'next/link';
import { ArrowRight, Trophy } from 'lucide-react';
import { CourtDiagram } from './court-diagram';
import { HashLink, LockProof, StatusPill, TestMoneyNote } from './ui';
import { cx } from '@/lib/shared/cx';
import { formatSlotTime, shortHash } from '@/lib/shared/format';
import { stroopsToXlm } from '@/lib/shared/price';
import { groupSeatStates } from '@/lib/shared/slot-view';
import { GROUP_KEYS, SEATS_PER_GROUP, groupStatusLabel, type SlotRecord } from '@/lib/shared/types';

export interface BoardAction {
  href: string;
  label: string;
}

interface MatchBoardProps {
  slot: SlotRecord;
  primary?: BoardAction;
  secondary?: BoardAction;
  /** When provided, lane rows link to `${laneHrefBase}/${key}`. */
  laneHrefBase?: string;
  titleAs?: 'h1' | 'h2';
  className?: string;
}

function LaneDot({ state }: { state: string }) {
  if (state === 'empty') {
    return <span aria-hidden="true" className="block h-2 w-2 rounded-full border border-white/50 border-dashed" />;
  }
  if (state === 'joined') {
    return <span aria-hidden="true" className="block h-2 w-2 rounded-full bg-white" />;
  }
  if (state === 'signed' || state === 'won') {
    return <span aria-hidden="true" className="block h-2 w-2 rounded-full bg-ball" />;
  }
  return <span aria-hidden="true" className="block h-2 w-2 rounded-full bg-white/25" />;
}

export function MatchBoard({ slot, primary, secondary, laneHrefBase, titleAs = 'h2', className }: MatchBoardProps) {
  const when = formatSlotTime(slot.startsAt);
  const isOpen = slot.status === 'open';
  const potXlm = stroopsToXlm(slot.priceStroops * SEATS_PER_GROUP);
  const Heading = titleAs;

  return (
    <section
      aria-label={`Released court: ${slot.court} at ${slot.venueName}`}
      className={cx('on-court overflow-hidden rounded-base border-2 border-court-deep bg-court text-surface', className)}
    >
      <div className="grid lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        {/* Slot facts come first on phones, the court diagram leads on desktop. */}
        <div className="order-1 flex flex-col p-5 md:p-8 lg:order-2 lg:border-l lg:border-white/15">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <StatusPill tone={isOpen ? 'onCourtLive' : 'onCourt'}>
              {isOpen ? (
                <>
                  <span aria-hidden="true" className="block h-1.5 w-1.5 rounded-full bg-ink" />
                  Open · groups racing
                </>
              ) : (
                <>
                  <Trophy aria-hidden="true" className="h-3.5 w-3.5" />
                  Settled on Stellar
                </>
              )}
            </StatusPill>
            <span className="font-mono text-xs text-white/60">Slot {slot.id}</span>
          </div>

          <div className="mt-5">
            <p className="text-base font-semibold leading-snug text-white/85">{slot.venueName}</p>
            <Heading className="mt-1 font-display text-[38px] leading-[1.02] tracking-[-0.01em] text-white md:text-[48px]">
              {slot.court}
            </Heading>
            <p className="tabular mt-2 font-display text-xl leading-tight text-white md:text-2xl">
              {when.date} <span className="text-white/60">·</span> {when.time}
            </p>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-4 border-y border-white/15 py-4">
            <div>
              <div className="text-xs font-semibold text-white/65">Per player</div>
              <div className="tabular mt-1.5 font-display text-2xl leading-none text-white md:text-[28px]">
                {slot.priceXlm}{' '}
                <span className="font-sans text-sm font-semibold tracking-normal">test XLM</span>
              </div>
              <div className="mt-1.5 text-xs text-white/65">Paid straight to the venue</div>
            </div>
            <div className="border-l border-white/15 pl-4">
              <div className="text-xs font-semibold text-white/65">{isOpen ? 'Venue gets on a win' : 'Venue received on the win'}</div>
              <div className="tabular mt-1.5 font-display text-2xl leading-none text-white md:text-[28px]">
                {potXlm}{' '}
                <span className="font-sans text-sm font-semibold tracking-normal">test XLM</span>
              </div>
              <div className="mt-1.5 font-mono text-[11px] leading-snug text-white/65">4 direct player shares</div>
            </div>
          </div>
          <TestMoneyNote dark className="mt-3" />

          <div className="mt-5 space-y-2">
            {GROUP_KEYS.map((key) => {
              const group = slot.groups.find((g) => g.key === key);
              const states = groupSeatStates(group, slot.status);
              const href = laneHrefBase && group ? `${laneHrefBase}/${key}` : undefined;
              const rowClass =
                'flex min-h-11 items-center justify-between gap-3 rounded-base border border-white/15 bg-white/[0.07] px-3 py-2.5';
              const body = (
                <>
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="font-display text-sm leading-none text-white">Group {key}</span>
                    <span className="flex items-center gap-1.5" aria-hidden="true">
                      {states.map((state, i) => (
                        <LaneDot key={i} state={state} />
                      ))}
                    </span>
                  </span>
                  <span className="flex items-center gap-2 text-right text-xs font-semibold text-white/85">
                    <span>{group ? groupStatusLabel(group) : 'Lane not opened yet'}</span>
                    {href ? <ArrowRight aria-hidden="true" className="h-4 w-4 shrink-0 text-ball" /> : null}
                  </span>
                </>
              );
              return href ? (
                <Link key={key} href={href} className={cx(rowClass, 'pressable hover:border-white/40 hover:bg-white/[0.11]')}>
                  {body}
                </Link>
              ) : (
                <div key={key} className={rowClass}>
                  {body}
                </div>
              );
            })}
          </div>

          {primary || secondary ? (
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              {primary ? (
                <Link
                  href={primary.href}
                  className="pressable inline-flex min-h-12 items-center justify-center gap-2 rounded-base bg-ball px-5 py-3 text-sm font-semibold text-ink hover:bg-ball-pressed active:bg-ball-pressed"
                >
                  {primary.label}
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
              ) : null}
              {secondary ? (
                <Link
                  href={secondary.href}
                  className="pressable inline-flex min-h-12 items-center justify-center gap-2 rounded-base border border-white/35 px-4 py-3 text-sm font-semibold text-white hover:border-white hover:bg-white/10"
                >
                  {secondary.label}
                </Link>
              ) : null}
            </div>
          ) : null}

          <div className="mt-6 flex flex-col gap-2 border-t border-white/15 pt-4 lg:mt-auto">
            {!isOpen && slot.winningTxHash ? (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-white/75">
                <Trophy aria-hidden="true" className="h-3.5 w-3.5 text-ball" />
                <span>
                  {slot.winnerGroupKey ? `Group ${slot.winnerGroupKey}` : 'Winning group'} won
                  {typeof slot.winningLedger === 'number' ? ` in ledger ${slot.winningLedger.toLocaleString('en-US')}` : ''}
                </span>
                <HashLink hash={slot.winningTxHash} dark label={shortHash(slot.winningTxHash, 8, 6)} />
              </span>
            ) : null}
            <LockProof txHash={slot.lockTxHash} ledger={slot.lockLedger} dark />
          </div>
        </div>

        <div className="order-2 flex flex-col justify-center p-4 md:p-7 lg:order-1 lg:py-8">
          <CourtDiagram slot={slot} title={`${slot.court} at ${slot.venueName}`} />
        </div>
      </div>
    </section>
  );
}
