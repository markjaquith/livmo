import { json } from '@sveltejs/kit';
import { printerStatus } from '$lib/server/usb';

export async function GET() {
  return json(await printerStatus(), {headers: {'Cache-Control':'no-store'}});
}
