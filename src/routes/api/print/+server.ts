import type { RequestHandler } from '@sveltejs/kit';
import { handlePrint } from '$lib/server/print-http';

export const POST: RequestHandler = ({request,url}) => handlePrint(request,url);
