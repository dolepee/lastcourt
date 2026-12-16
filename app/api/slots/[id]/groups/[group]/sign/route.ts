import { isGroupKey } from '@/lib/shared/types';
import { ApiError } from '@/lib/server/errors';
import { handleRouteError, ok, readJson } from '@/lib/server/http';
import { recordSignature } from '@/lib/server/slots';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request, context: { params: Promise<{ id: string; group: string }> }) {
  try {
    const { id, group } = await context.params;
    if (!isGroupKey(group)) throw new ApiError(404, 'group_not_found', 'That group does not exist.');
    const body = await readJson(request);
    const seat = Number(body.seat);
    if (!Number.isInteger(seat) || seat < 0 || seat > 3) {
      throw new ApiError(400, 'invalid_seat', 'Seat must be an integer from 0 to 3.');
    }
    const result = await recordSignature(id, group, seat, String(body.signedXdr ?? ''));
    return ok({ slot: result.slot, complete: result.complete, submitted: result.submitted });
  } catch (err) {
    return handleRouteError(err);
  }
}
