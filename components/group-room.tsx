'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Clock3,
  Info,
  LoaderCircle,
  PenLine,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { CopyButton } from './copy-button';
import { LostReceipt, SeatCard, WinReceipt, type BalanceMap } from './group-receipts';
import { Callout, StatusPill, btnPrimary, btnSecondary, inputClass, labelClass, panelClass } from './ui';
import { ApiClientError, apiFetch, errorMessage } from '@/lib/client/api';
import {
  addWallet,
  connectFreighter,
  generateBurnerWallet,
  loadWallets,
  makeId,
  signXdrWithWallet,
  type LocalWallet,
} from '@/lib/client/wallets';
import { cx } from '@/lib/shared/cx';
import { formatSlotTime, formatXlm, shortAddress, shortHash } from '@/lib/shared/format';
import { groupSeatStates, type SeatState } from '@/lib/shared/slot-view';
import {
  ATTEMPT_TTL_SECONDS,
  GROUP_KEYS,
  SEATS_PER_GROUP,
  groupStatusLabel,
  type GroupKey,
  type GroupRecord,
  type PlayerRecord,
  type SlotRecord,
} from '@/lib/shared/types';

type Notice = { tone: 'info' | 'success' | 'danger'; text: string } | null;
type JoinMode = 'new' | 'freighter' | 'saved';

function fmtCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function groupPillTone(group: GroupRecord): 'live' | 'neutral' | 'muted' {
  if (group.status === 'won') return 'live';
  if (group.status === 'lost' || group.status === 'closed') return 'muted';
  if (group.status === 'ready' || group.status === 'submitting') return 'live';
  if (group.players.length === SEATS_PER_GROUP) return 'neutral';
  return 'muted';
}

function dotClassFor(state: SeatState): string {
  if (state === 'empty') return 'h-2.5 w-2.5 rounded-full border border-white/55 border-dashed';
  if (state === 'joined') return 'h-2.5 w-2.5 rounded-full bg-white';
  if (state === 'signed' || state === 'won') return 'h-2.5 w-2.5 rounded-full bg-ball';
  return 'h-2.5 w-2.5 rounded-full bg-white/25';
}

function shortSeatName(player: PlayerRecord): string {
  return `${player.name} · seat ${player.seat + 1}`;
}

