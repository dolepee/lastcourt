'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, LoaderCircle, ShieldCheck } from 'lucide-react';
import { ApiClientError, apiFetch, errorMessage } from '@/lib/client/api';
import { addWallet, connectFreighter, generateBurnerWallet, type LocalWallet } from '@/lib/client/wallets';
import { shortAddress } from '@/lib/shared/format';
import { cx } from '@/lib/shared/cx';
import { btnPrimary, btnSecondary, Callout, inputClass, labelClass, panelClass } from './ui';
import type { SlotRecord } from '@/lib/shared/types';

type PayoutMode = 'new' | 'freighter' | 'paste';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function toLocalInputValue(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function defaultStartValue(): string {
  const d = new Date();
  d.setSeconds(0, 0);
  d.setMinutes(0);
  d.setHours(d.getHours() + 3);
  if (d.getHours() < 8) d.setHours(8);
  if (d.getHours() > 21) {
    d.setDate(d.getDate() + 1);
    d.setHours(9);
  }
  return toLocalInputValue(d);
}

function utcPreview(localValue: string): string | null {
  if (!localValue) return null;
  const d = new Date(localValue);
  if (Number.isNaN(d.getTime())) return null;
  const iso = d.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

function Field({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <div className="mt-1.5">{children}</div>
      {error ? (
        <p id={`${id}-error`} className="mt-1.5 text-[13px] font-medium text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1.5 text-[13px] leading-relaxed text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function PublishForm() {
  const router = useRouter();
  const [venueName, setVenueName] = useState('');
  const [court, setCourt] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [priceXlm, setPriceXlm] = useState('12');
  const [notes, setNotes] = useState('');
  const [payoutMode, setPayoutMode] = useState<PayoutMode>('new');
  const [payoutAddress, setPayoutAddress] = useState('');
  const [preparedBurner, setPreparedBurner] = useState<LocalWallet | null>(null);
  const [freighterAddress, setFreighterAddress] = useState('');
  const [freighterBusy, setFreighterBusy] = useState(false);
  const [freighterError, setFreighterError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyStage, setBusyStage] = useState('');

  useEffect(() => {
    setStartsAt((current) => (current ? current : defaultStartValue()));
  }, []);

  function clearError(key: string) {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function fillSample() {
    setVenueName('Harbour Padel Club');
    setCourt('Court 2');
    setPriceXlm('12');
    setNotes('Court released — floodlights included. Two groups of four can race for it.');
    if (!startsAt) setStartsAt(defaultStartValue());
    setFieldErrors({});
    setFormError(null);
  }

  async function handleConnectFreighter() {
    setFreighterBusy(true);
    setFreighterError(null);
    try {
      const { address } = await connectFreighter();
      setFreighterAddress(address);
    } catch (err) {
      setFreighterError(errorMessage(err));
    } finally {
      setFreighterBusy(false);
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setFormError(null);

    const errors: Record<string, string> = {};
    if (venueName.trim().length < 2 || venueName.trim().length > 48) errors.venueName = 'Enter 2–48 characters for the venue name.';
    if (court.trim().length < 2 || court.trim().length > 32) errors.court = 'Enter 2–32 characters for the court.';
    const startDate = startsAt ? new Date(startsAt) : null;
    if (!startDate || Number.isNaN(startDate.getTime())) {
      errors.startsAt = 'Choose a valid date and time.';
    } else if (startDate.getTime() < Date.now() - 60_000) {
      errors.startsAt = 'Choose a time in the future.';
    } else if (startDate.getTime() > Date.now() + 180 * 86_400_000) {
      errors.startsAt = 'Choose a time within the next 180 days.';
    }
    const price = priceXlm.trim();
    if (!/^\d{1,7}(\.\d{1,7})?$/.test(price) || Number(price) < 0.1 || Number(price) > 1000) {
      errors.priceXlm = 'Enter 0.1–1,000 XLM with up to 7 decimals.';
    }
    if (notes.trim().length > 240) errors.notes = 'Keep notes to 240 characters or fewer.';
    if (payoutMode === 'paste' && payoutAddress.trim().length === 0) {
      errors.venue = 'Paste the venue’s Stellar testnet address.';
    }
    if (payoutMode === 'freighter' && !freighterAddress) {
      errors.venue = 'Connect Freighter first, or choose another payout option.';
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setBusy(true);
    try {
      let venue = '';
      if (payoutMode === 'new') {
        let burner = preparedBurner;
        if (!burner) {
          setBusyStage('Creating a test payout wallet for the venue…');
          burner = await generateBurnerWallet(`Venue payout${venueName.trim() ? ` · ${venueName.trim()}` : ''}`);
          addWallet(burner);
          setBusyStage('Funding the venue’s test wallet from Friendbot…');
          await apiFetch<{ address: string }>('/api/testnet/fund', {
            method: 'POST',
            body: JSON.stringify({ address: burner.address }),
          });
          setPreparedBurner(burner);
        }
        venue = burner.address;
      } else if (payoutMode === 'freighter') {
        venue = freighterAddress;
      } else {
        venue = payoutAddress.trim();
      }

      setBusyStage('Locking the slot on Stellar testnet & opening both group lanes…');
      const data = await apiFetch<{ slot: SlotRecord }>('/api/slots', {
        method: 'POST',
        body: JSON.stringify({
          venueName: venueName.trim(),
          court: court.trim(),
          startsAt: startDate!.toISOString(),
          priceXlm: price,
          notes: notes.trim() || undefined,
          venue,
        }),
      });
      router.push(`/slots/${data.slot.id}`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setFormError(err.message);
        if (err.fields) {
          setFieldErrors(err.fields);
        }
      } else {
        setFormError(errorMessage(err));
      }
      setBusy(false);
      setBusyStage('');
    }
  }

  const utc = utcPreview(startsAt);

  return (
    <form onSubmit={handleSubmit} noValidate className={cx(panelClass, 'p-5 md:p-7')} aria-label="Publish a released court slot">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold leading-tight text-ink">Court & release details</h2>
        <button type="button" onClick={fillSample} className={cx(btnSecondary, 'min-h-11 px-3')} disabled={busy}>
          Fill sample club details
        </button>
      </div>

      <div className="mt-5 grid gap-5 sm:grid-cols-2">
        <Field id="venueName" label="Venue name" error={fieldErrors.venueName}>
          <input
            id="venueName"
            name="venueName"
            type="text"
            autoComplete="organization"
            value={venueName}
            onChange={(e) => {
              setVenueName(e.target.value);
              clearError('venueName');
            }}
            maxLength={64}
            placeholder="Harbour Padel Club"
            aria-invalid={Boolean(fieldErrors.venueName)}
            aria-describedby={fieldErrors.venueName ? 'venueName-error' : undefined}
            className={inputClass}
            required
          />
        </Field>

        <Field id="court" label="Court" error={fieldErrors.court}>
          <input
            id="court"
            name="court"
            type="text"
            value={court}
            onChange={(e) => {
              setCourt(e.target.value);
              clearError('court');
            }}
            maxLength={40}
            placeholder="Court 2"
            aria-invalid={Boolean(fieldErrors.court)}
            aria-describedby={fieldErrors.court ? 'court-error' : undefined}
            className={inputClass}
            required
          />
        </Field>

        <Field
          id="startsAt"
          label="Court start time (your local time)"
          error={fieldErrors.startsAt}
          hint={utc ? `Shown on the board as ${utc}.` : 'Choose when the released court starts.'}
        >
          <input
            id="startsAt"
            name="startsAt"
            type="datetime-local"
            value={startsAt}
            onChange={(e) => {
              setStartsAt(e.target.value);
              clearError('startsAt');
            }}
            aria-invalid={Boolean(fieldErrors.startsAt)}
            aria-describedby={fieldErrors.startsAt ? 'startsAt-error' : 'startsAt-hint'}
            className={inputClass}
            required
          />
        </Field>

        <Field
          id="priceXlm"
          label="Price per player"
          error={fieldErrors.priceXlm}
          hint="0.1–1,000 test XLM. The venue receives all four shares directly."
        >
          <div className="relative">
            <input
              id="priceXlm"
              name="priceXlm"
              type="text"
              inputMode="decimal"
              value={priceXlm}
              onChange={(e) => {
                setPriceXlm(e.target.value);
                clearError('priceXlm');
              }}
              aria-invalid={Boolean(fieldErrors.priceXlm)}
              aria-describedby={fieldErrors.priceXlm ? 'priceXlm-error' : 'priceXlm-hint'}
              className={cx(inputClass, 'tabular pr-24 font-mono')}
              required
            />
            <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-semibold text-ink-muted">
              test XLM
            </span>
          </div>
        </Field>
      </div>

      <div className="mt-5">
        <Field id="notes" label="Notes for players (optional)" error={fieldErrors.notes} hint="Up to 240 characters. Shown on the court page.">
          <textarea
            id="notes"
            name="notes"
            rows={3}
            value={notes}
            onChange={(e) => {
              setNotes(e.target.value);
              clearError('notes');
            }}
            maxLength={260}
            placeholder="Floodlights included. Bring your own balls."
            aria-invalid={Boolean(fieldErrors.notes)}
            aria-describedby={fieldErrors.notes ? 'notes-error' : 'notes-hint'}
            className={cx(inputClass, 'min-h-[92px] resize-y')}
          />
        </Field>
      </div>

      <fieldset className="mt-7 border-t border-line pt-6">
        <legend className={labelClass}>Venue payout address on Stellar testnet</legend>
        <p className="mt-1 max-w-[68ch] text-sm leading-relaxed text-ink-muted">
          Winning shares go straight from the four players to this address. The venue never has to sign a group checkout.
        </p>

        <div className="mt-3 grid gap-2.5">
          <div
            className={cx(
              'rounded-base border p-3.5',
              payoutMode === 'new' ? 'border-court bg-court-tint' : 'border-line-strong bg-surface hover:border-ink',
            )}
          >
            <div className="flex items-start gap-3">
              <input
                id="payout-new"
                type="radio"
                name="payoutMode"
                value="new"
                checked={payoutMode === 'new'}
                onChange={() => {
                  setPayoutMode('new');
                  clearError('venue');
                }}
                className="mt-1 h-4 w-4 shrink-0 accent-[#0F4C75]"
                disabled={busy}
              />
              <label htmlFor="payout-new" className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-bold text-ink">Create a fresh test payout wallet</span>
                <span className="mt-0.5 block text-sm leading-relaxed text-ink-muted">
                  Simplest for a testnet demo. Generates a burner wallet in this browser and funds it with free test XLM from
                  Friendbot. It is saved on this device so you can open it again.
                </span>
                {preparedBurner ? (
                  <span className="mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-sm bg-surface px-2 py-1 font-mono text-xs text-ink">
                    <Check aria-hidden="true" className="h-3.5 w-3.5 text-success" />
                    Test payout wallet ready: {shortAddress(preparedBurner.address)}
                  </span>
                ) : null}
              </label>
            </div>
          </div>

          <div
            className={cx(
              'rounded-base border p-3.5',
              payoutMode === 'freighter' ? 'border-court bg-court-tint' : 'border-line-strong bg-surface hover:border-ink',
            )}
          >
            <div className="flex items-start gap-3">
              <input
                id="payout-freighter"
                type="radio"
                name="payoutMode"
                value="freighter"
                checked={payoutMode === 'freighter'}
                onChange={() => {
                  setPayoutMode('freighter');
                  clearError('venue');
                }}
                className="mt-1 h-4 w-4 shrink-0 accent-[#0F4C75]"
                disabled={busy}
              />
              <label htmlFor="payout-freighter" className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-bold text-ink">Use Freighter</span>
                <span className="mt-0.5 block text-sm leading-relaxed text-ink-muted">
                  Connect the venue&apos;s own Stellar testnet account in Freighter.
                </span>
              </label>
            </div>
            {payoutMode === 'freighter' ? (
              <div className="mt-3 pl-7">
                {freighterAddress ? (
                  <span className="inline-flex flex-wrap items-center gap-2 rounded-base border border-success/30 bg-success-tint px-2.5 py-1.5 font-mono text-xs text-success">
                    <Check aria-hidden="true" className="h-3.5 w-3.5" />
                    {shortAddress(freighterAddress)}
                    <span className="font-sans font-semibold">· Stellar testnet</span>
                  </span>
                ) : (
                  <button type="button" onClick={handleConnectFreighter} disabled={freighterBusy} className={btnSecondary}>
                    {freighterBusy ? <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : null}
                    {freighterBusy ? 'Connecting…' : 'Connect Freighter'}
                  </button>
                )}
                {freighterError ? (
                  <p className="mt-2 text-sm font-medium text-danger" role="alert">
                    {freighterError}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          <div
            className={cx(
              'rounded-base border p-3.5',
              payoutMode === 'paste' ? 'border-court bg-court-tint' : 'border-line-strong bg-surface hover:border-ink',
            )}
          >
            <div className="flex items-start gap-3">
              <input
                id="payout-paste"
                type="radio"
                name="payoutMode"
                value="paste"
                checked={payoutMode === 'paste'}
                onChange={() => {
                  setPayoutMode('paste');
                  clearError('venue');
                }}
                className="mt-1 h-4 w-4 shrink-0 accent-[#0F4C75]"
                disabled={busy}
              />
              <label htmlFor="payout-paste" className="min-w-0 flex-1 cursor-pointer">
                <span className="block text-sm font-bold text-ink">Paste a Stellar testnet address</span>
                <span className="mt-0.5 block text-sm leading-relaxed text-ink-muted">
                  Any existing Stellar testnet account, for example one from another Stellar testnet wallet.
                </span>
              </label>
            </div>
            {payoutMode === 'paste' ? (
              <div className="mt-3 pl-7">
                <input
                  type="text"
                  inputMode="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={payoutAddress}
                  onChange={(e) => {
                    setPayoutAddress(e.target.value);
                    clearError('venue');
                  }}
                  placeholder="G…"
                  aria-label="Venue payout Stellar address"
                  aria-invalid={Boolean(fieldErrors.venue)}
                  aria-describedby={fieldErrors.venue ? 'venue-error' : undefined}
                  className={cx(inputClass, 'font-mono text-sm')}
                  disabled={busy}
                />
              </div>
            ) : null}
          </div>
        </div>

        {fieldErrors.venue ? (
          <p id="venue-error" className="mt-2 text-[13px] font-medium text-danger" role="alert">
            {fieldErrors.venue}
          </p>
        ) : null}
      </fieldset>

      {formError ? (
        <div className="mt-5">
          <Callout tone="danger" title="The slot was not published">
            {formError}
          </Callout>
        </div>
      ) : null}

      <div className="mt-7 border-t border-line pt-5">
        <button type="submit" disabled={busy} className={cx(btnPrimary, 'min-h-12 w-full px-5 text-base sm:w-auto')}>
          {busy ? (
            <LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />
          ) : (
            <ShieldCheck aria-hidden="true" className="h-4 w-4" />
          )}
          {busy ? busyStage || 'Publishing…' : 'Publish & lock slot on Stellar testnet'}
        </button>
        <p className="mt-3 max-w-[66ch] text-[13px] leading-relaxed text-ink-muted" aria-live="polite">
          {busy
            ? 'This sends one real transaction on Stellar testnet and prepares a fee channel for each group lane. It usually takes a few seconds.'
            : 'Publishing posts the 1-stroop slot lock on Stellar testnet and opens both group lanes. All amounts are free test XLM — worth nothing.'}
        </p>
      </div>
    </form>
  );
}
