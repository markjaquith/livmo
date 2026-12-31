import { idempotentPrint } from '#lib/server/print-idempotency.js';
import { labelById, printQuantity, printSlot, printTemplate } from '#lib/server/template-print.js';

export const POST = idempotentPrint(async ({ params, request, url }) => {
  const body = await request.json();
  const id = Number(params.id);
  const values = body.values ?? {};
  const dryRun = body.dryRun ?? url.searchParams.get('dryRun') === 'true';
  const quantity = printQuantity(body.quantity);
  const slot = printSlot(body.slot ?? url.searchParams.get('slot'));

  const template = Number.isSafeInteger(id) && id > 0 ? await labelById(id) : undefined;
  if (!template) return Response.json({ error: 'Label not found.' }, { status: 404 });

  const result = await printTemplate(template, values, Boolean(dryRun), quantity, slot, undefined, body.stockId);
  if ('error' in result) return Response.json(result, { status: 400 });
  return Response.json(result);
});
