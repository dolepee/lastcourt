'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { cx } from '@/lib/shared/cx';

export function CopyButton({ value, label, dark = false }: { value: string; label: string; dark?: boolean }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard can be unavailable in some embedded browsers.
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      title={`Copy ${label}`}
      className={cx(
        'pressable inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-base border',
        dark
          ? 'border-white/25 text-white hover:border-white hover:bg-white/10'
          : 'border-line-strong bg-surface text-ink hover:border-ink',
      )}
    >
      {copied ? <Check aria-hidden="true" className="h-4 w-4 text-success" /> : <Copy aria-hidden="true" className="h-4 w-4" />}
    </button>
  );
}
