import Link from 'next/link';

const navLink =
  'pressable inline-flex min-h-11 items-center px-2 text-sm font-semibold text-ink-muted hover:text-ink';

export function SiteHeader() {
  return (
    <header className="border-b border-line bg-canvas">
      <div className="mx-auto flex w-full max-w-[1200px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2 md:px-8">
        <Link href="/" className="group inline-flex min-h-11 items-center gap-2.5" aria-label="Last Court home">
          <span aria-hidden="true" className="block h-3.5 w-3.5 rounded-full bg-ball ring-2 ring-court" />
          <span className="font-display text-lg leading-none tracking-[-0.01em] text-ink">Last Court</span>
          <span className="hidden rounded-sm border border-line-strong px-1.5 py-0.5 font-mono text-[10px] leading-none text-ink-muted sm:inline">
            Stellar testnet
          </span>
        </Link>

        <nav aria-label="Primary" className="flex items-center gap-1 sm:gap-3">
          <Link href="/#board" className={`${navLink} hidden sm:inline-flex`}>
            Court board
          </Link>
          <Link href="/demo" className={navLink}>
            Live race
          </Link>
          <Link
            href="/slots/new"
            className="pressable inline-flex min-h-11 items-center gap-1.5 rounded-base border border-line-strong bg-surface px-3 text-sm font-semibold text-ink hover:border-ink active:bg-canvas sm:ml-1"
          >
            Publish a slot
          </Link>
        </nav>
      </div>
    </header>
  );
}
