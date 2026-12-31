import { idempotentPrint } from '#lib/server/print-idempotency.js';
import { handlePrint } from '#lib/server/print-http.js';

export const POST = idempotentPrint(({request,url}) => handlePrint(request,url));
