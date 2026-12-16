import { NextResponse } from 'next/server';
import { ApiError, errorBody, unknownErrorMessage } from './errors';

export function ok<T>(data: T, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function handleRouteError(err: unknown) {
  if (err instanceof ApiError) {
    return NextResponse.json(errorBody(err), { status: err.status, headers: { 'Cache-Control': 'no-store' } });
  }
  console.error('[lastcourt] unexpected error:', unknownErrorMessage(err));
  return NextResponse.json(
    { error: { code: 'internal_error', message: 'Something went wrong on our side. Nothing was charged; try again.' } },
    { status: 500, headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new ApiError(400, 'invalid_json', 'Request body must be a JSON object.');
    }
    return body as Record<string, unknown>;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(400, 'invalid_json', 'Request body must be valid JSON.');
  }
}
