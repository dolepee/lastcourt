import { isGroupKey } from '@/lib/shared/types';
import { ApiError } from '@/lib/server/errors';
import { handleRouteError, ok } from '@/lib/server/http';
import { refreshAttempt } from '@/lib/server/slots';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(_request: Request, context: { params: Promise<{ id: string; group: string }> }) {
  try {
    const { id, group } = await context.params;
    if (!isGroupKey(group)) throw new ApiError(404, 'group_not_found', 'That group does not exist.');
    const slot = await refreshAttempt(id, group);
    return ok({ slot });
  } catch (err) {
    return handleRouteError(err);
  }
}
