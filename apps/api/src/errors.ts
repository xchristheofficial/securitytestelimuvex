export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly issues?: { path: string; message: string }[]) { super(message); }
}
export const forbidden = (m = 'You do not have access to this') => new HttpError(403, 'forbidden', m);
export const conflict = (m: string) => new HttpError(409, 'conflict', m);
export const invalid = (m: string, path?: string) => new HttpError(422, 'invalid', m, path ? [{ path, message: m }] : undefined);

/** Turn a database refusal into something a person can act on. */
export function fromDatabase(e: any): HttpError | null {
  switch (e?.code) {
    case '23505': return conflict(e.constraint === 'payment_reference_once' ? 'That transaction reference has already been recorded.' : 'That already exists. Check for a duplicate.');
    case '23503': return e.message.startsWith('update or delete') ? conflict('This is still in use elsewhere, so it cannot be removed.') : invalid('A linked record was not found in this school.');
    case '23514': return invalid('One of the values is not allowed.');
    case '22P02': return new HttpError(404, 'not_found', 'Not found');
    case '42501': return forbidden(/^(Biometric|audit_log)/.test(e.message) ? e.message : undefined);
    case 'P0001': return conflict(e.message);
    default: return null;
  }
}
