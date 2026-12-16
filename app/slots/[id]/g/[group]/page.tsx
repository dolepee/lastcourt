import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { GroupRoom } from '@/components/group-room';
import { ApiError } from '@/lib/server/errors';
import { getSlot } from '@/lib/server/slots';
import { isGroupKey, type SlotRecord } from '@/lib/shared/types';

export const dynamic = 'force-dynamic';

async function loadSlot(id: string): Promise<SlotRecord | null> {
  try {
    return await getSlot(id, { recover: true });
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; group: string }>;
}): Promise<Metadata> {
  const { id, group } = await params;
  if (!isGroupKey(group)) return { title: 'Group lane' };
  try {
    const slot = await loadSlot(id);
    if (!slot) return { title: 'Court not found' };
    return {
      title: `Group ${group} · ${slot.court} at ${slot.venueName}`,
      description: `Join Group ${group} for ${slot.court} at ${slot.venueName}. Four players, four testnet wallets, one atomic Stellar checkout. Losing group pays 0.`,
    };
  } catch {
    return { title: `Group ${group} lane` };
  }
}

export default async function GroupPage({
  params,
}: {
  params: Promise<{ id: string; group: string }>;
}) {
  const { id, group } = await params;
  if (!isGroupKey(group)) notFound();
  const slot = await loadSlot(id);
  if (!slot) notFound();
  return <GroupRoom initialSlot={slot} groupKey={group} />;
}
