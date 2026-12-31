import { idempotentPrint } from '#lib/server/print-idempotency.js';
import { labelById, printQuantity, printSlot, printTemplate, templateById } from '#lib/server/template-print.js';

export const POST = idempotentPrint(async ({ params, request, url }) => {
  const body = await request.json();
  const id = Number(params.id);
  const values = body.values ?? {};
  const dryRun = body.dryRun ?? url.searchParams.get('dryRun') === 'true';
  const quantity = printQuantity(body.quantity);
  const slot = printSlot(body.slot ?? url.searchParams.get('slot'));

  if (!Number.isFinite(id) || id <= 0) return Response.json({ error: 'Template not found.' }, { status: 404 });

  const template = await templateById(id);
  if (!template) {
    const label = await labelById(id);
    if (label) return Response.json({ error: 'Record is not a template.', id, kind: label.kind, name: label.name }, { status: 409 });
    return Response.json({ error: 'Template not found.' }, { status: 404 });
  }

  const result = await printTemplate(template, values, Boolean(dryRun), quantity, slot, undefined, body.stockId);
  if ('error' in result) return Response.json(result, { status: 400 });
  return Response.json(result);
});
