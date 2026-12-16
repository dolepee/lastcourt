import { runDemoRace } from '@/lib/server/slots';
import { handleRouteError, ok } from '@/lib/server/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST() {
  try {
    const slot = await runDemoRace();
    return ok({ slot }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
