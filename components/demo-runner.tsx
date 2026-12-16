'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Check, Clock3, LoaderCircle, Play, RefreshCw, Trophy, Undo2 } from 'lucide-react';
import { HashLink, StatusPill, TestMoneyNote, btnPrimary, btnSecondary, panelClass } from './ui';
import { ApiClientError, apiFetch, errorMessage } from '@/lib/client/api';
import { cx } from '@/lib/shared/cx';
import { formatSlotTime, shortHash } from '@/lib/shared/format';
import { stroopsToXlm } from '@/lib/shared/price';
import { SEATS_PER_GROUP, type SlotRecord } from '@/lib/shared/types';

export interface DemoSummary {
  id: string;
  court: string;
  venueName: string;
  priceXlm: string;
  winnerGroupKey: 'A' | 'B';
  winnerTxHash?: string;
  winnerLedger?: number;
  loserGroupKey: 'A' | 'B';
  loserTxHash?: string;
  loserErrorCode?: string;
  loserCharged: string | null;
  settledAt: string;
  winnerPlayers: string[];
  loserPlayers: string[];
}

function summarize(slot: SlotRecord): DemoSummary {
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

function RecentRaces({ recent }: { recent: DemoSummary[] }) {
  if (recent.length === 0) {
    return (
      <p className="mt-3 text-sm leading-relaxed text-ink-muted">
        No scripted race has finished yet. Run the first one above — its receipt stays on the board.
      </p>
    );
  }
  return (
    <ul className="mt-3 divide-y divide-line border-y border-line">
      {recent.map((race) => {
        const when = formatSlotTime(race.settledAt);
        return (
          <li key={race.id} className="py-3.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <span className="font-bold text-ink">Group {race.winnerGroupKey} won</span>
                  <span className="text-ink-muted">·</span>
                  <span className="text-ink-muted">Group {race.loserGroupKey} paid 0</span>
                  {race.winnerLedger ? (
                    <>
                      <span className="text-ink-muted">·</span>
                      <span className="tabular font-mono text-xs text-ink-muted">ledger {race.winnerLedger.toLocaleString('en-US')}</span>
                    </>
                  ) : null}
                </div>
                <p className="mt-1 truncate text-[13px] text-ink-muted">
                  {race.venueName} · {race.court} · {race.priceXlm} test XLM per player · {when.date} {when.time}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
                  {race.winnerTxHash ? (
                    <span className="inline-flex items-center gap-1">
                      Winning tx <HashLink hash={race.winnerTxHash} label={shortHash(race.winnerTxHash, 7, 5)} />
                    </span>
                  ) : null}
                  {race.loserTxHash ? (
                    <span className="inline-flex items-center gap-1">
                      Rejected tx <HashLink hash={race.loserTxHash} label={shortHash(race.loserTxHash, 7, 5)} />
                    </span>
                  ) : null}
                </div>
              </div>
              <Link
                href={`/slots/${race.id}`}
                className="pressable inline-flex min-h-11 shrink-0 items-center gap-1.5 self-start rounded-base px-1 text-sm font-semibold text-court hover:underline"
              >
                Open receipt
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function DemoRunner({ initialRecent, initialLatest }: { initialRecent: DemoSummary[]; initialLatest: DemoSummary | null }) {
  const router = useRouter();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [latest, setLatest] = useState<DemoSummary | null>(initialLatest);
  const [ranNow, setRanNow] = useState(false);
  const [recent, setRecent] = useState<DemoSummary[]>(initialRecent);

  async function runRace() {
    if (running) return;
    setRunning(true);
    setError(null);
    try {
      const data = await apiFetch<{ slot: SlotRecord }>('/api/demo/race', { method: 'POST' });
      const summary = summarize(data.slot);
      setLatest(summary);
      setRanNow(true);
      setRecent((prev) => [summary, ...prev.filter((r) => r.id !== summary.id)].slice(0, 6));
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : errorMessage(err));
    } finally {
      setRunning(false);
    }
  }

  const when = latest ? formatSlotTime(latest.settledAt) : null;
  const potXlm = latest ? stroopsToXlm(Math.round(Number(latest.priceXlm) * 10_000_000) * SEATS_PER_GROUP) : null;

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="run-heading" className={cx(panelClass, 'overflow-hidden')}>
        <div className="border-b border-line bg-canvas px-4 py-3.5 md:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="run-heading" className="text-base font-bold text-ink">
              Run the live race
            </h2>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted">
              <Clock3 aria-hidden="true" className="h-3.5 w-3.5" />
              Usually 10–25 seconds
            </span>
          </div>
        </div>

        <div className="p-4 md:p-6">
          {latest ? (
            <div aria-live="polite">
              {ranNow ? (
                <div className="mb-4">
                  <StatusPill tone="live">
                    <Check aria-hidden="true" className="h-3.5 w-3.5" />
                    Race settled on Stellar testnet
                  </StatusPill>
                </div>
              ) : (
                <p className="mb-3 text-xs font-semibold text-ink-muted">Most recent scripted race</p>
              )}

              <div className="grid gap-0 overflow-hidden rounded-base border border-line md:grid-cols-2">
                <div className="bg-ball/45 p-4 md:p-5">
                  <div className="flex items-center gap-2">
                    <Trophy aria-hidden="true" className="h-4 w-4 text-ink" />
                    <span className="text-xs font-bold text-ink">Group {latest.winnerGroupKey} · won the court</span>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-ink">
                    {latest.winnerPlayers.join(', ')} each paid {latest.priceXlm} test XLM directly to {latest.venueName}.
                  </p>
                  <dl className="mt-3 space-y-1.5 text-[13px]">
                    {latest.winnerTxHash ? (
                      <div className="flex flex-wrap items-center gap-x-2">
                        <dt className="text-ink/70">Transaction</dt>
                        <dd>
                          <HashLink hash={latest.winnerTxHash} label={shortHash(latest.winnerTxHash, 9, 7)} />
                        </dd>
                      </div>
                    ) : null}
                    {latest.winnerLedger ? (
                      <div className="flex flex-wrap items-center gap-x-2">
                        <dt className="text-ink/70">Ledger</dt>
                        <dd className="tabular font-mono text-ink">{latest.winnerLedger.toLocaleString('en-US')}</dd>
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-x-2">
                      <dt className="text-ink/70">Venue received</dt>
                      <dd className="font-semibold text-ink">
                        {potXlm ? `${potXlm} test XLM from four shares` : '4 direct shares'}
                      </dd>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2">
                      <dt className="text-ink/70">Slot lock</dt>
                      <dd className="font-semibold text-ink">Consumed · single use</dd>
                    </div>
                  </dl>
                </div>

                <div className="border-t border-line bg-court-tint p-4 md:border-l md:border-t-0 md:p-5">
                  <div className="flex items-center gap-2">
                    <Undo2 aria-hidden="true" className="h-4 w-4 text-court" />
                    <span className="text-xs font-bold text-ink">Group {latest.loserGroupKey} · paid 0 test XLM</span>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-ink">
                    {latest.loserPlayers.length > 0 ? `${latest.loserPlayers.join(', ')} also signed a full checkout, but ` : ''}
                    it arrived after the lock was claimed. Stellar rejected the whole transaction
                    {latest.loserErrorCode ? (
                      <>
                        {' '}
                        with <span className="font-mono text-xs">{latest.loserErrorCode}</span>
                      </>
                    ) : null}
                    . Every payment reverted; nothing was debited.
                  </p>
                  <dl className="mt-3 space-y-1.5 text-[13px]">
                    {latest.loserTxHash ? (
                      <div className="flex flex-wrap items-center gap-x-2">
                        <dt className="text-ink-muted">Rejected transaction</dt>
                        <dd>
                          <HashLink hash={latest.loserTxHash} label={shortHash(latest.loserTxHash, 9, 7)} />
                        </dd>
                      </div>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-x-2">
                      <dt className="text-ink-muted">Players debited</dt>
                      <dd className="font-semibold text-ink">0 test XLM</dd>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2">
                      <dt className="text-ink-muted">Refund needed</dt>
                      <dd className="font-semibold text-ink">None</dd>
                    </div>
                  </dl>
                </div>
              </div>

              {when ? (
                <p className="mt-2.5 font-mono text-[11px] text-ink-muted">
                  Slot {latest.id} · {latest.venueName} · {latest.court} · settled {when.date} {when.time}
                </p>
              ) : null}

              <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                <Link href={`/slots/${latest.id}`} className={cx(btnPrimary, 'min-h-12 text-base')}>
                  Open court receipt & both lanes
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
                <Link href={`/slots/${latest.id}/g/${latest.loserGroupKey}`} className={btnSecondary}>
                  See Group {latest.loserGroupKey}&apos;s 0-charge receipt
                </Link>
                <button type="button" onClick={runRace} disabled={running} className={btnSecondary}>
                  {running ? (
                    <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <RefreshCw aria-hidden="true" className="h-4 w-4" />
                  )}
                  {running ? 'Racing on Stellar testnet…' : 'Run another race'}
                </button>
              </div>
              <div className="mt-3">
                <TestMoneyNote />
              </div>
            </div>
          ) : (
            <>
              <h3 className="font-display text-2xl leading-tight text-ink">Ready when you are</h3>
              <p className="mt-2 max-w-[60ch] text-sm leading-relaxed text-ink-muted">
                One button publishes a new slot at Harbour Padel Club, fills both group lanes, collects all eight player
                signatures and sends both complete checkouts to Stellar testnet at once. Keep this tab open while it runs —
                the winning and losing transactions appear here with links to Stellar Expert.
              </p>
              <button
                type="button"
                onClick={runRace}
                disabled={running}
                className={cx(btnPrimary, 'mt-5 min-h-12 w-full px-5 text-base sm:w-auto')}
              >
                {running ? (
                  <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                ) : (
                  <Play aria-hidden="true" className="h-4 w-4" />
                )}
                {running ? 'Running the race on Stellar testnet…' : 'Run live race on Stellar testnet'}
              </button>
              {running ? (
                <ol className="mt-4 space-y-1.5 text-sm text-ink-muted" aria-live="polite">
                  <li>1. Locking the slot with 1 stroop…</li>
                  <li>2. Filling eight seats across Group A and Group B…</li>
                  <li>3. Verifying eight player signatures…</li>
                  <li>4. Sending both checkouts to Stellar testnet at once…</li>
                </ol>
              ) : null}
              <p className="mt-3 text-xs leading-relaxed text-ink-muted">
                Uses free test XLM on Stellar testnet — worth nothing. One race takes a real lock transaction, eight
                signatures and two competing submissions; a few extra seconds on a cold start.
              </p>
            </>
          )}

          {running && latest ? (
            <div className="mt-4 flex items-center gap-2.5 rounded-base border border-court/30 bg-court-tint px-3.5 py-3 text-sm font-semibold text-ink" aria-live="polite">
              <LoaderCircle aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin text-court motion-reduce:animate-none" />
              Running the next race on Stellar testnet — locking a fresh slot and sending both checkouts…
            </div>
          ) : null}

          {error ? (
            <div className="mt-4 rounded-base border border-danger/30 bg-danger-tint px-3.5 py-3 text-sm text-danger" role="alert">
              <p className="font-semibold">The race could not finish</p>
              <p className="mt-1 leading-relaxed">{error}</p>
              <p className="mt-1.5 text-[13px] leading-relaxed">
                Nothing was charged to any player. Wait a few seconds and try again.
              </p>
            </div>
          ) : null}
        </div>
      </section>

      <section aria-labelledby="recent-heading" className={cx(panelClass, 'p-5 md:p-6')}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="recent-heading" className="font-display text-xl leading-tight text-ink">
            Recent scripted races
          </h2>
          <span className="font-mono text-xs text-ink-muted">Both receipts stay on the board</span>
        </div>
        <RecentRaces recent={recent} />
      </section>
    </div>
  );
}
