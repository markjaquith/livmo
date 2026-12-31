import { idempotentPrint } from '#lib/server/print-idempotency.js';
import { historyHandlers } from '#lib/server/history-http.js';

export const POST = idempotentPrint(({params,request}) => historyHandlers.print(params.id!,request));
