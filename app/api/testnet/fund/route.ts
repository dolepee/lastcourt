import { ensureTestnetAccount, isValidPublicKey } from '@/lib/stellar/accounts';
import { ApiError } from '@/lib/server/errors';
import { handleRouteError, ok, readJson } from '@/lib/server/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const body = await readJson(request);
    const address = typeof body.address === 'string' ? body.address.trim() : '';
    if (!isValidPublicKey(address)) {
      throw new ApiError(400, 'invalid_address', 'Enter a valid Stellar testnet address.');
    }
    let result;
    try {
      result = await ensureTestnetAccount(address, { topUp: body.topUp === true });
    } catch (err) {
      throw new ApiError(502, 'fund_failed', err instanceof Error ? err.message : 'Could not fund that test wallet. Try again in a moment.');
    }
    return ok(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
