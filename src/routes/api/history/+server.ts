import type { RequestHandler } from '@sveltejs/kit';
import { historyHandlers } from '$lib/server/history-http';

export const GET: RequestHandler = ({url}) => historyHandlers.list(url);
