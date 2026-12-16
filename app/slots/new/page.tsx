import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { PublishForm } from '@/components/publish-form';
import { TestMoneyNote } from '@/components/ui';

export const metadata = {
  title: 'Publish a released slot',
  description: 'Release one cancelled padel court on Last Court and lock it on Stellar testnet.',
};

export const dynamic = 'force-dynamic';

export default function NewSlotPage() {
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pb-4 pt-5 md:px-8 md:pt-7">
      <Link
        href="/board"
        className="pressable inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-ink-muted hover:text-ink"
      >
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        Back to the court board
      </Link>

      <div className="mt-2 max-w-[68ch]">
        <h1 className="font-display text-[30px] leading-[1.04] tracking-[-0.01em] text-ink md:text-[40px]">
          Publish a released slot
        </h1>
        <p className="mt-2 text-base leading-relaxed text-ink-muted">
          A cancellation is a court going unused. Post it here with the time and per-player price, lock it on Stellar
          testnet, and let two groups of four compete to fill it.
        </p>
      </div>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,0.85fr)]">
        <PublishForm />

        <aside className="on-court rounded-base border-2 border-court-deep bg-court p-5 text-white md:p-6">
          <h2 className="font-display text-xl leading-tight text-white">What publishing does on-chain</h2>
          <ol className="mt-4 space-y-4">
            <li className="border-t border-white/15 pt-4 first:border-t-0 first:pt-0">
              <span className="font-mono text-xs text-ball">01</span>
              <p className="mt-1 text-sm font-bold text-white">Locks the court with 1 stroop</p>
              <p className="mt-1 text-sm leading-relaxed text-white/75">
                The claim agent posts an unconditional claimable balance of 0.0000001 test XLM payable to itself as a
                neutral referee. Only the claimant can claim it, and Last Court only co-signs a claim inside a complete
                four-player group checkout.
              </p>
            </li>
            <li className="border-t border-white/15 pt-4">
              <span className="font-mono text-xs text-ball">02</span>
              <p className="mt-1 text-sm font-bold text-white">Commits to every term in the memo</p>
              <p className="mt-1 text-sm leading-relaxed text-white/75">
                The lock memo is a SHA-256 hash of the slot ID, venue payout address, court, start time, per-player price and
                the balance ID itself. Every group checkout repeats that memo.
              </p>
            </li>
            <li className="border-t border-white/15 pt-4">
              <span className="font-mono text-xs text-ball">03</span>
              <p className="mt-1 text-sm font-bold text-white">Opens two independent group lanes</p>
              <p className="mt-1 text-sm leading-relaxed text-white/75">
                Group A and Group B each get their own fee channel, so the two checkouts never fight over a sequence number.
                You can share each lane link separately.
              </p>
            </li>
            <li className="border-t border-white/15 pt-4">
              <span className="font-mono text-xs text-ball">04</span>
              <p className="mt-1 text-sm font-bold text-white">No money moves until four players sign</p>
              <p className="mt-1 text-sm leading-relaxed text-white/75">
                Players pay the venue directly in one atomic transaction. If a group loses the race or a payment fails, the
                ledger rolls everything back.
              </p>
            </li>
          </ol>
          <div className="mt-5 border-t border-white/15 pt-4">
            <TestMoneyNote dark />
          </div>
        </aside>
      </div>

      <div className="mt-8 max-w-[75ch]">
        <p className="text-sm leading-relaxed text-ink-muted">
          Curious what a finished slot looks like?{' '}
          <Link href="/demo" className="font-semibold text-court underline decoration-court/30 underline-offset-4 hover:decoration-court">
            Run the live testnet race
          </Link>{' '}
          to see a full settlement with real transaction hashes first.
        </p>
      </div>
    </div>
  );
}
