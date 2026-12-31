import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { plainTextFromLines, printQuantity, richLinesFromInput, tiptapDocFromLines, type LabelInput } from '#lib/label.js';
import { sendJob, UnsupportedRollError, usbHelper } from './usb';
import type { PrintMetadata } from '#lib/print-history.js';
import { productionPrintHistory, type ArchiveInput, type PrintHistoryRepository } from './print-history';
import { renderLabelSvg } from '../label-render';
import { measurePrintedText } from './text-measure';
import { dirname } from 'node:path';
import { stock, defaultStock, StockError, checkStock } from '../label-stock';

const execFileAsync = promisify(execFile);
export type PrintResult = {
 stockId?: string;
 dryRun: boolean;
 command: string[];
 pdfPath: string;
 svgPath: string;
 stdout: string;
 stderr: string;
 historyId?: number;
 historyWarning?: string;
};
export type PrintSlot = 'Left' | 'Right';
export function printRequestError(error: unknown) {
 if (error instanceof UnsupportedRollError || error instanceof StockError) return {error:error.message};
 throw error;
}

export function printSlot(value: unknown): PrintSlot {
 return value === 'Right' || value === 'right' ? 'Right' : 'Left';
}

type Dependencies = {
 exec: (command: string, args: string[]) => Promise<{stdout: string; stderr: string}>;
 history: () => Promise<PrintHistoryRepository>;
};
function paths() {
 const dir = mkdtempSync(join(tmpdir(), 'livmo-label-'));
 return {svgPath: join(dir, 'label.svg'), pdfPath: join(dir, 'label.pdf')};
}

export function createPrinter(deps: Dependencies) {
 async function submit(archive: ArchiveInput, files: ReturnType<typeof paths>, dryRun: boolean): Promise<PrintResult> {
  const args = ['print', archive.slot, files.pdfPath];
  const stockId = stock(archive.stockId).id;
  if (stockId !== defaultStock) args.push(`--stock=${stockId}`);
  const command = [usbHelper, ...args];
  if (dryRun) return {stockId, dryRun, command, ...files, stdout: '', stderr: ''};
  const history = await deps.history();
  // Durable archive first: a storage failure must never submit an unrecorded job.
  const historyId = history.pending(archive);
  let output;
  try { output = await deps.exec(usbHelper, args); }
  catch (error) {
   try { history.failed(historyId); } catch { /* Pending rows remain invisible. */ }
   throw error;
  }
  let historyWarning: string | undefined;
  try { history.submitted(historyId); }
  catch {
   // USB transfer completed. Returning an error would invite duplicate physical jobs.
   // The durable pending archive remains recoverable, but hidden until reconciled.
   historyWarning = 'Print accepted, but history confirmation failed. Do not retry the print; its durable archive awaits reconciliation.';
  }
  return {stockId, dryRun, command, ...files, ...output, historyId, ...(historyWarning ? {historyWarning} : {})};
 }
 async function printLabel(input: LabelInput, dryRun = false, quantity = 1, slot: PrintSlot = 'Left', metadata: PrintMetadata = {}): Promise<PrintResult> {
  const copies = printQuantity(quantity);
  const inputSlot = printSlot(slot);
  const profile = stock(input.stockId);
  const lines = richLinesFromInput(input);
  const content = tiptapDocFromLines(lines);
  const text = plainTextFromLines(lines);
  const fitMode = input.fitMode === 'none' || input.fitMode === 'shrink' ? input.fitMode : 'auto';
  // Snapshot metadata before the asynchronous renderer, independently of the caller.
  const source = structuredClone(metadata.source ?? {kind:'label' as const,id:null,name:metadata.name ?? text.slice(0,40),content,values:{}});
  const name = metadata.name?.trim() || source.name || text.slice(0,40) || 'Untitled label';
  const files = paths();
  const measure = await measurePrintedText(lines, dirname(files.svgPath));
  const svg = Buffer.from(renderLabelSvg({lines, fitMode, stockId: profile.id}, measure));
  writeFileSync(files.svgPath, svg);
  // Each frozen PDF page maps to one physical label.
  await deps.exec('rsvg-convert', ['--format=pdf', '--output', files.pdfPath, ...Array(copies).fill(files.svgPath)]);
  return submit({profile,stockId:profile.id,name,text,content,fitMode,quantity:copies,slot:inputSlot,sourceKind:source.kind,source,svg,pdf:readFileSync(files.pdfPath)}, files, dryRun);
 }
 async function reprintHistory(id: number, quantity = 1, slot: PrintSlot = 'Left', dryRun = false): Promise<PrintResult | undefined> {
  const history = await deps.history();
  const entry = history.get(id);
  const artifacts = history.artifacts(id);
  if (!entry || !artifacts) return undefined;
  const copies = printQuantity(quantity);
  let pdf: Uint8Array = artifacts.pdf;
  if (copies !== entry.quantity) {
   // Repackage the already-rendered first label page. Never regenerate its text,
   // fonts or layout, and never multiply an archived multi-page job by quantity.
   const { PDFDocument } = await import('pdf-lib');
   const frozen = await PDFDocument.load(pdf);
   const output = await PDFDocument.create();
   for (let i = 0; i < copies; i++) {
    const [page] = await output.copyPages(frozen, [0]);
    output.addPage(page);
   }
   pdf = await output.save();
  }
  const files = paths();
  writeFileSync(files.svgPath, artifacts.svg);
  writeFileSync(files.pdfPath, pdf);
  const profile = entry.profile ?? stock(entry.stockId);
  if (profile.version !== stock(profile.id).version) throw new StockError('Archived stock geometry has changed.');
  return submit({profile,stockId:profile.id,name:entry.name,text:entry.text,content:entry.content,fitMode:entry.fitMode,quantity:copies,slot:printSlot(slot),sourceKind:'history',source:{kind:'history',id,originalSource:entry.source},reprintOfId:id,svg:artifacts.svg,pdf}, files, dryRun);
 }
 return { printLabel, reprintHistory };
}
const printer = createPrinter({exec: (command,args) => command === usbHelper ? sendJob(args) : execFileAsync(command,args), history: productionPrintHistory});
export const printLabel = printer.printLabel;
// Resolve at the API boundary. Standalone rendering and tests never open the live database.
export const printAssigned: typeof printLabel = async (input, dryRun, quantity, slot = 'Left', metadata) => {
 const { rolls } = await import('./rolls');
 const assigned = rolls()[slot];
 const stockId = input.stockId === undefined ? assigned : stock(input.stockId).id;
 if (!dryRun) checkStock(slot, assigned, stockId);
 return printLabel({...input, stockId}, dryRun, quantity, slot, metadata);
};
export const reprintHistory = printer.reprintHistory;
