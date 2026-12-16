import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { DemoRunner, type DemoSummary } from '@/components/demo-runner';
import { listSlots } from '@/lib/server/slots';
import type { SlotRecord } from '@/lib/shared/types';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Live race demo',
  description:
    'Run two fully signed groups of four against each other on Stellar testnet. One wins the court; the other rolls back and pays 0.',
};

function toSummary(slot: SlotRecord): DemoSummary {
  const winnerKey = slot.winnerGroupKey ?? 'A';
  const loserKey = winnerKey === 'A' ? 'B' : 'A';
  const winner = slot.groups.find((g) => g.key === winnerKey);
  const loser = slot.groups.find((g) => g.key === loserKey);
  return {
    id: slot.id,
    court: slot.court,
    venueName: slot.venueName,
    priceXlm: slot.priceXlm,
    winnerGroupKey: winnerKey,
    winnerTxHash: winner?.result?.txHash ?? slot.winningTxHash,
    winnerLedger: winner?.result?.ledger ?? slot.winningLedger,
    loserGroupKey: loserKey,
    loserTxHash: loser?.result?.txHash,
    loserErrorCode: loser?.result?.errorCode ?? (loser?.result?.reason === 'slot_taken' ? 'op_does_not_exist' : undefined),
    loserCharged: loser?.status === 'lost' ? '0' : null,
    settledAt: slot.settledAt ?? slot.updatedAt,
    winnerPlayers: (winner?.players ?? []).sort((a, b) => a.seat - b.seat).map((p) => p.name),
    loserPlayers: (loser?.players ?? []).sort((a, b) => a.seat - b.seat).map((p) => p.name),
  };
}

export default async function DemoPage() {
  const allSlots = await listSlots(48);
  const demoSlots = allSlots.filter((s) => s.demo && s.status === 'settled');
  const initialRecent = demoSlots.slice(0, 6).map(toSummary);
  const latest = initialRecent[0];

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pb-4 pt-5 md:px-8 md:pt-7">
      <Link
        href="/board"
        className="pressable inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-ink-muted hover:text-ink"
      >
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        Back to the court board
      </Link>

      <div className="mt-2 max-w-[70ch]">
        <h1 className="font-display text-[30px] leading-[1.04] tracking-[-0.01em] text-ink md:text-[40px]">
          One court. Two signed groups. Both sent at once.
        </h1>
        <p className="mt-2 text-base leading-relaxed text-ink-muted">
          This runs the real Last Court flow on Stellar testnet with no shortcuts: a fresh slot lock, two groups of four
          with their own wallets, eight player signatures, then both atomic checkouts submitted at the same instant. One
          takes the court. The other rolls back as a whole and every player in it pays 0.
        </p>
      </div>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <DemoRunner initialRecent={initialRecent} initialLatest={latest ?? null} />

        <aside className="space-y-4">
          <section className="on-court rounded-base border-2 border-court-deep bg-court p-5 text-white md:p-6">
            <h2 className="font-display text-xl leading-tight text-white">What happens when you press run</h2>
            <ol className="mt-4 space-y-4">
              <li className="border-t border-white/15 pt-4 first:border-t-0 first:pt-0">
                <span className="font-mono text-xs text-ball">01</span>
                <p className="mt-1 text-sm font-bold text-white">A fresh slot is locked on-chain</p>
                <p className="mt-1 text-sm leading-relaxed text-white/75">
                  Harbour Padel Club releases Court 2 at 12 test XLM per player. The lock is a 1-stroop claimable balance
                  whose memo commits to the SHA-256 of every term.
                </p>
              </li>
              <li className="border-t border-white/15 pt-4">
                <span className="font-mono text-xs text-ball">02</span>
                <p className="mt-1 text-sm font-bold text-white">Eight players take eight seats</p>
                <p className="mt-1 text-sm leading-relaxed text-white/75">
                  Group A (Ada, Bode, Chidi, Dayo) and Group B (Efe, Femi, Gozie, Hauwa) each fill four seats. Every seat
                  has its own Stellar testnet key and address.
                </p>
              </li>
              <li className="border-t border-white/15 pt-4">
                <span className="font-mono text-xs text-ball">03</span>
                <p className="mt-1 text-sm font-bold text-white">Each player signs once</p>
                <p className="mt-1 text-sm leading-relaxed text-white/75">
                  Each group gets one transaction: claim the slot lock, then four direct payments to the venue. The server
                  verifies every seat&apos;s signature against the unsigned transaction hash before adding anything.
                </p>
              </li>
              <li className="border-t border-white/15 pt-4">
                <span className="font-mono text-xs text-ball">04</span>
                <p className="mt-1 text-sm font-bold text-white">The ledger picks the winner</p>
                <p className="mt-1 text-sm leading-relaxed text-white/75">
                  Both fully signed transactions hit Stellar testnet together. The first to claim the lock wins for its
                  four players. The second fails with <span className="font-mono text-xs">op_does_not_exist</span> and
                  applies none of its payments.
                </p>
              </li>
            </ol>
            <div className="mt-5 border-t border-white/15 pt-4">
              <p className="text-xs leading-relaxed text-white/75">
                Free test XLM on Stellar testnet — worth nothing. The same browser script is in{' '}
                <span className="font-mono">scripts/e2e-local.mjs</span> for local runs.
              </p>
            </div>
          </section>

          <section className="rounded-base border border-line bg-surface p-5">
            <h2 className="text-base font-bold text-ink">Only one rule decides it</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              The 1-stroop claimable balance has exactly one claimant and can be claimed once. Because Stellar applies every
              operation in a transaction or none of them, whoever claims the lock must also pay all four shares — and
              whoever arrives second moves nothing at all.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
