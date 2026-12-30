import type { RequestHandler } from '@sveltejs/kit';
import { handlePrint } from '#lib/server/print-http.js';

export const POST: RequestHandler = ({request,url}) => handlePrint(request,url);
