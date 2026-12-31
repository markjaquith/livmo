import { idempotentPrint } from '#lib/server/print-idempotency.js';
import { labelById, labelsByName, printQuantity, printSlot, printTemplate } from '#lib/server/template-print.js';

export const POST = idempotentPrint(async ({ request, url }) => {
  const body = await request.json();
  const id = Number(body.id || url.searchParams.get('id') || 0);
  const name = String(body.name || url.searchParams.get('name') || '').trim();
  const values = body.values ?? {};
  const dryRun = body.dryRun ?? url.searchParams.get('dryRun') === 'true';
  const quantity = printQuantity(body.quantity);
  const slot = printSlot(body.slot ?? url.searchParams.get('slot'));

  const matches = id > 0 ? [await labelById(id)] : await labelsByName(name);
  if (matches.length > 1) return Response.json({ error: 'Multiple labels have this name. Specify an ID.' }, { status: 409 });
  const [template] = matches;
  if (!template) return Response.json({ error: 'Label not found.' }, { status: 404 });

  const result = await printTemplate(template, values, Boolean(dryRun), quantity, slot, undefined, body.stockId);
  if ('error' in result) return Response.json(result, { status: 400 });
  return Response.json(result);
});
