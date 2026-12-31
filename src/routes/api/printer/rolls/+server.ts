import { assign } from '#lib/server/rolls.js';
import { StockError } from '#lib/label-stock.js';

export async function PUT({ request }) {
  const body = await request.json().catch(() => null);
  try {
    return Response.json(assign(body?.slot, body?.stockId, body?.previous));
  } catch (error) {
    if (error instanceof StockError) return Response.json({error: error.message}, {status: 400});
    throw error;
  }
}
