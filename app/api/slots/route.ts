import { createGroup, createSlot, listSlots } from '@/lib/server/slots';
import { handleRouteError, ok, readJson } from '@/lib/server/http';
import { GROUP_KEYS, type SlotRecord } from '@/lib/shared/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET() {
  try {
    const slots = await listSlots(30);
    return ok({ slots });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    let slot: SlotRecord = await createSlot({
      venueName: String(body.venueName ?? ''),
      court: String(body.court ?? ''),
      startsAt: String(body.startsAt ?? ''),
      priceXlm: String(body.priceXlm ?? ''),
      notes: typeof body.notes === 'string' ? body.notes : undefined,
      venue: String(body.venue ?? ''),
    });

    // Open both group lanes right away so players can share direct links. If a lane cannot
    // be prepared yet (e.g. testnet funding is busy), the slot page can create it later.
    for (const key of GROUP_KEYS) {
      if (slot.groups.some((g) => g.key === key)) continue;
      try {
        slot = await createGroup(slot.id, key);
      } catch (err) {
        console.warn(`[lastcourt] could not pre-open group ${key} for slot ${slot.id}:`, err instanceof Error ? err.message : err);
      }
    }

    return ok({ slot }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
