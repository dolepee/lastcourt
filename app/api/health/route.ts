import { demoActorsEnabled } from '@/lib/stellar/accounts';
import { getStore } from '@/lib/server/store';
import { handleRouteError, ok } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const store = await getStore();
    return ok({
      ok: true,
      app: 'last-court',
      network: 'testnet',
      storage: store.kind,
      demoEnabled: demoActorsEnabled(),
      time: new Date().toISOString(),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
