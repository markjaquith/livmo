import type { RequestHandler } from '@sveltejs/kit';
import { historyHandlers } from '$lib/server/history-http';

export const POST: RequestHandler = ({params,request}) => historyHandlers.print(params.id!,request);
