import Link from 'next/link';

export function SiteHeader() {
  return (
    <header className="border-b border-line">
      <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-x-3 px-4 py-3 md:px-8">
        <Link href="/" className="inline-flex min-h-11 items-center gap-2" aria-label="Last Court home">
          <svg aria-hidden="true" width="32" height="32" viewBox="0 0 32 32">
            <circle
              cx="16"
              cy="16"
              r="14"
              fill="var(--color-ball)"
              stroke="var(--color-court-deep)"
              strokeWidth="2"
            />
            <path
              d="M3 10 Q18 14 13 29 M19 3 Q14 18 29 22"
              stroke="var(--color-court-deep)"
              strokeWidth="2"
              fill="none"
            />
          </svg>
          <span className="font-display text-xl leading-none">Last Court</span>
        </Link>
        <nav aria-label="Primary" className="flex items-center gap-4 text-sm font-semibold md:gap-7">
          <Link className="hidden min-h-11 items-center text-court hover:underline sm:inline-flex" href="/">
            Refill a court
          </Link>
          <Link className="inline-flex min-h-11 items-center hover:underline" href="/board">
            Court board
          </Link>
          <span className="hidden rounded-full border border-line-strong px-3 py-1.5 text-xs text-ink-muted sm:block">
            Stellar testnet
          </span>
        </nav>
      </div>
    </header>
  );
}
