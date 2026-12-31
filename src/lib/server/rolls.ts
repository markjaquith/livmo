import { sqlite } from './db';
import { stock, StockError, type Rolls } from '../label-stock';

export function rolls(): Rolls {
  const rows = sqlite.query<{slot: keyof Rolls; stock_id: string}, []>('SELECT * FROM roll_stock').all();
  if (rows.length !== 2) throw new StockError('Missing roll settings.');
  return Object.fromEntries(rows.map(row => [row.slot, stock(row.stock_id).id])) as Rolls;
}

export function assign(slot: unknown, id: unknown, previous: unknown) {
  if (slot !== 'Left' && slot !== 'Right') throw new StockError('Choose Left or Right.');
  if (id === undefined || previous === undefined) throw new StockError('Provide stockId and previous.');
  const result = sqlite.query('UPDATE roll_stock SET stock_id=? WHERE slot=? AND stock_id=?')
    .run(stock(id).id, slot, stock(previous).id);
  if (!result.changes) throw new StockError('Roll assignment changed. Check the label size and try again.');
  return rolls();
}
