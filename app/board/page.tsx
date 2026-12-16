import Link from 'next/link';
import { ArrowRight, Play, ReceiptText } from 'lucide-react';
import { MatchBoard, type BoardAction } from '@/components/match-board';
import { CourtDiagram } from '@/components/court-diagram';
import { HashLink, StatusPill, btnSecondary, panelClass } from '@/components/ui';
import { getSlot, listSlots } from '@/lib/server/slots';
import { formatSlotTime, shortHash } from '@/lib/shared/format';
import { pickFeaturedSlot, pickNextLane } from '@/lib/shared/slot-view';
import { SEATS_PER_GROUP, groupStatusLabel, type SlotRecord } from '@/lib/shared/types';
import { cx } from '@/lib/shared/cx';

export const dynamic = 'force-dynamic';

const STEPS = [
  {
    n: '01',
    title: 'The venue releases the slot',
    body: 'A club posts a cancelled court, its start time and the per-player price. A 1-stroop claimable balance locks the slot, and the lock memo commits to a hash of every term.',
  },
  {
    n: '02',
    title: 'Two groups assemble',
    body: 'Each group lane holds four seats. Every player joins with their own testnet wallet, so no captain has to front the money for the court.',
  },
  {
    n: '03',
    title: 'Each group builds one atomic checkout',
    body: 'One Stellar transaction claims the slot lock and carries all four payments straight to the venue. Each player signs once; time bounds keep those signatures short-lived.',
  },
  {
    n: '04',
    title: 'One group wins. The other pays 0.',
    body: 'Stellar applies all five operations or none. If the other group already claimed the lock, the entire checkout rolls back and no player in the losing group is debited.',
  },
];

function laneStatesLine(slot: SlotRecord, key: 'A' | 'B'): string {
  const group = slot.groups.find((g) => g.key === key);
  return group ? groupStatusLabel(group) : 'Lane not open yet';
}

function OpenSlotRow({ slot }: { slot: SlotRecord }) {
  const when = formatSlotTime(slot.startsAt);
  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="font-bold text-ink">{slot.court}</span>
            <span className="text-sm text-ink-muted">· {slot.venueName}</span>
            {slot.demo ? <StatusPill tone="neutral">Scripted race</StatusPill> : null}
          </div>
          <p className="tabular mt-1 text-sm text-ink-muted">
            {when.date} · {when.time} <span className="text-line-strong">|</span> {slot.priceXlm} test XLM per player
            <span className="text-line-strong"> | </span>
            A: {laneStatesLine(slot, 'A')} · B: {laneStatesLine(slot, 'B')}
          </p>
        </div>
        <Link
          href={`/slots/${slot.id}`}
          className="pressable inline-flex min-h-11 shrink-0 items-center gap-1.5 self-start rounded-base px-2 text-sm font-semibold text-court hover:underline sm:self-auto"
        >
          Open court
          <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </Link>
      </div>
    </li>
  );
}

function SettledRow({ slot }: { slot: SlotRecord }) {
  const when = formatSlotTime(slot.startsAt);
  const winner = slot.winnerGroupKey ? slot.groups.find((g) => g.key === slot.winnerGroupKey) : undefined;
  const loserKey = slot.winnerGroupKey === 'A' ? 'B' : 'A';
  const loser = slot.groups.find((g) => g.key === loserKey);

  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="font-bold text-ink">{slot.court}</span>
            <span className="text-sm text-ink-muted">· {slot.venueName}</span>
            {slot.demo ? <StatusPill tone="neutral">Scripted race</StatusPill> : null}
          </div>
          <p className="tabular mt-1 text-sm text-ink-muted">
            {when.date} · {when.time} <span className="text-line-strong">|</span> {slot.priceXlm} test XLM per player
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            {winner && slot.winnerGroupKey ? (
              <span className="inline-flex items-center gap-1.5 font-semibold text-success">
                <span aria-hidden="true" className="block h-2 w-2 rounded-full bg-success" />
                Group {slot.winnerGroupKey} won the court
              </span>
            ) : (
              <span className="font-semibold text-ink">Court settled</span>
            )}
            {loser ? (
              <span className="text-ink-muted">Group {loserKey}: {loser.status === 'lost' ? '0 test XLM charged' : groupStatusLabel(loser)}</span>
            ) : null}
          </div>
        </div>
        <div className="flex flex-col gap-1 text-sm lg:items-end">
          {slot.winningTxHash ? (
            <span className="inline-flex flex-wrap items-center gap-1.5 text-ink-muted">
              Winning tx <HashLink hash={slot.winningTxHash} label={shortHash(slot.winningTxHash, 8, 6)} />
            </span>
          ) : null}
          <Link
            href={`/slots/${slot.id}`}
            className="pressable inline-flex min-h-11 items-center gap-1.5 self-start rounded-base px-1 text-sm font-semibold text-court hover:underline lg:self-auto"
          >
            <ReceiptText aria-hidden="true" className="h-4 w-4" />
            View receipt
          </Link>
        </div>
      </div>
    </li>
  );
}

