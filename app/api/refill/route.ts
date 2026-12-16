import { ApiError } from '@/lib/server/errors';
import { handleRouteError, ok, readJson } from '@/lib/server/http';
import { demoActorsEnabled } from '@/lib/stellar/accounts';
import { prepare, change } from '@/lib/refill/service';
import { digest } from '@/lib/refill/stellar';

export const maxDuration = 120;
export async function POST(request: Request) {
  try {
    if (!demoActorsEnabled())
      throw new ApiError(503, 'disabled', 'Test club unavailable. Set up the testnet accounts first.');
    if (!request.headers.get('content-type')?.startsWith('application/json')) {
      throw new ApiError(415, 'json', 'Send a JSON request.');
    }
    const { action, token, player, signed } = await readJson(request);
    // The public booking reference never grants desk access.
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
      throw new ApiError(403, 'session', 'Use the browser that started this booking.');
    }
    const id = digest('lastcourt:session:' + token).slice(0, 32);
    if (action === 'prepare' && typeof player === 'string') return ok(await prepare(player, id));
    if (action === 'approve' || action === 'withdraw' || action === 'check' || action === 'release') {
      return ok(await change(id, action, typeof signed === 'string' ? signed : ''));
    }
    throw new ApiError(400, 'action', 'Choose a booking action.');
  } catch (err) {
    if (err instanceof ApiError) return handleRouteError(err);
    console.error('Refill operation unavailable', err instanceof Error ? err.name : 'unknown');
    return handleRouteError(
      new ApiError(
        503,
        'pending',
        'Could not verify the latest state. Check the same booking again before starting another.',
      ),
    );
  }
}
