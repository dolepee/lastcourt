import { isGroupKey } from '@/lib/shared/types';
import { ApiError } from '@/lib/server/errors';
import { handleRouteError, ok, readJson } from '@/lib/server/http';
import { joinGroup } from '@/lib/server/slots';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request, context: { params: Promise<{ id: string; group: string }> }) {
  try {
    const { id, group } = await context.params;
    if (!isGroupKey(group)) throw new ApiError(404, 'group_not_found', 'That group does not exist.');
    const body = await readJson(request);
    const slot = await joinGroup(id, group, {
      name: String(body.name ?? ''),
      address: String(body.address ?? ''),
      wallet: body.wallet === 'freighter' ? 'freighter' : 'burner',
    });
    return ok({ slot }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
