import { printerStatus } from '#lib/server/usb.js';

export async function GET() {
  return Response.json(await printerStatus(), {headers: {'Cache-Control':'no-store'}});
}
