import { printerStatus } from '#lib/server/usb.js';
import { rolls } from '#lib/server/rolls.js';
import { stocks } from '#lib/label-stock.js';

export async function GET() {
  return Response.json({...await printerStatus(), rolls: rolls(), stockIds: stocks.map(s => s.id)}, {headers: {'Cache-Control':'no-store'}});
}
