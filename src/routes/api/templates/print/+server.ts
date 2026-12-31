import { idempotentPrint } from '#lib/server/print-idempotency.js';
import { labelById, printQuantity, printSlot, printTemplate, templateById, templateByName } from '#lib/server/template-print.js';

export const POST = idempotentPrint(async ({ request, url }) => {
  const body = await request.json();
  const id = Number(body.id || url.searchParams.get('id') || 0);
  const name = String(body.name || url.searchParams.get('name') || '').trim();
  const values = body.values ?? {};
  const dryRun = body.dryRun ?? url.searchParams.get('dryRun') === 'true';
  const quantity = printQuantity(body.quantity);
  const slot = printSlot(body.slot ?? url.searchParams.get('slot'));

  const template = id > 0 ? await templateById(id) : await templateByName(name);

  if (!template) {
    if (id > 0) {
      const label = await labelById(id);
      if (label) return Response.json({ error: 'Record is not a template.', id, kind: label.kind, name: label.name }, { status: 409 });
    }
    return Response.json({ error: 'Template not found.' }, { status: 404 });
  }

  const result = await printTemplate(template, values, Boolean(dryRun), quantity, slot, undefined, body.stockId);
  if ('error' in result) return Response.json(result, { status: 400 });
  return Response.json(result);
});
