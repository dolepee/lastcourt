export class ApiError extends Error {
  status: number;
  code: string;
  opCodes?: string[];
  fields?: Record<string, string>;

  constructor(status: number, code: string, message: string, extra?: { opCodes?: string[]; fields?: Record<string, string> }) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.opCodes = extra?.opCodes;
    this.fields = extra?.fields;
  }
}

export function errorBody(err: ApiError) {
  return {
    error: {
      code: err.code,
      message: err.message,
      ...(err.opCodes ? { opCodes: err.opCodes } : {}),
      ...(err.fields ? { fields: err.fields } : {}),
    },
  };
}

export function unknownErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
