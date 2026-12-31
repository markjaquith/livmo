import { parseArgs } from 'node:util';

export function printRequest(args: string[]) {
  const { values, positionals, tokens } = parseArgs({
    args, allowPositionals: true, tokens: true,
    options: {
      text: { type: 'string' },
      template: { type: 'string' },
      value: { type: 'string', multiple: true },
      set: { type: 'string', multiple: true },
      values: { type: 'string' },
      quantity: { type: 'string', short: 'q', default: '1' },
      slot: { type: 'string' },
      roll: { type: 'string' },
      stock: { type: 'string' },
      'dry-run': { type: 'boolean' },
      json: { type: 'boolean' }
    }
  });
  // Never submit a real job if the parser treated --dry-run as label text.
  if (args.includes('--dry-run') && !values['dry-run']) throw new Error('Place --dry-run before --.');
  const seen = new Set<string>();
  for (const token of tokens) {
    if (token.kind !== 'option' || token.name === 'value' || token.name === 'set') continue;
    const name = token.name === 'roll' ? 'slot' : token.name;
    if (seen.has(name)) throw new Error(name === 'slot' ? 'Specify only one --slot or --roll.' : `Duplicate --${name}.`);
    seen.add(name);
  }
  const slot = (values.slot ?? values.roll ?? 'Left').toLowerCase();
  if (!['left', 'right'].includes(slot)) throw new Error('Use --slot Left or Right.');
  if (!/^[1-9]\d?$/.test(values.quantity)) throw new Error('Quantity must be 1–99.');
  if (values.stock !== undefined && !/^\d{5}$/.test(values.stock)) throw new Error('Use --stock with a five-digit DYMO SKU.');
  const options = {
    ...(values.stock !== undefined ? { stockId: values.stock } : {}),
    slot: slot === 'right' ? 'Right' : 'Left',
    quantity: Number(values.quantity),
    dryRun: values['dry-run'] ?? false
  };
  const explicitMode = positionals[0] === 'text' || positionals[0] === 'template' || (positionals[0] === 'label' && positionals.length > 1);
  const mode = values.text !== undefined ? 'text' : values.template !== undefined ? 'template'
    : explicitMode ? positionals.shift() : 'text';
  const input = values.text ?? values.template ?? positionals.shift();
  if (!input?.trim() || positionals.length || (values.text !== undefined && values.template !== undefined)
      || (mode !== 'text' && mode !== 'template' && mode !== 'label')) {
    throw new Error('Use print text "Hello" or print label NAME_OR_ID.');
  }
  if (mode === 'text') {
    if (values.value || values.set || values.values !== undefined) throw new Error('Values require a template.');
    return { path: '/api/print', body: { text: input, ...options } };
  }

  const fields = Object.create(null);
  if (values.values !== undefined) {
    const parsed = JSON.parse(values.values);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
        || Object.values(parsed).some(v => v !== null && typeof v === 'object')) {
      throw new Error('--values must be a JSON object with scalar values.');
    }
    Object.assign(fields, parsed);
  }
  for (const item of [...(values.value ?? []), ...(values.set ?? [])]) {
    const equals = item.indexOf('=');
    const key = item.slice(0, equals).trim();
    if (equals < 1 || !key) throw new Error('Use --set key=value.');
    if (Object.hasOwn(fields, key)) throw new Error(`Duplicate template value: ${key}.`);
    fields[key] = item.slice(equals + 1);
  }
  const target = /^\d+$/.test(input) ? { id: Number(input) } : { name: input };
  if ('id' in target && (!target.id || !Number.isSafeInteger(target.id))) throw new Error('Invalid template ID.');
  return { path: '/api/templates/print', body: { ...target, values: fields, ...options } };
}
