import type { EditorEngine } from './editor-engine';
import type { PrintHistoryEntry, PrintHistorySummary } from './print-history';

async function request<T>(path: string, method = 'GET', body?: unknown, error?: string): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method,
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
  });
  if (!response.ok) throw new Error(error ?? await response.text());
  return method === 'DELETE' ? undefined as T : response.json();
}

export const serverEngine: EditorEngine = {
  kind: 'server',
  async fonts() { return (await request<{ fonts: string[] }>('fonts')).fonts; },
  status: () => request('printer/status'),
  labels: () => request('labels'),
  save: (id, body) => id === null ? request('labels', 'POST', body) : request(`labels/${id}`, 'PUT', body),
  remove: id => request(`labels/${id}`, 'DELETE'),
  print: job => request('print', 'POST', job),
  async history(limit) {
    return (await request<{ entries: PrintHistorySummary[] }>(`history?limit=${limit}`, 'GET', undefined,
      'History could not be loaded. Try again.')).entries;
  },
  async entry(id) {
    return (await request<{ entry: PrintHistoryEntry }>(`history/${id}`, 'GET', undefined,
      'This history entry could not be loaded.')).entry;
  },
  reprint: (id, slot) => request(`history/${id}/print`, 'POST', { quantity: 1, slot },
    'Reprint failed. Check the printer before trying again.')
};
