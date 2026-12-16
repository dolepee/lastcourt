import Link from 'next/link';
import { ArrowUpRight, Lock } from 'lucide-react';
import { cx } from '@/lib/shared/cx';
import { explorerTxUrl, shortHash } from '@/lib/shared/format';

export const btnPrimary =
  'pressable inline-flex min-h-11 items-center justify-center gap-2 rounded-base bg-ball px-4 py-2.5 text-sm font-semibold text-ink hover:bg-ball-pressed active:bg-ball-pressed disabled:pointer-events-none disabled:opacity-50';

export const btnSecondary =
  'pressable inline-flex min-h-11 items-center justify-center gap-2 rounded-base border border-line-strong bg-surface px-4 py-2.5 text-sm font-semibold text-ink hover:border-ink active:bg-canvas disabled:cursor-not-allowed disabled:opacity-50';

export const btnQuiet =
  'pressable inline-flex min-h-11 items-center justify-center gap-1.5 rounded-base px-2.5 text-sm font-semibold text-ink-muted hover:text-ink disabled:opacity-50';

export const inputClass =
  'block min-h-11 w-full rounded-base border border-line-strong bg-surface px-3 py-2.5 text-base text-ink placeholder:text-ink-muted/60 focus:border-court focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-court aria-[invalid=true]:border-danger';

export const labelClass = 'block text-[13px] font-semibold leading-[1.3] text-ink';

export const panelClass = 'rounded-base border border-line bg-surface';

type PillTone = 'live' | 'settled' | 'neutral' | 'muted' | 'danger' | 'onCourt' | 'onCourtLive' | 'onCourtMuted';

const pillTones: Record<PillTone, string> = {
  live: 'bg-ball text-ink',
  settled: 'bg-success-tint text-success',
  neutral: 'bg-court-tint text-court',
  muted: 'border border-line-strong bg-surface text-ink-muted',
  danger: 'bg-danger-tint text-danger',
  onCourt: 'bg-white/15 text-white',
  onCourtLive: 'bg-ball text-ink',
  onCourtMuted: 'bg-white/10 text-white/80',
};

export function StatusPill({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: PillTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold leading-none whitespace-nowrap',
        pillTones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function TestMoneyNote({ dark = false, className }: { dark?: boolean; className?: string }) {
  return (
    <p className={cx('text-xs leading-relaxed', dark ? 'text-white/75' : 'text-ink-muted', className)}>
      Free test XLM on Stellar testnet — worth nothing.
    </p>
  );
}

export function HashLink({
  hash,
  kind = 'tx',
  label,
  dark = false,
  lead = 8,
  tail = 6,
}: {
  hash: string;
  kind?: 'tx' | 'account';
  label?: string;
  dark?: boolean;
  lead?: number;
  tail?: number;
}) {
  const href =
    kind === 'account'
      ? `https://stellar.expert/explorer/testnet/account/${hash}`
      : explorerTxUrl(hash);
  const text = label ?? (kind === 'account' ? shortHash(hash, 5, 4) : shortHash(hash, lead, tail));
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cx(
        'pressable inline-flex min-h-8 items-center gap-1 font-mono text-[13px] underline decoration-1 underline-offset-[3px]',
        dark ? 'text-white decoration-white/40 hover:decoration-white' : 'text-court decoration-court/40 hover:decoration-court',
      )}
      title={hash}
    >
      <span className="break-anywhere">{text}</span>
      <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
    </a>
  );
}

export function ProofLine({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-t border-line py-2.5 first:border-t-0 first:pt-0 last:pb-0 sm:grid sm:grid-cols-[150px_minmax(0,1fr)] sm:gap-3">
      <dt className="text-[13px] font-semibold text-ink-muted">{label}</dt>
      <dd className="min-w-0 text-sm text-ink">{children}</dd>
    </div>
  );
}

export function LockProof({ txHash, ledger, dark = false }: { txHash: string; ledger?: number; dark?: boolean }) {
  return (
    <span className={cx('inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-xs', dark ? 'text-white/70' : 'text-ink-muted')}>
      <Lock aria-hidden="true" className="h-3.5 w-3.5" />
      <span>Slot lock{typeof ledger === 'number' ? ` in ledger ${ledger.toLocaleString('en-US')}` : ''}</span>
      <HashLink hash={txHash} dark={dark} label={shortHash(txHash, 8, 6)} />
    </span>
  );
}

export function TextLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link
      href={href}
      className={cx(
        'pressable inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-court underline decoration-court/30 underline-offset-4 hover:decoration-court',
        className,
      )}
    >
      {children}
    </Link>
  );
}

export function Callout({
  tone = 'neutral',
  title,
  children,
  icon,
  action,
}: {
  tone?: 'neutral' | 'danger' | 'success' | 'ball';
  title: React.ReactNode;
  children?: React.ReactNode;
  icon?: React.ReactNode;
  action?: React.ReactNode;
}) {
  const tones = {
    neutral: 'border-line-strong bg-canvas',
    danger: 'border-danger/30 bg-danger-tint',
    success: 'border-success/25 bg-success-tint',
    ball: 'border-ball-pressed bg-ball/35',
  } as const;
  return (
    <div className={cx('rounded-base border p-4', tones[tone])} role={tone === 'danger' ? 'alert' : undefined}>
      <div className="flex items-start gap-3">
        {icon ? <span className="mt-0.5 shrink-0">{icon}</span> : null}
        <div className="min-w-0 flex-1">
          <div className="text-sm font-bold text-ink">{title}</div>
          {children ? <div className="mt-1 text-sm leading-relaxed text-ink-muted">{children}</div> : null}
          {action ? <div className="mt-3 flex flex-wrap gap-2">{action}</div> : null}
        </div>
      </div>
    </div>
  );
}
