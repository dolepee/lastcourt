import { createGroup } from '@/lib/server/slots';
import { handleRouteError, ok, readJson } from '@/lib/server/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const body = await readJson(request).catch(() => ({} as Record<string, unknown>));
    const key = typeof body.key === 'string' ? body.key : undefined;
    const slot = await createGroup(id, key);
    return ok({ slot }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
