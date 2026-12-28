import { json } from '@sveltejs/kit';
import { labelById, printQuantity, printSlot, printTemplate, templateById, templateByName } from '$lib/server/template-print';

export async function POST({ request, url }) {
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
      if (label) return json({ error: 'Record is not a template.', id, kind: label.kind, name: label.name }, { status: 409 });
    }
    return json({ error: 'Template not found.' }, { status: 404 });
  }

  const result = await printTemplate(template, values, Boolean(dryRun), quantity, slot);
  if ('error' in result) return json(result, { status: 400 });
  return json(result);
}
