import { createContext } from 'svelte';
import type { PrintHistorySummary } from './print-history.js';

// The server layout survives editor route changes. Hosted editors can run without it.
export const [getRecentPrints, setRecentPrints, hasRecentPrints] =
  createContext<{ entries?: PrintHistorySummary[] }>();
