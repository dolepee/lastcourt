import { getSlot } from '@/lib/server/slots';
import { handleRouteError, ok } from '@/lib/server/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const slot = await getSlot(id, { recover: true });
    return ok({ slot });
  } catch (err) {
    return handleRouteError(err);
  }
}
