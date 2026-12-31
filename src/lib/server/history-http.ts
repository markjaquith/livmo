import { printQuantity } from '#lib/label.js';
import { printRequestError, printSlot, reprintHistory } from './printer';
import { productionPrintHistory, type PrintHistoryRepository } from './print-history';

function historyId(value: string) {
 if (!/^[1-9]\d*$/.test(value)) return undefined;
 const id = Number(value);
 return Number.isSafeInteger(id) ? id : undefined;
}
const privateHeaders = { 'Cache-Control': 'private, no-store' };
const missing = () => Response.json({error:'History entry not found.'},{status:404, headers: privateHeaders});
export function createHistoryHandlers(repository: () => Promise<PrintHistoryRepository> = productionPrintHistory, reprint = reprintHistory) {
 return {
  async list(url: URL) {
   const limit = Number(url.searchParams.get('limit') ?? 200);
   return Response.json({entries:(await repository()).list(limit)}, { headers: privateHeaders });
  },
  async detail(value: string) {
   const id = historyId(value);
   if (!id) return missing();
   const entry = (await repository()).get(id);
   return entry ? Response.json({entry}, { headers: privateHeaders }) : missing();
  },
  async remove(value: string) {
   const id = historyId(value);
   if (!id || !(await repository()).remove(id)) return missing();
   return new Response(null, {status:204, headers:privateHeaders});
  },
  async artifact(value: string, kind: 'svg' | 'pdf') {
   const id = historyId(value);
   if (!id) return missing();
   const artifact = (await repository()).artifacts(id);
   if (!artifact) return missing();
   return new Response(new Uint8Array(artifact[kind]), {headers:{
    'Content-Type':kind === 'svg' ? 'image/svg+xml' : 'application/pdf',
    'Content-Disposition':`inline; filename="livmo-history-${id}.${kind}"`,
    'X-Content-Type-Options':'nosniff',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; sandbox",
    'Cache-Control':'private, no-store'
   }});
  },
  async print(value: string, request: Request) {
   const id = historyId(value);
   if (!id || !(await repository()).get(id)) return missing();
   let body;
   try {body = await request.json();} catch {return Response.json({error:'Invalid JSON.'},{status:400});}
   if (!body || typeof body !== 'object' || Array.isArray(body)) return Response.json({error:'Invalid print request.'},{status:400});
   const quantity = printQuantity(body.quantity);
   const slot = printSlot(body.slot);
   const result = await reprint(id,quantity,slot,Boolean(body.dryRun)).catch(printRequestError);
   if (result && 'error' in result) return Response.json(result, {status:400, headers:privateHeaders});
   return result ? Response.json({ok:true,quantity,slot,...result}) : missing();
  }
 };
}
export const historyHandlers = createHistoryHandlers();
