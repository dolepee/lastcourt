'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, CircleCheck, Clock3, ExternalLink, RefreshCw, Ticket, UsersRound } from 'lucide-react';
import { btnPrimary, btnSecondary, panelClass } from '@/components/ui';
import { cx } from '@/lib/shared/cx';
import { horizonTxUrl, shortAddress } from '@/lib/shared/format';
import { GROUP_KEYS } from '@/lib/shared/types';
import { BOOKER, CLUB, COURT, PLAYERS, type RefillView } from '@/lib/refill/model';
import { approve, request, session, setup } from '@/lib/refill/client';
import { ApiClientError, errorMessage } from '@/lib/client/api';

function time(sec: number) {
  return new Date(sec * 1000).toLocaleTimeString('en-GB', {
    timeZone: 'Africa/Lagos',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function Board({ v, expired }: { v?: RefillView; expired: boolean }) {
  const winner = v?.winner;
  const approved = !!v && v.status !== 'standby' && !expired;
  return (
    <div className="flex flex-col justify-center bg-court px-4 py-5 text-white sm:px-7 sm:py-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-base font-semibold">{CLUB}</span>
        <span className="flex items-center gap-1.5 text-sm">
          <Clock3 size={16} aria-hidden />
          60 min
        </span>
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <h2 className="font-display text-4xl sm:text-5xl">{COURT}</h2>
        <span className="tabular font-bold sm:text-xl">{v ? time(v.offer.startsAt) + ' WAT' : 'Next hour'}</span>
      </div>
      <svg className="my-4 block w-full sm:my-6" viewBox="0 0 520 266" aria-hidden="true">
        <rect
          x="2"
          y="5"
          width="516"
          height="256"
          fill="var(--color-court-deep)"
          fillOpacity=".38"
          stroke="white"
          strokeWidth="2.5"
        />
        <path d="M124 5V261 M396 5V261 M114 133H406" stroke="white" strokeOpacity=".85" strokeWidth="2" />
        <path d="M260 3V263" stroke="white" strokeWidth="4" />
        <path d="M265 5V261" stroke="white" strokeOpacity=".6" strokeDasharray="2 3" strokeWidth="2" />
        {GROUP_KEYS.map((key) =>
          PLAYERS[key].map((name, i) => {
            const mine = name === 'You';
            const active = winner ? key === winner : mine && !expired;
            const ready = v && !expired && (!mine || approved);
            const x = [65, 190, 65, 190][i];
            return (
              <g
                key={name}
                transform={'translate(' + (key === 'A' ? x : 520 - x) + ' ' + (i < 2 ? 54 : 184) + ')'}
                opacity={winner && key !== winner ? 0.5 : 1}
              >
                {mine ? (
                  <circle
                    r="29"
                    stroke="var(--color-ball)"
                    strokeWidth="2"
                    strokeDasharray={approved ? undefined : '4 4'}
                    fill="none"
                  />
                ) : null}
                <circle r="22" fill={active ? 'var(--color-ball)' : 'white'} />
                {ready ? (
                  <path
                    d="M-9 0l6 6L10 -7"
                    fill="none"
                    stroke="var(--color-court-deep)"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                ) : (
                  <text y="7" textAnchor="middle" fill="var(--color-court-deep)" fontSize="20" fontWeight="700">
                    {name[0]}
                  </text>
                )}
                <text y="50" fontSize="18" fontWeight="600" fill="white" textAnchor="middle">
                  {name}
                </text>
              </g>
            );
          }),
        )}
      </svg>
      <div className="grid grid-cols-2 divide-x divide-white/40 text-center text-sm sm:text-base">
        {GROUP_KEYS.map((key) => (
          <div key={key}>
            <p className="font-bold">{key === 'A' ? 'Your group · A' : 'Group B'}</p>
            <p className="tabular mt-0.5 text-white/85">
              {winner
                ? key === winner
                  ? 'Booked · 4 paid'
                  : 'No charge'
                : expired
                  ? 'Expired'
                  : !v
                    ? '4 players'
                    : key === 'A' && !approved
                      ? '3 of 4 approved'
                      : '4 of 4 approved'}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}

function ReceiptLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-court hover:underline"
    >
      {children}
      <ExternalLink size={14} aria-hidden />
    </a>
  );
}

function Evidence({ v, refresh, busy }: { v: RefillView; refresh: () => void; busy: boolean }) {
  return (
    <details className={cx(panelClass, 'mt-4 px-5 text-sm')}>
      <summary className="cursor-pointer py-4 font-semibold">Stellar testnet receipts</summary>
      <div className="divide-y divide-line border-t border-line">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <ReceiptLink href={horizonTxUrl(v.setup)}>Original booking</ReceiptLink>
          <span>4 test XLM paid · 0 credits at setup</span>
        </div>
        {GROUP_KEYS.map((key) => {
          const r = v.receipts[key];
          return r ? (
            <div key={key} className="flex flex-wrap items-center justify-between gap-x-2 py-1">
              <ReceiptLink href={horizonTxUrl(r.hash)}>
                Group {key} · ledger {r.ledger}
              </ReceiptLink>
              <span>
                {r.successful ? '4 test XLM paid' : '0 paid'} · Relay fee {r.fee} stroops
              </span>
            </div>
          ) : v.status === 'resold' ? (
            <div key={key} className="flex flex-wrap items-center justify-between gap-x-2 py-1">
              <span>Group {key} receipt unavailable</span>
              <button type="button" className={btnSecondary} disabled={busy} onClick={refresh}>
                Check receipt
              </button>
            </div>
          ) : null;
        })}
        <div className="flex flex-wrap items-center justify-between gap-x-2 py-1">
          <ReceiptLink href={'https://horizon-testnet.stellar.org/accounts/' + v.offer.booker}>
            {BOOKER}’s account
          </ReceiptLink>
          <span className="font-mono">
            {shortAddress(v.offer.booker)} · {v.verifiedCredit ? '1 COURT verified' : 'Credit unconfirmed'}
          </span>
        </div>
        <p className="py-4 text-ink-muted">
          One transaction claims the slot, pays the club and sends one COURT to the original booker. A second claim
          fails. Both relays cover their own fees.
        </p>
      </div>
    </details>
  );
}

const messages = {
  restore: 'Checking the booking…',
  prepare: 'Setting up the test booking…',
  approve: 'Signing in this browser…',
  withdraw: 'Withdrawing approval…',
  release: 'Confirming the resale on Stellar…',
  check: 'Checking the ledger…',
};
type Task = keyof typeof messages;
export function Refill() {
  const [v, setView] = useState<RefillView>();
  const [busy, setBusy] = useState<Task | null>('restore');
  const [error, setError] = useState('');
  const [now, setNow] = useState(0);
  const [retry, setRetry] = useState<Task>();
  const [newWallet, setNewWallet] = useState(false);
  const lock = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    let active = true;
    const restore = async () => {
      try {
        const current = session();
        if (current?.id) {
          const saved = await request('check', { id: current.id });
          if (active) setView(saved);
        }
      } catch (e) {
        if (active) {
          setError(errorMessage(e));
          if (e instanceof ApiClientError && e.status === 404) {
            setRetry('prepare');
            setNewWallet(true);
          } else setRetry('restore');
        }
      } finally {
        if (active) setBusy(null);
      }
    };
    void restore();
    setNow(Date.now());
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (v?.status !== 'standby' && v?.status !== 'approved') return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [v?.status]);

  async function run(action: Task, fresh = false) {
    if (lock.current) return;
    lock.current = true;
    setBusy(action);
    setError('');
    setRetry(undefined);
    try {
      if (action === 'restore') {
        const id = session()?.id;
        if (id) setView(await request('check', { id }));
      } else if (action === 'prepare') setView(await setup(fresh || newWallet));
      else if (v) setView(await (action === 'approve' ? approve(v) : request(action, { id: v.offer.id })));
      setNewWallet(false);
    } catch (e) {
      if (action === 'release' && v) setView({ ...v, status: 'checking' });
      if (action === 'prepare') setNewWallet(e instanceof ApiClientError && e.code === 'setup_rejected');
      setError(errorMessage(e));
      setRetry(action === 'prepare' || action === 'restore' ? action : 'check');
    } finally {
      setBusy(null);
      lock.current = false;
    }
  }

  const seconds = v ? Math.max(0, v.offer.expires - Math.floor(now / 1000)) : 0;
  const expired =
    v?.status === 'expired' ||
    (busy !== 'release' && !!v && ['standby', 'approved'].includes(v.status) && seconds === 0);
  const done = v?.status === 'resold';
  const approved = v?.status === 'approved' && !expired;
  const pending = v?.status === 'checking' || busy === 'release';
  const failed = v?.status === 'failed';
  const ended = done || failed || expired;
  const title = done
    ? v.winner === 'A'
      ? 'Your group booked it.'
      : 'Group B booked it.'
    : failed
      ? 'The court stayed empty.'
      : pending
        ? 'Checking the resale'
        : expired
          ? 'Approval expired'
          : approved
            ? 'Both groups are ready'
            : v
              ? 'Approve your share'
              : 'Refill Court 2';
  const description = done
    ? v.winner === 'A'
      ? 'You paid 1 test XLM. Group B paid nothing.'
      : 'Your group paid nothing. Each player in Group B paid 1 test XLM.'
    : failed || expired
      ? 'No resale. Neither group paid, and the original booker earned no credit.'
      : pending
        ? busy
          ? 'Waiting for the ledger and checking Amara’s credit. You can reopen this booking in the same browser.'
          : 'Confirmation is still pending. Recheck the same signed payments without creating a new charge.'
        : approved
          ? 'Your share is approved. Now act as the club desk and release the court to both groups. You can still withdraw.'
          : v
            ? 'Three teammates have approved. Sign now and pay only if your group books the court. No funds are held.'
            : 'Amara can’t play. Join three teammates on standby. If the court resells, she gets a credit for another session.';
  const task: Task = retry ?? (ended || !v ? 'prepare' : pending || approved ? 'release' : 'approve');
  const label = retry
    ? retry === 'prepare'
      ? 'Retry setup'
      : 'Check booking'
    : ended
      ? 'Try a new cancellation'
      : pending
        ? 'Recheck settlement'
        : approved
          ? 'Release court to both groups'
          : v
            ? 'Approve 1 test XLM'
            : 'Join the standby group';
  return (
    <div className="mx-auto max-w-[1200px] px-4 pt-5 md:px-8 md:pt-8">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-ink-muted">
        <span className="inline-flex items-center gap-2">
          <UsersRound size={18} aria-hidden />{' '}
          {approved || pending ? 'Club desk' : done ? 'Booking result' : 'Standby list'}
        </span>
        <span>Stellar testnet · No real money</span>
      </div>
      <section className="grid overflow-hidden rounded-base border border-line bg-surface lg:grid-cols-[1.1fr_1fr]">
        <div className="order-2 lg:order-1 lg:grid">
          <Board v={v} expired={expired} />
        </div>
        <div className="order-1 flex flex-col justify-center p-5 sm:p-8 lg:order-2 lg:p-9">
          <div aria-live="polite" aria-atomic="true">
            <h1 className="text-balance font-display text-3xl leading-[1.06] text-ink sm:text-4xl lg:text-[42px]">
              {title}
            </h1>
            <p className="mt-3 text-pretty text-base text-ink-muted">{description}</p>
          </div>
          <dl className="tabular my-5 divide-y divide-line border-y border-line text-sm">
            <div className="flex flex-wrap justify-between gap-x-3 py-3">
              <dt>
                {COURT} · {CLUB}
              </dt>
              <dd className="font-semibold">
                {v
                  ? new Date(v.offer.startsAt * 1000).toLocaleDateString('en-GB', {
                      day: 'numeric',
                      month: 'short',
                      timeZone: 'Africa/Lagos',
                    }) +
                    ' · ' +
                    time(v.offer.startsAt) +
                    ' WAT'
                  : 'Within the hour'}
              </dd>
            </div>
            <div className="flex justify-between gap-2 py-3">
              <dt>{done ? 'Your payment' : 'Your share'}</dt>
              <dd className="font-bold">{(done && v.winner === 'B') || failed || expired ? '0' : '1'} test XLM</dd>
            </div>
            {v && !ended && !pending && (
              <div className="flex justify-between gap-2 py-3">
                <dt>Approval expires in</dt>
                <dd className="font-semibold">
                  {Math.floor(seconds / 60)}m {String(seconds % 60).padStart(2, '0')}s
                </dd>
              </div>
            )}
          </dl>
          {error && (
            <p className="mb-3 text-sm text-danger" role="alert">
              {error}
            </p>
          )}
          <button
            type="button"
            className={cx(ended ? btnSecondary : btnPrimary, 'w-full min-h-12 text-base')}
            disabled={!!busy}
            onClick={() =>
              task === 'release' && !pending ? dialog.current?.showModal() : void run(task, ended && !retry)
            }
          >
            {busy ? messages[busy] : label}
            {!busy &&
              (ended || pending ? <RefreshCw size={17} aria-hidden /> : <ArrowRight size={19} aria-hidden />)}
          </button>
          {approved && !pending && (
            <button
              type="button"
              className="min-h-11 text-sm font-semibold text-court underline"
              disabled={!!busy}
              onClick={() => void run('withdraw')}
            >
              Withdraw approval
            </button>
          )}
          <p className="mt-3 text-pretty text-sm text-ink-muted">
            {busy === 'prepare'
              ? 'Creating free test accounts and confirming the original payment. This may take a minute.'
              : 'Stellar determines which group wins. Clicking sooner gives no priority.'}
          </p>
        </div>
      </section>
      <section className={cx(panelClass, 'mt-4 flex flex-wrap items-center justify-between gap-4 p-5 sm:px-7')}>
        <div className="flex items-center gap-4">
          <span
            className={cx(
              'hidden size-12 items-center justify-center rounded-full sm:flex',
              done ? 'bg-success-tint text-success' : 'bg-court-tint text-court',
            )}
          >
            {done ? <CircleCheck aria-hidden /> : <Ticket aria-hidden />}
          </span>
          <div>
            <h2 className="text-lg font-bold">{BOOKER}’s club credit</h2>
            <p className="text-pretty text-sm text-ink-muted">
              {done
                ? 'One future session credited to the original booker. Balance verified on Stellar.'
                : expired || failed
                  ? 'The original booking did not resell.'
                  : 'The original booker gets one future session only if the court resells.'}
            </p>
          </div>
        </div>
        <span
          className={cx(
            'inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-bold',
            done ? 'bg-success-tint text-success' : 'bg-canvas',
          )}
        >
          {done && <Check size={16} aria-hidden />}
          {done ? '1 club credit' : pending ? 'Verifying balance' : '0 credits'}
        </span>
      </section>
      {v && <Evidence v={v} busy={!!busy} refresh={() => void run('check')} />}
      <p className="mt-4 max-w-[75ch] text-sm leading-relaxed text-ink-muted">
        Fictional club on Stellar testnet. You control one test wallet in this browser and play the desk role. The
        other seven players and Amara use controlled test accounts. Test XLM and COURT have no cash value.
      </p>
      <dialog
        ref={dialog}
        aria-labelledby="release-title"
        className="m-auto w-[min(92vw,440px)] rounded-md bg-surface p-6 text-ink backdrop:bg-court-deep/60"
      >
        <h2 id="release-title" className="font-display text-2xl">
          Release {COURT}?
        </h2>
        <p className="my-4 text-base">
          Both groups will submit their approved checkouts. You’ll pay 1 test XLM only if Group A wins. You can’t
          withdraw after release.
        </p>
        <form method="dialog" className="flex flex-wrap justify-end gap-3">
          <button className={btnSecondary}>Keep waiting</button>
          <button
            disabled={expired || !!busy}
            className={btnPrimary}
            type="button"
            onClick={() => {
              dialog.current?.close();
              void run('release');
            }}
          >
            Confirm release
          </button>
        </form>
      </dialog>
    </div>
  );
}