export default async function HomePage() {
  const allSlots = await listSlots(36);
  const featuredCandidate = pickFeaturedSlot(allSlots);
  let featured: SlotRecord | undefined;
  if (featuredCandidate) {
    try {
      featured = await getSlot(featuredCandidate.id, { recover: true });
    } catch {
      featured = featuredCandidate;
    }
  }

  const openSlots = allSlots.filter((s) => s.status === 'open' && s.id !== featured?.id);
  const settledSlots = allSlots
    .filter((s) => s.status === 'settled')
    .sort((a, b) => Date.parse(b.settledAt ?? b.updatedAt) - Date.parse(a.settledAt ?? a.updatedAt));

  let primary: BoardAction | undefined;
  let secondary: BoardAction | undefined;
  if (featured) {
    const lane = pickNextLane(featured);
    const slotHref = `/slots/${featured.id}`;
    if (lane) {
      const hasSpace = lane.players.length < SEATS_PER_GROUP;
      primary = {
        href: `/slots/${featured.id}/g/${lane.key}`,
        label: hasSpace ? `Take a seat in Group ${lane.key}` : `Finish Group ${lane.key} checkout`,
      };
      secondary = { href: slotHref, label: 'See court terms & both lanes' };
    } else {
      primary = { href: slotHref, label: 'Open court board' };
    }
  }

  const settledCount = settledSlots.length;
  const openCount = (featured ? 1 : 0) + openSlots.length;

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pb-4 pt-5 md:px-8 md:pt-7">
      {/* Opening: the board itself, not a marketing hero. */}
      <section id="board" aria-label="Court board" className="scroll-mt-4">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h1 className="font-display text-[22px] leading-tight text-ink md:text-[26px]">Released court board</h1>
          <p className="max-w-[62ch] text-sm leading-relaxed text-ink-muted">
            One cancelled padel court. Two groups of four. Each group signs one atomic Stellar checkout — the ledger determines who
            takes the court. Click order gives no priority.
          </p>
        </div>

        {featured ? (
          <MatchBoard
            slot={featured}
            primary={primary}
            secondary={secondary}
            laneHrefBase={`/slots/${featured.id}/g`}
            titleAs="h2"
          />
        ) : (
          <section
            aria-label="No released court currently open"
            className="on-court overflow-hidden rounded-base border-2 border-court-deep bg-court text-surface"
          >
            <div className="grid lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
              <div className="order-1 flex flex-col p-5 md:p-8 lg:order-2 lg:border-l lg:border-white/15">
                <div>
                  <StatusPill tone="onCourt">Board is clear</StatusPill>
                </div>
                <h2 className="mt-5 max-w-[15ch] font-display text-[34px] leading-[1.02] tracking-[-0.01em] text-white md:text-[44px]">
                  No court released right now
                </h2>
                <p className="mt-4 max-w-[48ch] text-base leading-relaxed text-white/80">
                  When a club has a cancellation, it publishes the court here and locks the slot on Stellar testnet. Two
                  groups of four can then assemble and race to fill it.
                </p>
                <p className="mt-3 text-xs text-white/70">Every amount is free test XLM on Stellar testnet — worth nothing.</p>
                <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                  <Link
                    href="/slots/new"
                    className="pressable inline-flex min-h-12 items-center justify-center gap-2 rounded-base bg-ball px-5 py-3 text-sm font-semibold text-ink hover:bg-ball-pressed active:bg-ball-pressed"
                  >
                    Publish a released slot
                    <ArrowRight aria-hidden="true" className="h-4 w-4" />
                  </Link>
                  <Link
                    href="/demo"
                    className="pressable inline-flex min-h-12 items-center justify-center gap-2 rounded-base border border-white/35 px-4 py-3 text-sm font-semibold text-white hover:border-white hover:bg-white/10"
                  >
                    <Play aria-hidden="true" className="h-4 w-4" />
                    Run a live testnet race
                  </Link>
                </div>
                {settledCount > 0 ? (
                  <p className="mt-5 text-sm text-white/70">
                    {settledCount} settled {settledCount === 1 ? 'receipt is' : 'receipts are'} on the board below — each one
                    shows a winner and a zero-debit loser.
                  </p>
                ) : null}
              </div>
              <div className="order-2 flex flex-col justify-center p-4 md:p-7 lg:order-1 lg:py-8">
                <CourtDiagram slot={{ groups: [], status: 'open' }} title="Empty court with eight open seats" />
              </div>
            </div>
          </section>
        )}
      </section>

      {openSlots.length > 0 ? (
        <section aria-labelledby="also-open" className="mt-8">
          <div className="flex items-baseline justify-between gap-4">
            <h2 id="also-open" className="font-display text-xl leading-tight text-ink md:text-2xl">
              Also open on the board
            </h2>
            <span className="font-mono text-xs text-ink-muted">
              {openCount} open {openCount === 1 ? 'court' : 'courts'}
            </span>
          </div>
          <ul className="mt-3 divide-y divide-line border-y border-line">
            {openSlots.map((slot) => (
              <OpenSlotRow key={slot.id} slot={slot} />
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="how" className="mt-12 md:mt-16">
        <div className="max-w-[66ch]">
          <h2 id="how" className="font-display text-2xl leading-tight text-ink md:text-[32px]">
            How one released court settles
          </h2>
          <p className="mt-2 text-base leading-relaxed text-ink-muted">
            No captain&apos;s deposit, no refund queue, no contract to audit. Last Court composes native Stellar Classic
            primitives so the race is decided by the ledger itself.
          </p>
        </div>
        <ol className="mt-6 grid border-y border-line md:grid-cols-4">
          {STEPS.map((step, i) => (
            <li
              key={step.n}
              className={cx(
                'border-line py-5 md:py-6',
                i > 0 && 'border-t md:border-l md:border-t-0 md:pl-5',
                i < STEPS.length - 1 && 'md:pr-5',
                i === 0 && 'md:pr-5',
              )}
            >
              <span className="tabular font-mono text-xs font-medium text-court">{step.n}</span>
              <h3 className="mt-2 text-base font-bold leading-snug text-ink">{step.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">{step.body}</p>
            </li>
          ))}
        </ol>
        <p className="mt-4 max-w-[75ch] text-sm leading-relaxed text-ink-muted">
          Under the hood: a claimable balance with one claimant, a 32-byte hash memo committing to the slot terms, a
          dedicated fee channel per group, and a 20-minute signing window. The venue&apos;s payout account never signs a
          group transaction.
        </p>
      </section>

      <section aria-labelledby="race" className="mt-12 md:mt-16">
        <div className={cx(panelClass, 'border-l-4 border-l-court p-5 md:p-7')}>
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-[64ch]">
              <h2 id="race" className="font-display text-xl leading-tight text-ink md:text-2xl">
                Watch the race before you join one
              </h2>
              <p className="mt-2 text-base leading-relaxed text-ink-muted">
                Run two fully signed groups against each other on Stellar testnet right now. Both checkout transactions hit
                the network at the same instant; one wins the court and the other rolls back with every player untouched.
                Both receipts stay on the board.
              </p>
            </div>
            <div className="flex shrink-0 flex-col gap-2 sm:flex-row lg:flex-col">
              <Link href="/demo" className={cx(btnSecondary, 'border-ink')}>
                <Play aria-hidden="true" className="h-4 w-4" />
                Open the live race demo
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section aria-labelledby="receipts" className="mt-12 md:mt-16">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="receipts" className="font-display text-2xl leading-tight text-ink md:text-[32px]">
            Settled on Stellar testnet
          </h2>
          {settledCount > 0 ? (
            <span className="font-mono text-xs text-ink-muted">
              {settledCount} settled {settledCount === 1 ? 'court' : 'courts'}
            </span>
          ) : null}
        </div>
        {settledCount > 0 ? (
          <ul className="mt-4 divide-y divide-line border-y border-line">
            {settledSlots.slice(0, 8).map((slot) => (
              <SettledRow key={slot.id} slot={slot} />
            ))}
          </ul>
        ) : (
          <div className={cx(panelClass, 'mt-4 p-5 md:p-6')}>
            <p className="max-w-[68ch] text-base leading-relaxed text-ink-muted">
              No court has settled yet. Settled receipts appear here with both groups&apos; outcomes: the winning
              transaction, the venue&apos;s four direct shares, and the losing group&apos;s 0 test XLM charge.
            </p>
            <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
              <Link href="/demo" className="pressable inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-court underline decoration-court/30 underline-offset-4 hover:decoration-court">
                Run the first live race
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
              <Link href="/slots/new" className="pressable inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-court underline decoration-court/30 underline-offset-4 hover:decoration-court">
                Publish a released slot
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </div>
          </div>
        )}
      </section>

    </div>
  );
}
