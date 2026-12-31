import { normalizeFont, normalizeRichLines, plainTextFromLines, printQuantity } from '#lib/label.js';
import type { PrintSource } from '#lib/print-history.js';
import { printAssigned, printRequestError, printSlot } from './printer';

function validSource(source: unknown): source is PrintSource {
 if (!source || typeof source !== 'object') return false;
 const s = source as PrintSource;
 return (s.kind === 'label' || s.kind === 'template') && (s.id === null || (Number.isSafeInteger(s.id) && Number(s.id) > 0)) && typeof s.name === 'string' && Boolean(s.content && s.content.type === 'doc') && Boolean(s.values && typeof s.values === 'object' && !Array.isArray(s.values));
}
export async function handlePrint(request: Request, url: URL, print = printAssigned) {
 let body;
 try {body = await request.json();} catch {return Response.json({error:'Invalid JSON.'},{status:400});}
 if (!body || typeof body !== 'object' || Array.isArray(body)) return Response.json({error:'Invalid print request.'},{status:400});
 if (body.source !== undefined && !validSource(body.source)) return Response.json({error:'Invalid print source.'},{status:400});
 const lines = normalizeRichLines(body.content ?? body.lines, body.text, body.fontFamily);
 const text = plainTextFromLines(lines);
 const fontFamily = normalizeFont(body.fontFamily);
 const dryRun = body.dryRun ?? url.searchParams.get('dryRun') === 'true';
 const quantity = printQuantity(body.quantity);
 const slot = printSlot(body.slot ?? url.searchParams.get('slot'));
 if (!text) return Response.json({error:'Text is required.'},{status:400});
 const result = await print({text,fontFamily,lines,content:body.content,fitMode:body.fitMode,stockId:body.stockId}, Boolean(dryRun), quantity, slot, {name:typeof body.name === 'string' ? body.name : undefined,source:body.source}).catch(printRequestError);
 if ('error' in result) return Response.json(result, {status:400});
 return Response.json({ok:true,quantity,slot,...result});
}
