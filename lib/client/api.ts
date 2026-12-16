export class ApiClientError extends Error {
  code: string;
  status: number;
  opCodes?: string[];
  fields?: Record<string, string>;

  constructor(status: number, code: string, message: string, opCodes?: string[], fields?: Record<string, string>) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = status;
    this.opCodes = opCodes;
    this.fields = fields;
  }
}

interface ErrorPayload {
  error?: {
    code?: string;
    message?: string;
    opCodes?: string[];
    fields?: Record<string, string>;
  };
}

export async function apiFetch<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  let res: Response;
  try {
    res = await fetch(url, { cache: 'no-store', ...init, headers });
  } catch {
    throw new ApiClientError(0, 'network_error', 'Could not reach the server. Check your connection and try again.');
  }

  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    // Non-JSON response (e.g. proxy error page)
  }

  if (!res.ok) {
    const err = (payload as ErrorPayload | null)?.error;
    throw new ApiClientError(
      res.status,
      err?.code ?? 'request_failed',
      err?.message ?? 'Something went wrong. Nothing was charged; try again.',
      err?.opCodes,
      err?.fields,
    );
  }
  return payload as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return 'Something went wrong. Try again.';
}
