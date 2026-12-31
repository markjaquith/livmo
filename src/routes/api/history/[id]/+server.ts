import type { RequestHandler } from '@sveltejs/kit';
import { historyHandlers } from '#lib/server/history-http.js';

export const GET: RequestHandler = ({params}) => historyHandlers.detail(params.id!);
export const DELETE: RequestHandler = ({params}) => historyHandlers.remove(params.id!);
