import type { LabelRecord, LabelFitMode, TipTapDoc } from './label';
import type { PrintHistoryEntry, PrintHistorySummary, PrintSource } from './print-history';
import type { Rolls } from './label-stock';

export type Slot = 'Left' | 'Right';
export type PrinterStatus = {
  rolls?: Rolls;
  ok: boolean;
  status: string;
  message: string;
  jobCount: number;
  checkedAt: string;
  model?: string | null;
  rollCount?: 1 | 2 | null;
  slots?: Slot[];
};
export type PrintJob = {
  stockId: string;
  name: string;
  text: string;
  content: TipTapDoc;
  fitMode: LabelFitMode;
  source: PrintSource;
  dryRun: boolean;
  quantity: number;
  slot: Slot;
};
type Submission = { historyWarning?: string; pdfPath?: string };
export interface VirtualPrinter {
  status: PrinterStatus;
  assignStock(slot: Slot, stockId: string): Promise<void>;
  print(job: PrintJob): Promise<void>;
  reprint(entry: PrintHistoryEntry & { preview?: string }, slot: Slot): Promise<void>;
}
export interface EditorEngine {
  kind: 'server' | 'webusb';
  fonts?(): Promise<string[]>;
  requestLocalFonts?(): Promise<string[]>;
  googleFamily?(id: string): string | undefined;
  connect?(onDisconnect: () => void): Promise<void>;
  status(): Promise<PrinterStatus>;
  assignStock(slot: Slot, stockId: string, previous: string): Promise<Rolls>;
  labels(): Promise<LabelRecord[]>;
  save(id: number | null, label: Pick<LabelRecord, 'kind' | 'name' | 'text'> & { content: TipTapDoc }): Promise<LabelRecord>;
  remove(id: number): Promise<void>;
  print(job: PrintJob): Promise<Submission>;
  history(limit: number): Promise<PrintHistorySummary[]>;
  deleteHistory(id: number): Promise<void>;
  entry(id: number): Promise<PrintHistoryEntry & { preview?: string }>;
  reprint(id: number, slot: Slot): Promise<Submission>;
}
