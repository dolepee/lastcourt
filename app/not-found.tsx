import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { btnPrimary, btnSecondary } from '@/components/ui';

export default function NotFound() {
  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col items-start px-4 py-14 md:px-8 md:py-20">
      <span className="font-mono text-xs font-medium text-court">404 · court not found</span>
      <h1 className="mt-2 font-display text-[34px] leading-[1.04] tracking-[-0.01em] text-ink md:text-[44px]">
        That court isn&apos;t on the board.
      </h1>
      <p className="mt-3 max-w-[54ch] text-base leading-relaxed text-ink-muted">
        The slot or group lane you followed may have been mistyped, or the link is incomplete. The board lists every open
        and settled court on Stellar testnet.
      </p>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Link href="/" className={btnPrimary}>
          Back to the court board
          <ArrowRight aria-hidden="true" className="h-4 w-4" />
        </Link>
        <Link href="/demo" className={btnSecondary}>
          See a live race
        </Link>
      </div>
    </div>
  );
}
