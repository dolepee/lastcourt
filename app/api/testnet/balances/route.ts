import { isValidPublicKey, nativeBalanceOf } from '@/lib/stellar/accounts';
import { fetchAccountRecord } from '@/lib/stellar/network';
import { handleRouteError, ok } from '@/lib/server/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/** Testnet-only read of up to 12 account balances, used to show live receipts. */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const addresses = (url.searchParams.get('addresses') ?? '')
      .split(',')
      .map((a) => a.trim())
      .filter((a) => isValidPublicKey(a))
      .slice(0, 12);
    const unique = [...new Set(addresses)];

    const entries = await Promise.all(
      unique.map(async (address) => {
        try {
          const record = await fetchAccountRecord(address);
          if (!record) return [address, { exists: false, balanceXlm: null }] as const;
          return [address, { exists: true, balanceXlm: nativeBalanceOf(record) ?? null }] as const;
        } catch {
          return [address, { exists: false, balanceXlm: null }] as const;
        }
      }),
    );
    return ok({ balances: Object.fromEntries(entries) });
  } catch (err) {
    return handleRouteError(err);
  }
}