export function GroupRoom({ initialSlot, groupKey }: { initialSlot: SlotRecord; groupKey: GroupKey }) {
  const slotId = initialSlot.id;
  const otherKey: GroupKey = groupKey === 'A' ? 'B' : 'A';

  const [slot, setSlot] = useState(initialSlot);
  const [now, setNow] = useState(0);
  const [wallets, setWallets] = useState<LocalWallet[]>([]);
  const [walletsReady, setWalletsReady] = useState(false);
  const [balances, setBalances] = useState<BalanceMap>({});
  const [baselines, setBaselines] = useState<Record<string, string>>({});
  const [baselineAttempt, setBaselineAttempt] = useState<number | null>(null);
  const [refreshingBalances, setRefreshingBalances] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [pageUrl, setPageUrl] = useState('');

  const [joinName, setJoinName] = useState('');
  const [joinMode, setJoinMode] = useState<JoinMode>('new');
  const [savedWalletId, setSavedWalletId] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinStage, setJoinStage] = useState('');
  const [joinFormForcedOpen, setJoinFormForcedOpen] = useState(false);

  const [signingSeat, setSigningSeat] = useState<number | null>(null);
  const [signPhase, setSignPhase] = useState<'sign' | 'send'>('sign');
  const [refreshingAttempt, setRefreshingAttempt] = useState(false);
  const [submittingNow, setSubmittingNow] = useState(false);
  const [toppingUp, setToppingUp] = useState(false);
  const [topUpDoneAttempt, setTopUpDoneAttempt] = useState<number | null>(null);

  const group = slot.groups.find((g) => g.key === groupKey) ?? null;
  const players = useMemo(
    () => (group ? [...group.players].sort((a, b) => a.seat - b.seat) : []),
    [group],
  );
  const addressesKey = players.map((p) => p.address).join(',');
  const localAddresses = useMemo(() => new Set(wallets.map((w) => w.address)), [wallets]);
  const groupStatus = group?.status;

  const applySlot = useCallback((next: SlotRecord) => {
    setSlot((prev) => (Date.parse(next.updatedAt) >= Date.parse(prev.updatedAt) ? next : prev));
  }, []);

  const refetchSlot = useCallback(async (): Promise<SlotRecord | null> => {
    try {
      const data = await apiFetch<{ slot: SlotRecord }>(`/api/slots/${slotId}`);
      applySlot(data.slot);
      return data.slot;
    } catch {
      return null;
    }
  }, [slotId, applySlot]);

  // Load browser-local burners/freighter records after hydration, and tick a clock for the signing window.
  useEffect(() => {
    setWallets(loadWallets());
    setWalletsReady(true);
    setPageUrl(window.location.href);
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Poll the court board while this lane is still live. The server self-heals stale submissions.
  useEffect(() => {
    if (slot.status !== 'open') return;
    let cancelled = false;
    const fast = groupStatus === 'submitting' || groupStatus === 'ready';
    const tick = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const data = await apiFetch<{ slot: SlotRecord }>(`/api/slots/${slotId}`);
        if (!cancelled) applySlot(data.slot);
      } catch {
        // Keep the current state; the next poll will retry.
      }
    };
    const timer = window.setInterval(tick, fast ? 1500 : 2500);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [slotId, slot.status, groupStatus, applySlot]);

  // Read live testnet balances for the players in this lane.
  const fetchBalances = useCallback(
    async (manual = false) => {
      const addrs = addressesKey ? addressesKey.split(',') : [];
      if (addrs.length === 0) {
        setBalances({});
        return;
      }
      if (manual) setRefreshingBalances(true);
      try {
        const data = await apiFetch<{ balances: BalanceMap }>(
          `/api/testnet/balances?addresses=${encodeURIComponent(addrs.join(','))}`,
        );
        setBalances(data.balances);
      } catch {
        if (manual) {
          setNotice({ tone: 'danger', text: 'Could not read balances from Horizon right now. Try again in a moment.' });
        }
      } finally {
        if (manual) setRefreshingBalances(false);
      }
    },
    [addressesKey],
  );

  const balanceTrigger = group
    ? `${group.status}|${group.players.length}|${group.attempt?.index ?? 0}|${group.result?.reason ?? ''}|${group.result?.txHash ?? ''}`
    : '';

  useEffect(() => {
    void fetchBalances(false);
  }, [fetchBalances, balanceTrigger]);

  // Snapshot each player's balance while the checkout is live so receipts can show before → after.
  useEffect(() => {
    if (!group || !group.attempt || group.players.length !== SEATS_PER_GROUP) return;
    if (group.status !== 'collecting' && group.status !== 'ready' && group.status !== 'submitting') return;
    if (baselineAttempt === group.attempt.index) return;
    const snapshot: Record<string, string> = {};
    let found = 0;
    for (const p of group.players) {
      const b = balances[p.address]?.balanceXlm;
      if (b) {
        snapshot[p.address] = b;
        found += 1;
      }
    }
    if (found === group.players.length) {
      setBaselines(snapshot);
      setBaselineAttempt(group.attempt.index);
    }
  }, [group, balances, baselineAttempt]);

  if (!group) {
    return (
      <div className="mx-auto w-full max-w-[860px] px-4 py-10 md:px-8">
        <Callout
          tone="neutral"
          title="That group lane is not open for this court."
          icon={<Info aria-hidden="true" className="h-5 w-5 text-court" />}
          action={
            <Link href={`/slots/${slotId}`} className={btnPrimary}>
              Open the court board
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          }
        >
          Group {groupKey} has not been created for this slot yet. Head back to the court board to open it or pick a lane.
        </Callout>
      </div>
    );
  }

  /* ----------------------------- derived state ----------------------------- */

  const when = formatSlotTime(slot.startsAt);
  const states = groupSeatStates(group, slot.status);
  const localSeats = players
    .map((player) => ({ player, wallet: wallets.find((w) => w.address === player.address) }))
    .filter((entry): entry is { player: PlayerRecord; wallet: LocalWallet } => Boolean(entry.wallet));
  const unusedWallets = wallets.filter((w) => !players.some((p) => p.address === w.address));
  const effectiveSavedId = unusedWallets.some((w) => w.id === savedWalletId)
    ? savedWalletId
    : (unusedWallets[0]?.id ?? '');
  const attempt = group.attempt;
  const signedCount = attempt ? Object.keys(attempt.signatures).length : 0;
  const expiredNow = Boolean(attempt && now > 0 && now >= Date.parse(attempt.expiresAt));
  const localUnsigned = localSeats.filter(({ player }) => attempt && !attempt.signatures[String(player.seat)]);
  const openSeat =
    group.status === 'collecting' && players.length < SEATS_PER_GROUP
      ? ([0, 1, 2, 3].find((s) => !players.some((p) => p.seat === s)) ?? -1)
      : -1;
  const hasOpenSeat = openSeat >= 0;
  const showJoinForm = Boolean(group.status === 'collecting' && hasOpenSeat && (localSeats.length === 0 || joinFormForcedOpen));
  const settledView = slot.status === 'settled' || group.status === 'won' || group.status === 'lost' || group.status === 'closed';
  const otherGroup = slot.groups.find((g) => g.key === otherKey);
  const otherHasSpace = Boolean(
    otherGroup && otherGroup.status === 'collecting' && otherGroup.players.length < SEATS_PER_GROUP,
  );

  const localUnderfundedSeat =
    group.lastError?.code === 'underfunded' && group.lastError.seat !== undefined
      ? (players.find((p) => p.seat === group.lastError?.seat) ?? null)
      : null;
  const localUnderfunded =
    localUnderfundedSeat && localAddresses.has(localUnderfundedSeat.address) ? localUnderfundedSeat : null;
  const needsTopUp = Boolean(localUnderfunded && attempt && topUpDoneAttempt !== attempt.index);
  const undfundedSeatName = localUnderfundedSeat?.name;
  const displayedError =
    group.lastError && !(group.lastError.code === 'underfunded' && !needsTopUp && localUnderfunded) ? group.lastError : null;

  const winnerGroup = slot.winnerGroupKey ? slot.groups.find((g) => g.key === slot.winnerGroupKey) : undefined;

  /* ------------------------------- actions ------------------------------- */

  async function handleJoin(event?: React.FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (joining || !group) return;
    const name = joinName.trim();
    if (name.length < 1) {
      setNotice({ tone: 'danger', text: 'Enter a player name before taking the seat.' });
      return;
    }
    if (openSeat < 0) {
      setNotice({ tone: 'danger', text: 'No open seat is left in this lane. Refreshing the latest state…' });
      void refetchSlot();
      return;
    }
    setJoining(true);
    setNotice(null);
    try {
      let address = '';
      let walletKind: 'burner' | 'freighter' = 'burner';

      if (joinMode === 'new') {
        setJoinStage('Creating a new test wallet in this browser…');
        const burner = await generateBurnerWallet(name);
        setWallets(addWallet(burner));
        setJoinStage('Funding it with free test XLM from Friendbot…');
        await apiFetch<{ address: string }>('/api/testnet/fund', {
          method: 'POST',
          body: JSON.stringify({ address: burner.address }),
        });
        address = burner.address;
        walletKind = 'burner';
      } else if (joinMode === 'saved') {
        const saved = unusedWallets.find((w) => w.id === effectiveSavedId);
        if (!saved) throw new Error('Choose a saved wallet on this device, or create a new test wallet.');
        address = saved.address;
        walletKind = saved.kind;
      } else {
        setJoinStage('Waiting for Freighter on Stellar testnet…');
        const conn = await connectFreighter();
        setWallets(
          addWallet({
            id: makeId(),
            label: name,
            address: conn.address,
            kind: 'freighter',
            createdAt: new Date().toISOString(),
          }),
        );
        address = conn.address;
        walletKind = 'freighter';
      }

      setJoinStage('Taking the seat…');
      const data = await apiFetch<{ slot: SlotRecord }>(`/api/slots/${slotId}/groups/${groupKey}/join`, {
        method: 'POST',
        body: JSON.stringify({ name, address, wallet: walletKind }),
      });
      applySlot(data.slot);
      const newGroup = data.slot.groups.find((g) => g.key === groupKey);
      const justFilled = Boolean(newGroup && newGroup.players.length === SEATS_PER_GROUP);
      setJoinName('');
      setJoinFormForcedOpen(false);
      setJoinMode('new');
      setSavedWalletId('');
      setNotice({
        tone: 'success',
        text: justFilled
          ? `Seat ${openSeat + 1} taken by ${name}. All four seats are filled — the atomic checkout is ready to sign.`
          : `Seat ${openSeat + 1} taken by ${name}. The ${walletKind === 'freighter' ? 'Freighter account' : 'test wallet'} is saved on this device.`,
      });
    } catch (err) {
      if (
        err instanceof ApiClientError &&
        ['slot_settled', 'group_full', 'address_in_group', 'group_locked'].includes(err.code)
      ) {
        void refetchSlot();
      }
      setNotice({ tone: 'danger', text: errorMessage(err) });
    } finally {
      setJoining(false);
      setJoinStage('');
    }
  }

  async function handleSign(wallet: LocalWallet, seat: number) {
    if (signingSeat !== null || !group?.attempt) return;
    const currentAttempt = group.attempt;
    setSigningSeat(seat);
    setSignPhase('sign');
    setNotice(null);
    try {
      let signedXdr: string;
      try {
        signedXdr = await signXdrWithWallet(wallet, currentAttempt.xdr);
      } catch (err) {
        setNotice({ tone: 'danger', text: errorMessage(err) });
        return;
      }
      setSignPhase('send');
      const data = await apiFetch<{ slot: SlotRecord; complete: boolean; submitted: boolean }>(
        `/api/slots/${slotId}/groups/${groupKey}/sign`,
        { method: 'POST', body: JSON.stringify({ seat, signedXdr }) },
      );
      applySlot(data.slot);
      const updatedGroup = data.slot.groups.find((g) => g.key === groupKey);
      if (updatedGroup?.status === 'won') {
        setNotice({ tone: 'success', text: `Group ${groupKey} won the court! The checkout landed on Stellar testnet.` });
      } else if (updatedGroup?.status === 'lost') {
        setNotice({ tone: 'info', text: `Group ${groupKey} missed the court — nobody was charged.` });
      } else if (updatedGroup?.lastError) {
        setNotice(null);
      } else if (data.complete) {
        setNotice({ tone: 'info', text: 'Fourth signature in. Sending the checkout to Stellar testnet…' });
      } else {
        const count = updatedGroup?.attempt ? Object.keys(updatedGroup.attempt.signatures).length : 0;
        setNotice({
          tone: 'success',
          text: `Signature recorded for seat ${seat + 1}. ${count} of ${SEATS_PER_GROUP} signatures collected.`,
        });
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (
          ['attempt_refreshed', 'attempt_changed', 'attempt_expired', 'seat_changed', 'slot_settled', 'group_closed', 'group_locked'].includes(
            err.code,
          )
        ) {
          await refetchSlot();
          setNotice({ tone: 'info', text: err.message });
        } else {
          setNotice({ tone: 'danger', text: err.message });
        }
      } else {
        setNotice({ tone: 'danger', text: errorMessage(err) });
      }
    } finally {
      setSigningSeat(null);
      setSignPhase('sign');
    }
  }

  async function handleRefreshAttempt() {
    if (refreshingAttempt) return;
    setRefreshingAttempt(true);
    setNotice(null);
    try {
      const data = await apiFetch<{ slot: SlotRecord }>(`/api/slots/${slotId}/groups/${groupKey}/refresh`, {
        method: 'POST',
      });
      applySlot(data.slot);
      setNotice({
        tone: 'info',
        text: 'Fresh checkout built with a new signing window. All four seats sign this version — nobody was charged.',
      });
    } catch (err) {
      setNotice({ tone: 'danger', text: errorMessage(err) });
    } finally {
      setRefreshingAttempt(false);
    }
  }

  async function handleSubmitNow() {
    if (submittingNow) return;
    setSubmittingNow(true);
    setNotice(null);
    try {
      const data = await apiFetch<{ slot: SlotRecord }>(`/api/slots/${slotId}/groups/${groupKey}/submit`, {
        method: 'POST',
      });
      applySlot(data.slot);
      const updatedGroup = data.slot.groups.find((g) => g.key === groupKey);
      if (updatedGroup?.status === 'won') {
        setNotice({ tone: 'success', text: `Group ${groupKey} won the court!` });
      } else if (updatedGroup?.status === 'lost') {
        setNotice({ tone: 'info', text: `Group ${groupKey} missed the court — nobody was charged.` });
      } else if (updatedGroup?.status === 'ready') {
        setNotice({
          tone: 'info',
          text: updatedGroup.lastError?.message ?? 'The checkout is still waiting to land. Try again in a moment.',
        });
      }
    } catch (err) {
      setNotice({ tone: 'danger', text: errorMessage(err) });
      void refetchSlot();
    } finally {
      setSubmittingNow(false);
    }
  }

  async function handleTopUp(address: string) {
    if (toppingUp) return;
    setToppingUp(true);
    setNotice(null);
    try {
      const res = await apiFetch<{ address: string; balanceXlm?: string; fundedBy?: string }>('/api/testnet/fund', {
        method: 'POST',
        body: JSON.stringify({ address, topUp: true }),
      });
      if (attempt) setTopUpDoneAttempt(attempt.index);
      setBaselineAttempt(null);
      await fetchBalances(false);
      setNotice({
        tone: 'success',
        text: `Added 200 free test XLM to ${shortAddress(address, 6, 5)}.${
          res.balanceXlm ? ` Balance is now ${formatXlm(res.balanceXlm)} test XLM.` : ''
        } Sign the fresh checkout to try again — all four seats re-sign the new version.`,
      });
    } catch (err) {
      setNotice({ tone: 'danger', text: errorMessage(err) });
    } finally {
      setToppingUp(false);
    }
  }

  async function handleRefreshBalances() {
    await fetchBalances(true);
  }

  /* ------------------------------ render bits ----------------------------- */

  const header = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Link
          href={`/slots/${slotId}`}
          className="pressable inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-ink-muted hover:text-ink"
        >
          <ArrowRight aria-hidden="true" className="h-4 w-4 rotate-180" />
          Court board
        </Link>
        <span className="font-mono text-xs text-ink-muted">Slot {slot.id}</span>
      </div>

      <div className="mt-1 flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div>
          <h1 className="font-display text-[28px] leading-[1.03] tracking-[-0.01em] text-ink md:text-[40px]">
            Group {groupKey} <span className="text-ink-muted">·</span> {slot.court}
          </h1>
          <p className="mt-1.5 text-base text-ink-muted">
            {slot.venueName} <span aria-hidden="true">·</span> {when.full}
          </p>
        </div>
        <StatusPill tone={groupPillTone(group)}>{groupStatusLabel(group)}</StatusPill>
      </div>

      <section
        aria-label={`Race status: Group A versus Group B at ${slot.court}`}
        className="on-court mt-4 overflow-hidden rounded-base border-2 border-court-deep bg-court text-white"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-white/15 px-4 py-2.5 text-xs md:px-5">
          <span className="font-semibold text-white/85">
            {slot.court} · {slot.venueName} · {when.date} {when.time}
          </span>
          <span className="tabular text-white/70">{slot.priceXlm} test XLM per player · free test money</span>
        </div>
        <div className="grid sm:grid-cols-2">
          {GROUP_KEYS.map((key) => {
            const lane = slot.groups.find((g) => g.key === key);
            const laneStates = groupSeatStates(lane, slot.status);
            const isThisLane = key === groupKey;
            return (
              <div
                key={key}
                className={cx(
                  'px-4 py-3 md:px-5',
                  key === 'B' && 'border-t border-white/15 sm:border-l sm:border-t-0',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <span className="font-display text-base leading-none text-white">Group {key}</span>
                    {isThisLane ? (
                      <span className="rounded-full bg-ball px-2 py-0.5 text-[11px] font-semibold leading-none text-ink">
                        This lane
                      </span>
                    ) : null}
                  </span>
                  <span className="text-right text-xs font-semibold text-white/85">
                    {lane ? groupStatusLabel(lane) : 'Not opened'}
                  </span>
                </div>
                <div className="mt-2.5 flex min-h-9 items-center justify-between gap-3">
                  <span className="flex items-center gap-1.5" aria-hidden="true">
                    {laneStates.map((state, i) => (
                      <span key={i} className={dotClassFor(state)} />
                    ))}
                  </span>
                  {!isThisLane ? (
                    lane ? (
                      <Link
                        href={`/slots/${slotId}/g/${key}`}
                        className="pressable inline-flex min-h-9 items-center gap-1 rounded-base px-1 text-xs font-semibold text-ball underline decoration-ball/40 underline-offset-4 hover:text-white hover:decoration-white"
                      >
                        Open Group {key}
                        <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                      </Link>
                    ) : (
                      <span className="text-xs text-white/60">Waiting to be opened</span>
                    )
                  ) : (
                    <span className="text-xs text-white/60">You are on this page</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );

  const noticeBlock = notice ? (
    <div
      role={notice.tone === 'danger' ? 'alert' : 'status'}
      className={cx(
        'rounded-base border p-3 text-sm leading-relaxed',
        notice.tone === 'danger'
          ? 'border-danger/30 bg-danger-tint text-danger'
          : notice.tone === 'success'
            ? 'border-success/25 bg-success-tint text-ink'
            : 'border-line-strong bg-canvas text-ink',
      )}
    >
      <span className="font-semibold">{notice.text}</span>
    </div>
  ) : null;

  /* ------------------------------ settled view ----------------------------- */

  if (settledView) {
    return (
      <div className="mx-auto w-full max-w-[920px] px-4 pb-4 pt-5 md:px-8 md:pt-7">
        {header}
        <div className="mt-5 space-y-4">
          {noticeBlock}
          {group.status === 'won' ? (
            <WinReceipt
              slot={slot}
              group={group}
              balances={balances}
              baselines={baselines}
              localAddresses={localAddresses}
              onRefreshBalances={handleRefreshBalances}
              refreshingBalances={refreshingBalances}
            />
          ) : (
            <LostReceipt
              slot={slot}
              group={group}
              balances={balances}
              baselines={baselines}
              localAddresses={localAddresses}
              onRefreshBalances={handleRefreshBalances}
              refreshingBalances={refreshingBalances}
            />
          )}
        </div>
      </div>
    );
  }

  /* ------------------------------ active view ------------------------------ */

  const roster =
    localSeats.length > 0 ? (
      <ul className="space-y-2" aria-label="Seats held by this browser">
        {localSeats.map(({ player, wallet }) => {
          const signed = Boolean(attempt?.signatures[String(player.seat)]);
          return (
            <li
              key={player.seat}
              className="flex items-center justify-between gap-3 rounded-base border border-line bg-canvas px-3 py-2.5"
            >
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-ink">
                  {player.name} <span className="font-normal text-ink-muted">· seat {player.seat + 1}</span>
                </div>
                <div className="truncate font-mono text-[11px] text-ink-muted" title={player.address}>
                  {shortAddress(wallet.address, 6, 5)} · {wallet.kind === 'freighter' ? 'Freighter' : 'test burner wallet'}
                </div>
              </div>
              {signed ? (
                <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-ink">
                  <Check aria-hidden="true" className="h-3.5 w-3.5 text-success" />
                  Signed
                </span>
              ) : (
                <span className="shrink-0 text-xs font-semibold text-ink-muted">Needs signature</span>
              )}
            </li>
          );
        })}
      </ul>
    ) : null;

  const shareBlock =
    slot.status === 'open' && group.status === 'collecting' ? (
      <div className="mt-4 border-t border-line pt-4">
        <h3 className="text-sm font-bold text-ink">Invite players to Group {groupKey}</h3>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
          Each player opens this lane link on their own device and takes a seat with their own testnet wallet. Four seats,
          four signatures, one atomic checkout.
        </p>
        {pageUrl ? (
          <div className="mt-2 flex items-start gap-2">
            <code className="min-w-0 flex-1 break-anywhere rounded-base border border-line bg-canvas px-3 py-2 font-mono text-xs leading-relaxed text-ink">
              {pageUrl}
            </code>
            <CopyButton value={pageUrl} label="lane link" />
          </div>
        ) : (
          <p className="mt-2 text-[13px] text-ink-muted">Preparing lane link…</p>
        )}
      </div>
    ) : null;

  const joinForm = (
    <form onSubmit={handleJoin} noValidate className="mt-4">
      <div>
        <label htmlFor="join-name" className={labelClass}>
          Player name
        </label>
        <input
          id="join-name"
          type="text"
          autoComplete="off"
          value={joinName}
          onChange={(e) => {
            setJoinName(e.target.value);
            if (notice?.tone === 'danger') setNotice(null);
          }}
          maxLength={24}
          disabled={joining}
          placeholder={localSeats.length > 0 ? 'Test player name' : 'e.g. Ada'}
          className={cx(inputClass, 'mt-1.5')}
          required
        />
      </div>

      <fieldset className="mt-4">
        <legend className={labelClass}>Wallet for this seat</legend>
        <div className="mt-2 space-y-2">
          <div
            className={cx(
              'rounded-base border p-3',
              joinMode === 'new' ? 'border-court bg-court-tint' : 'border-line-strong bg-surface hover:border-ink',
            )}
          >
            <div className="flex items-start gap-3">
              <input
                id="join-wallet-new"
                type="radio"
                name="joinWalletMode"
                checked={joinMode === 'new'}
                onChange={() => {
                  setJoinMode('new');
                  if (notice?.tone === 'danger') setNotice(null);
                }}
                disabled={joining}
                className="mt-1 h-4 w-4 shrink-0 accent-[#0F4C75]"
              />
              <label htmlFor="join-wallet-new" className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-bold text-ink">New test wallet</span>
                <span className="mt-0.5 block text-[13px] leading-relaxed text-ink-muted">
                  Creates a burner wallet in this browser and funds it with free test XLM from Friendbot. Best for demos and
                  first-time players.
                </span>
              </label>
            </div>
          </div>

          {unusedWallets.length > 0 ? (
            <div
              className={cx(
                'rounded-base border p-3',
                joinMode === 'saved' ? 'border-court bg-court-tint' : 'border-line-strong bg-surface hover:border-ink',
              )}
            >
              <div className="flex items-start gap-3">
                <input
                  id="join-wallet-saved"
                  type="radio"
                  name="joinWalletMode"
                  checked={joinMode === 'saved'}
                  onChange={() => setJoinMode('saved')}
                  disabled={joining}
                  className="mt-1 h-4 w-4 shrink-0 accent-[#0F4C75]"
                />
                <label htmlFor="join-wallet-saved" className="min-w-0 flex-1 cursor-pointer">
                  <span className="block text-sm font-bold text-ink">Saved wallet on this device</span>
                  <span className="mt-0.5 block text-[13px] leading-relaxed text-ink-muted">
                    Reuse a testnet wallet already stored in this browser. Each seat still needs a different address.
                  </span>
                </label>
              </div>
              {joinMode === 'saved' ? (
                <div className="mt-3 pl-7">
                  <label htmlFor="join-saved-select" className="sr-only">
                    Choose a saved wallet
                  </label>
                  <select
                    id="join-saved-select"
                    value={effectiveSavedId}
                    onChange={(e) => setSavedWalletId(e.target.value)}
                    disabled={joining}
                    className={cx(inputClass, 'font-mono text-sm')}
                  >
                    {unusedWallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.label} · {shortAddress(w.address, 5, 4)} ({w.kind === 'freighter' ? 'Freighter' : 'burner'})
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>
          ) : null}

          <div
            className={cx(
              'rounded-base border p-3',
              joinMode === 'freighter' ? 'border-court bg-court-tint' : 'border-line-strong bg-surface hover:border-ink',
            )}
          >
            <div className="flex items-start gap-3">
              <input
                id="join-wallet-freighter"
                type="radio"
                name="joinWalletMode"
                checked={joinMode === 'freighter'}
                onChange={() => {
                  setJoinMode('freighter');
                  if (notice?.tone === 'danger') setNotice(null);
                }}
                disabled={joining}
                className="mt-1 h-4 w-4 shrink-0 accent-[#0F4C75]"
              />
              <label htmlFor="join-wallet-freighter" className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-bold text-ink">Freighter</span>
                <span className="mt-0.5 block text-[13px] leading-relaxed text-ink-muted">
                  Use your own Stellar testnet account in the Freighter extension. It will ask you to connect and later to
                  approve the checkout.
                </span>
              </label>
            </div>
          </div>
        </div>
      </fieldset>

      <button type="submit" disabled={joining} className={cx(btnPrimary, 'mt-4 min-h-12 w-full px-4 text-base')}>
        {joining ? (
          <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
        ) : joinMode === 'new' ? (
          <Plus aria-hidden="true" className="h-4 w-4" />
        ) : null}
        {joining
          ? joinStage || 'Working…'
          : joinMode === 'new'
            ? `Get test wallet & take seat ${openSeat + 1}`
            : joinMode === 'saved'
              ? `Take seat ${openSeat + 1} with saved wallet`
              : `Connect Freighter & take seat ${openSeat + 1}`}
      </button>
      {localSeats.length > 0 ? (
        <button
          type="button"
          onClick={() => {
            setJoinFormForcedOpen(false);
            setJoinName('');
            setNotice(null);
          }}
          disabled={joining}
          className={cx(btnSecondary, 'mt-2 w-full')}
        >
          Cancel
        </button>
      ) : null}
      <p className="mt-2 text-xs leading-relaxed text-ink-muted">
        Free test XLM only — worth nothing and cannot be exchanged. Each seat must use a different Stellar address.
      </p>
    </form>
  );

  /* --------------------------- checkout panel --------------------------- */

  const lastError = displayedError;

  const checkoutPanel = (() => {
    if (!attempt && !(group.status === 'collecting' && players.length === SEATS_PER_GROUP)) return null;

    return (
      <section aria-labelledby="checkout-heading" className={cx(panelClass, 'p-4 md:p-6')}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="checkout-heading" className="font-display text-xl leading-tight text-ink md:text-2xl">
              Group {groupKey} checkout
            </h2>
            <p className="mt-1 max-w-[64ch] text-sm leading-relaxed text-ink-muted">
              One atomic transaction: claim the 1-stroop slot lock, then send four {slot.priceXlm} test XLM shares straight
              to {slot.venueName}.
            </p>
          </div>
          {attempt ? (
            <span className="rounded-sm border border-line-strong bg-canvas px-2 py-1 font-mono text-[11px] text-ink-muted">
              Checkout #{attempt.index}
            </span>
          ) : null}
        </div>

        {attempt ? (
          <>
            <div className="mt-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-ink">Signatures</h3>
                <span className="tabular font-mono text-xs text-ink-muted" aria-live="polite">
                  {signedCount} of {SEATS_PER_GROUP} collected
                </span>
              </div>
              <ul className="mt-2.5 space-y-2" aria-label="Checkout signature progress">
                {players.map((player) => {
                  const sig = attempt.signatures[String(player.seat)];
                  return (
                    <li
                      key={player.seat}
                      className={cx(
                        'flex items-center justify-between gap-3 rounded-base border px-3 py-2.5',
                        sig ? 'border-success/25 bg-success-tint/60' : 'border-line bg-canvas',
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-sm border border-line-strong bg-surface font-mono text-[11px]">
                          {player.seat + 1}
                        </span>
                        <span className="truncate text-sm font-semibold text-ink">{player.name}</span>
                        {localAddresses.has(player.address) ? (
                          <span className="shrink-0 rounded-full bg-court px-2 py-0.5 text-[11px] font-semibold leading-none text-white">
                            You
                          </span>
                        ) : null}
                      </span>
                      {sig ? (
                        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-ink">
                          <Check aria-hidden="true" className="h-3.5 w-3.5 text-success" />
                          Signed
                        </span>
                      ) : (
                        <span className="shrink-0 text-xs font-semibold text-ink-muted">Waiting</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-base bg-canvas px-3 py-2.5 text-sm">
              <span className="inline-flex items-center gap-1.5 text-ink-muted">
                <Clock3 aria-hidden="true" className="h-4 w-4" />
                {expiredNow ? 'Signing window closed' : 'Signatures valid for'}
              </span>
              {expiredNow ? (
                <span className="font-semibold text-danger">Build a fresh checkout</span>
              ) : (
                <span className="tabular font-mono font-medium text-ink">
                  {now > 0 ? fmtCountdown(Date.parse(attempt.expiresAt) - now) : `up to ${Math.round(ATTEMPT_TTL_SECONDS / 60)} min`}
                </span>
              )}
            </div>

            {group.status === 'ready' ? (
              <div className="mt-4">
                <Callout
                  tone="ball"
                  icon={<Info aria-hidden="true" className="h-4 w-4 text-ink" />}
                  title="All four signatures are collected"
                >
                  {group.lastError?.code === 'network_uncertain'
                    ? 'The last network response was unclear. Sending the same signed checkout again is safe — it can never charge a player twice.'
                    : 'The checkout is signed and ready. Send it from the action panel to enter the race for the court.'}
                </Callout>
              </div>
            ) : null}

            {group.status === 'submitting' ? (
              <div className="mt-4 flex items-start gap-3 rounded-base border border-court/30 bg-court-tint p-3.5" aria-live="polite">
                <LoaderCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-court motion-reduce:animate-none" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-bold text-ink">Sending to Stellar testnet…</div>
                  <p className="mt-0.5 text-sm leading-relaxed text-ink-muted">
                    Waiting for the ledger to confirm this checkout. It usually takes 5–8 seconds.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void refetchSlot()}
                  className={cx(btnSecondary, 'min-h-10 shrink-0 px-3')}
                >
                  Check now
                </button>
              </div>
            ) : null}

            <details className="group mt-4 rounded-base border border-line bg-canvas">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden">
                See exactly what this transaction does
                <ChevronDown
                  aria-hidden="true"
                  className="h-4 w-4 shrink-0 text-ink-muted transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none"
                />
              </summary>
              <div className="border-t border-line px-3 py-3.5">
                <ol className="space-y-2 text-sm leading-relaxed text-ink">
                  <li>
                    <span className="font-semibold">1.</span> Claim the 1-stroop slot lock, signed by the claim agent (
                    <span className="font-mono text-xs">{shortAddress(slot.claimAgent, 5, 4)}</span>).
                  </li>
                  {players.map((p, i) => (
                    <li key={p.seat}>
                      <span className="font-semibold">{i + 2}.</span> Pay {slot.priceXlm} test XLM to{' '}
                      <span className="font-mono text-xs">{shortAddress(slot.venue, 5, 4)}</span>, signed by {p.name} (
                      <span className="font-mono text-xs">{shortAddress(p.address, 5, 4)}</span>).
                    </li>
                  ))}
                </ol>
                <dl className="mt-3.5 grid gap-1.5 border-t border-line pt-3 text-[13px]">
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                    <dt className="text-ink-muted">Fee channel (pays the network fee)</dt>
                    <dd className="font-mono text-ink">{shortAddress(group.channel, 6, 5)}</dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                    <dt className="text-ink-muted">Network fee cap (5 operations)</dt>
                    <dd className="font-mono text-ink">
                      {(Number(attempt.fee) * (1 + SEATS_PER_GROUP)).toLocaleString('en-US')} stroops
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                    <dt className="text-ink-muted">Memo (terms hash)</dt>
                    <dd className="font-mono text-ink" title={slot.termsHash}>
                      {shortHash(slot.termsHash, 8, 6)}
                    </dd>
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5">
                    <dt className="text-ink-muted">Transaction hash</dt>
                    <dd className="font-mono text-ink" title={attempt.hash}>
                      {shortHash(attempt.hash, 8, 6)}
                    </dd>
                  </div>
                </dl>
                <p className="mt-3 text-[13px] leading-relaxed text-ink-muted">
                  Stellar applies all five operations or none. If a player cannot cover their share or the lock was already
                  claimed, nothing moves. The group&apos;s fee channel pays the network fee even when a checkout fails —
                  players never do.
                </p>
              </div>
            </details>
          </>
        ) : (
          <p className="mt-4 rounded-base border border-line bg-canvas p-4 text-sm leading-relaxed text-ink-muted">
            All four seats are filled. The checkout still needs to be assembled; use the button in the action panel to build
            it.
          </p>
        )}

        {lastError ? (
          <div className="mt-4">
            <Callout
              tone={lastError.code === 'network_uncertain' ? 'neutral' : 'danger'}
              icon={<ShieldCheck aria-hidden="true" className="h-4 w-4" />}
              title={
                lastError.code === 'network_uncertain'
                  ? 'Network response was unclear'
                  : 'Checkout rolled back — nobody was charged'
              }
            >
              <p>{lastError.message}</p>
              {lastError.code === 'underfunded' && localUnderfunded ? (
                <p className="mt-1.5">
                  Use the top-up button in the action panel to add 200 free test XLM to {localUnderfunded.name}&apos;s test
                  wallet. Then all four seats sign the fresh checkout.
                </p>
              ) : lastError.code === 'underfunded' && undfundedSeatName ? (
                <p className="mt-1.5">
                  Ask {undfundedSeatName} to top up their testnet wallet. Once topped up, all four seats sign the fresh
                  checkout.
                </p>
              ) : null}
              {lastError.code !== 'network_uncertain' && lastError.txHash ? (
                <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[13px] text-ink-muted">
                    {lastError.code === 'underfunded' ? 'Rejected transaction' : 'Failed transaction'}:
                  </span>
                  <HashLinkInline hash={lastError.txHash} />
                </p>
              ) : null}
            </Callout>
          </div>
        ) : null}
      </section>
    );
  })();

  /* ----------------------------- action panel ----------------------------- */

  const actionPanel = (() => {
    // Sending / signed & ready
    if (group.status === 'submitting') {
      return (
        <div className={cx(panelClass, 'p-4 md:p-5')}>
          <h2 className="font-display text-xl leading-tight text-ink">Checkout is on its way</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            All four signatures are in. Last Court is waiting for Stellar testnet to confirm the transaction. This usually
            takes 5–8 seconds.
          </p>
          <div className="mt-4 flex items-center gap-2 rounded-base bg-canvas px-3 py-3 text-sm font-semibold text-ink" aria-live="polite">
            <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin text-court motion-reduce:animate-none" />
            Waiting for Stellar testnet…
          </div>
          <p className="mt-3 text-[13px] leading-relaxed text-ink-muted">
            You can leave this page. The result is written to the court board as soon as the ledger confirms.
          </p>
        </div>
      );
    }

    if (group.status === 'ready') {
      return (
        <div className={cx(panelClass, 'p-4 md:p-5')}>
          <h2 className="font-display text-xl leading-tight text-ink">All four signatures are in</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            {group.lastError?.code === 'network_uncertain'
              ? 'The last network response was unclear. Re-sending the same signed checkout is safe: it can never charge a player twice.'
              : 'The atomic checkout is signed. Send it to Stellar testnet to enter the race for the court.'}
          </p>
          {roster ? <div className="mt-4">{roster}</div> : null}
          <button
            type="button"
            onClick={handleSubmitNow}
            disabled={submittingNow}
            className={cx(btnPrimary, 'mt-4 min-h-12 w-full px-4 text-base')}
          >
            {submittingNow ? (
              <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
            ) : (
              <Send aria-hidden="true" className="h-4 w-4" />
            )}
            {submittingNow ? 'Sending to Stellar testnet…' : 'Send signed checkout to Stellar'}
          </button>
          <p className="mt-2 text-xs leading-relaxed text-ink-muted">
            Either Group {groupKey} wins the court or the whole checkout rolls back. Nobody is charged if it loses.
          </p>
        </div>
      );
    }

    // Collecting
    if (!hasOpenSeat) {
      // Lane full
      if (!attempt) {
        return (
          <div className={cx(panelClass, 'p-4 md:p-5')}>
            <h2 className="font-display text-xl leading-tight text-ink">Build the group checkout</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              All four seats are filled. Assemble the unsigned transaction that claims the slot lock and carries the four
              payments so each player can sign it.
            </p>
            <button
              type="button"
              onClick={handleRefreshAttempt}
              disabled={refreshingAttempt}
              className={cx(btnPrimary, 'mt-4 min-h-12 w-full px-4 text-base')}
            >
              {refreshingAttempt ? (
                <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
              ) : (
                <RefreshCw aria-hidden="true" className="h-4 w-4" />
              )}
              {refreshingAttempt ? 'Building checkout…' : 'Build checkout'}
            </button>
          </div>
        );
      }

      if (expiredNow) {
        return (
          <div className={cx(panelClass, 'p-4 md:p-5')}>
            <h2 className="font-display text-xl leading-tight text-ink">Signing window closed</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              This checkout&apos;s {Math.round(ATTEMPT_TTL_SECONDS / 60)}-minute signing window ended. Build a fresh checkout
              with new time bounds and fresh signatures; nobody was charged.
            </p>
            {roster ? <div className="mt-4">{roster}</div> : null}
            <button
              type="button"
              onClick={handleRefreshAttempt}
              disabled={refreshingAttempt}
              className={cx(btnPrimary, 'mt-4 min-h-12 w-full px-4 text-base')}
            >
              {refreshingAttempt ? (
                <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
              ) : (
                <RefreshCw aria-hidden="true" className="h-4 w-4" />
              )}
              {refreshingAttempt ? 'Building fresh checkout…' : 'Refresh checkout'}
            </button>
            <p className="mt-2 text-xs leading-relaxed text-ink-muted">No signatures from the expired checkout carry over.</p>
          </div>
        );
      }

      if (needsTopUp && localUnderfunded) {
        return (
          <div className={cx(panelClass, 'p-4 md:p-5')}>
            <h2 className="font-display text-xl leading-tight text-ink">Top up {localUnderfunded.name}&apos;s test wallet</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              The checkout rolled back because {localUnderfunded.name}&apos;s test wallet could not cover the{' '}
              {slot.priceXlm} test XLM share. Stellar moved nothing. Add 200 free test XLM, then sign the fresh checkout.
            </p>
            {roster ? <div className="mt-4">{roster}</div> : null}
            <button
              type="button"
              onClick={() => handleTopUp(localUnderfunded.address)}
              disabled={toppingUp}
              className={cx(btnPrimary, 'mt-4 min-h-12 w-full px-4 text-base')}
            >
              {toppingUp ? (
                <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
              ) : (
                <Plus aria-hidden="true" className="h-4 w-4" />
              )}
              {toppingUp ? 'Sending 200 test XLM…' : 'Top up test wallet (+200 test XLM)'}
            </button>
            <div className="mt-3 space-y-2">
              {localUnsigned.map(({ player, wallet }) => (
                <button
                  key={player.seat}
                  type="button"
                  onClick={() => void handleSign(wallet, player.seat)}
                  disabled={signingSeat !== null}
                  className={cx(btnSecondary, 'w-full')}
                >
                  {signingSeat === player.seat ? (
                    <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <PenLine aria-hidden="true" className="h-4 w-4" />
                  )}
                  {signingSeat === player.seat
                    ? signPhase === 'send'
                      ? 'Verifying & sending…'
                      : 'Waiting for wallet…'
                    : `Sign as ${player.name} after topping up`}
                </button>
              ))}
            </div>
          </div>
        );
      }

      if (localUnsigned.length > 0) {
        const [first, ...rest] = localUnsigned;
        return (
          <div className={cx(panelClass, 'p-4 md:p-5')}>
            <h2 className="font-display text-xl leading-tight text-ink">
              {localUnsigned.length === 1 ? 'Your signature is needed' : 'Sign your seats'}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              {signedCount} of {SEATS_PER_GROUP} players have signed. Review the {slot.priceXlm} test XLM share, then sign
              once in your wallet.
            </p>
            {roster ? <div className="mt-4">{roster}</div> : null}

            <button
              type="button"
              onClick={() => void handleSign(first.wallet, first.player.seat)}
              disabled={signingSeat !== null}
              className={cx(btnPrimary, 'mt-4 min-h-12 w-full px-4 text-base')}
            >
              {signingSeat === first.player.seat ? (
                <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
              ) : (
                <PenLine aria-hidden="true" className="h-4 w-4" />
              )}
              {signingSeat === first.player.seat
                ? signPhase === 'send'
                  ? 'Verifying & sending checkout…'
                  : first.wallet.kind === 'freighter'
                    ? 'Approve in Freighter…'
                    : 'Signing in this browser…'
                : `Sign ${slot.priceXlm} test XLM as ${first.player.name}`}
            </button>

            {rest.map(({ player, wallet }) => (
              <button
                key={player.seat}
                type="button"
                onClick={() => void handleSign(wallet, player.seat)}
                disabled={signingSeat !== null}
                className={cx(btnSecondary, 'mt-2 w-full')}
              >
                {signingSeat === player.seat ? (
                  <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                ) : (
                  <PenLine aria-hidden="true" className="h-4 w-4" />
                )}
                {signingSeat === player.seat
                  ? signPhase === 'send'
                    ? 'Verifying & sending checkout…'
                    : 'Waiting for wallet…'
                  : `Also sign as ${player.name} (seat ${player.seat + 1})`}
              </button>
            ))}

            <p className="mt-3 text-xs leading-relaxed text-ink-muted">
              One signature approves one transaction. It moves {slot.priceXlm} test XLM only if Group {groupKey} wins the
              court; a losing checkout leaves every player&apos;s balance untouched.
              {localUnsigned.some((s) => s.wallet.kind === 'freighter')
                ? ' Freighter will ask you to approve on Stellar testnet.'
                : ''}
            </p>
            {signingSeat === null && localUnsigned.length > 1 ? (
              <p className="mt-2 text-xs leading-relaxed text-ink-muted">
                This device holds several seats. Sign them one after another; each is sent to the server separately and the
                checkout goes out when all four seats have signed.
              </p>
            ) : null}
          </div>
        );
      }

      // No local unsigned seats left, lane full
      if (localSeats.length > 0) {
        return (
          <div className={cx(panelClass, 'p-4 md:p-5')}>
            <h2 className="font-display text-xl leading-tight text-ink">
              {localSeats.length === 1 ? 'You’re signed' : 'Your seats are signed'}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              {signedCount < SEATS_PER_GROUP
                ? `${signedCount} of ${SEATS_PER_GROUP} signatures collected. Waiting for the other ${
                    SEATS_PER_GROUP - signedCount === 1 ? 'player' : 'players'
                  } to sign before the ${Math.round(ATTEMPT_TTL_SECONDS / 60)}-minute window closes.`
                : 'All four signatures are collected. The checkout is being sent to Stellar testnet.'}
            </p>
            {roster ? <div className="mt-4">{roster}</div> : null}
            {signedCount >= SEATS_PER_GROUP ? (
              <button
                type="button"
                onClick={handleSubmitNow}
                disabled={submittingNow}
                className={cx(btnPrimary, 'mt-4 min-h-12 w-full px-4 text-base')}
              >
                {submittingNow ? (
                  <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
                ) : (
                  <Send aria-hidden="true" className="h-4 w-4" />
                )}
                {submittingNow ? 'Sending to Stellar testnet…' : 'Send signed checkout to Stellar'}
              </button>
            ) : (
              <div className="mt-4 flex items-center gap-2 rounded-base bg-canvas px-3 py-3 text-sm font-semibold text-ink" aria-live="polite">
                <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin text-court motion-reduce:animate-none" />
                Waiting for the remaining {SEATS_PER_GROUP - signedCount} signature
                {SEATS_PER_GROUP - signedCount === 1 ? '' : 's'}…
              </div>
            )}
          </div>
        );
      }

      // Viewer holds no seat and lane is full
      return (
        <div className={cx(panelClass, 'p-4 md:p-5')}>
          <h2 className="font-display text-xl leading-tight text-ink">Group {groupKey}&apos;s four seats are taken</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            This browser doesn&apos;t hold a seat in this lane. {signedCount < SEATS_PER_GROUP
              ? `${signedCount} of ${SEATS_PER_GROUP} players have signed so far.`
              : 'All four players have signed; the checkout is on its way to Stellar.'}{' '}
            {otherHasSpace
              ? `Group ${otherKey} still has open seats, or you can watch the court board for the result.`
              : 'Watch the court board for the result, or open the other lane.'}
          </p>
          <div className="mt-4 flex flex-col gap-2">
            {otherHasSpace ? (
              <Link href={`/slots/${slotId}/g/${otherKey}`} className={cx(btnPrimary, 'min-h-12 text-base')}>
                Take a seat in Group {otherKey}
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            ) : (
              <Link href={`/slots/${slotId}`} className={cx(btnPrimary, 'min-h-12 text-base')}>
                Open the court board
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            )}
            <Link href={`/slots/${slotId}`} className={btnSecondary}>
              See the full court board
            </Link>
          </div>
        </div>
      );
    }

    // Lane has open seats
    if (localSeats.length === 0) {
      return (
        <div className={cx(panelClass, 'p-4 md:p-5')}>
          <div className="flex items-start justify-between gap-2">
            <h2 className="font-display text-xl leading-tight text-ink">Take seat {openSeat + 1} in Group {groupKey}</h2>
            <Users aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-court" />
          </div>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            {players.length === 0
              ? 'Be the first player in this lane. Your seat is held by this browser’s test wallet, and you sign the group checkout once four seats are filled.'
              : `${players.length} of ${SEATS_PER_GROUP} seats are taken. Join with your own testnet wallet; the checkout is built when the fourth player sits down.`}
          </p>
          {!walletsReady ? (
            <p className="mt-4 text-sm text-ink-muted" aria-live="polite">
              Checking this device for test wallets…
            </p>
          ) : showJoinForm ? (
            joinForm
          ) : (
            <button
              type="button"
              onClick={() => setJoinFormForcedOpen(true)}
              className={cx(btnPrimary, 'mt-4 min-h-12 w-full px-4 text-base')}
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
              Take seat {openSeat + 1} in Group {groupKey}
            </button>
          )}
        </div>
      );
    }

    // Local seats exist, seats still open
    return (
      <div className={cx(panelClass, 'p-4 md:p-5')}>
        <h2 className="font-display text-xl leading-tight text-ink">
          {localSeats.length === 1
            ? `You hold a seat in Group ${groupKey}`
            : `You hold ${localSeats.length} seats in Group ${groupKey}`}
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-ink-muted">
          {SEATS_PER_GROUP - players.length} more {SEATS_PER_GROUP - players.length === 1 ? 'seat is' : 'seats are'} needed
          before the checkout is built. Nobody can sign yet, and nothing can be charged.
        </p>
        <div className="mt-4">{roster}</div>

        {showJoinForm ? (
          <>
            <div className="mt-4 border-t border-line pt-4">
              <h3 className="text-sm font-bold text-ink">Add another test player on this device</h3>
              <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
                Great for a demo: each extra player gets a separate burner wallet and seat in this browser. On a real
                phone, the next player should instead open the lane link below.
              </p>
            </div>
            {joinForm}
          </>
        ) : (
          <button
            type="button"
            onClick={() => {
              setJoinName(`Player ${openSeat + 1}`);
              setJoinMode('new');
              setJoinFormForcedOpen(true);
              setNotice(null);
            }}
            className={cx(btnPrimary, 'mt-4 min-h-12 w-full px-4 text-base')}
          >
            <Plus aria-hidden="true" className="h-4 w-4" />
            Add another test player in this browser
          </button>
        )}
        <p className="mt-2 text-xs leading-relaxed text-ink-muted">
          Filling seats for a demo? Add three more test players here, then sign once as each of them. Real groups share the
          lane link and each player joins from their own phone.
        </p>
      </div>
    );
  })();

  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 pb-4 pt-5 md:px-8 md:pt-7">
      {header}

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,1.32fr)_minmax(0,0.88fr)]">
        <div className="flex flex-col gap-5">
          <section aria-labelledby="seats-heading" className={cx(panelClass, 'p-4 md:p-6')}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 id="seats-heading" className="font-display text-xl leading-tight text-ink md:text-2xl">
                  Seats in Group {groupKey}
                </h2>
                <p className="mt-1 max-w-[62ch] text-sm leading-relaxed text-ink-muted">
                  Each seat is one player, one Stellar testnet wallet and one signature. No captain fronts the money.
                </p>
              </div>
              <span className="tabular font-mono text-xs text-ink-muted">{players.length} of {SEATS_PER_GROUP} filled</span>
            </div>

            <ol className="mt-4 grid gap-3 sm:grid-cols-2" aria-label={`Group ${groupKey} seats`}>
              {states.map((state, seat) => {
                const player = players.find((p) => p.seat === seat);
                return (
                  <SeatCard
                    key={seat}
                    seat={seat}
                    player={player}
                    state={state}
                    isLocal={Boolean(player && localAddresses.has(player.address))}
                    settled={false}
                    balanceXlm={player ? balances[player.address]?.balanceXlm : undefined}
                  />
                );
              })}
            </ol>
          </section>

          {checkoutPanel}

          <div className="rounded-base border border-line bg-canvas p-4 md:p-5">
            <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
              <ShieldCheck aria-hidden="true" className="h-4 w-4 text-court" />
              Why the losing group pays nothing
            </h2>
            <p className="mt-2 max-w-[75ch] text-sm leading-relaxed text-ink-muted">
              Both groups race to spend the same 1-stroop claimable balance. A group checkout is one atomic Stellar
              transaction — claim the lock, then four direct payments to the venue. The first checkout to land consumes the
              lock; any later checkout fails as a whole and every player&apos;s balance stays untouched. There is no refund
              step because there is nothing to refund.
            </p>
          </div>
        </div>

        <aside className="lg:sticky lg:top-4">
          {noticeBlock ? <div className="mb-3">{noticeBlock}</div> : null}
          {actionPanel}
          {shareBlock ? <div className={cx(panelClass, 'mt-4 p-4 md:p-5')}>{shareBlock}</div> : null}
        </aside>
      </div>
    </div>
  );
}

function HashLinkInline({ hash }: { hash: string }) {
  return (
    <a
      href={`https://stellar.expert/explorer/testnet/tx/${hash}`}
      target="_blank"
      rel="noreferrer"
      className="pressable inline-flex min-h-8 items-center gap-1 font-mono text-[13px] text-court underline decoration-court/40 underline-offset-4 hover:decoration-court"
      title={hash}
    >
      {shortHash(hash, 10, 8)}
      <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 -rotate-45" />
    </a>
  );
}
