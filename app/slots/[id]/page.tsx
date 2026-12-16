import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { SlotLive } from '@/components/slot-live';
import { ApiError } from '@/lib/server/errors';
import { getSlot } from '@/lib/server/slots';
import type { SlotRecord } from '@/lib/shared/types';

export const dynamic = 'force-dynamic';

async function loadSlot(id: string): Promise<SlotRecord | null> {
  try {
    return await getSlot(id, { recover: true });
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  try {
    const slot = await loadSlot(id);
    if (!slot) return { title: 'Court not found' };
    return {
      title: `${slot.court} at ${slot.venueName}`,
      description: `${slot.court} released at ${slot.venueName}. Two groups of four compete on Stellar testnet; the first atomic checkout wins the court and the loser pays nothing.`,
    };
  } catch {
    return { title: 'Released court' };
  }
}

export default async function SlotPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const slot = await loadSlot(id);
  if (!slot) notFound();
  return <SlotLive initialSlot={slot} />;
}
