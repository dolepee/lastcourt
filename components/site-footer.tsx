import Link from 'next/link';

export const REPO_URL = 'https://github.com/dolepee/lastcourt';

export function SiteFooter() {
  return (
    <footer className="mt-16 border-t border-line bg-canvas">
      <div className="mx-auto grid w-full max-w-[1200px] gap-6 px-4 py-10 md:grid-cols-[1.4fr_1fr] md:px-8">
        <div>
          <div className="flex items-center gap-2.5">
            <span aria-hidden="true" className="block h-3 w-3 rounded-full bg-ball ring-2 ring-court" />
            <span className="font-display text-base leading-none">Last Court</span>
          </div>
          <p className="mt-3 max-w-[60ch] text-sm leading-relaxed text-ink-muted">
            Last Court runs on the Stellar testnet as a working demo. Every amount shown is free test XLM — it is
            worth nothing and cannot be exchanged. The settlement rules use native Stellar primitives only.
          </p>
        </div>
        <div className="flex flex-col gap-2 text-sm md:items-end">
          <div className="flex flex-wrap gap-x-5 gap-y-1 md:justify-end">
            <Link href="/#board" className="pressable inline-flex min-h-11 items-center font-semibold text-ink hover:text-court">
              Court board
            </Link>
            <Link href="/demo" className="pressable inline-flex min-h-11 items-center font-semibold text-ink hover:text-court">
              Live race demo
            </Link>
            <Link href="/slots/new" className="pressable inline-flex min-h-11 items-center font-semibold text-ink hover:text-court">
              Publish a slot
            </Link>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="pressable inline-flex min-h-11 items-center font-semibold text-ink hover:text-court"
            >
              Source on GitHub
            </a>
          </div>
          <p className="font-mono text-xs text-ink-muted">Stellar Classic · Claimable Balance · Hash memo · Testnet</p>
        </div>
      </div>
    </footer>
  );
}
