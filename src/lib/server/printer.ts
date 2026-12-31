import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { plainTextFromLines, printQuantity, richLinesFromInput, tiptapDocFromLines, type LabelInput } from '#lib/label.js';
import { sendJob, UnsupportedRollError, usbHelper } from './usb';
import type { PrintMetadata } from '#lib/print-history.js';
import { productionPrintHistory, type ArchiveInput, type PrintHistoryRepository } from './print-history';
import { renderLabelSvg } from '../label-render';
import { measurePrintedText } from './text-measure';
import { GooglePrintError, googlePrintLayout } from './google-print';
import { isGoogleFont } from '../google-fonts';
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
 if (error instanceof UnsupportedRollError || error instanceof StockError || error instanceof GooglePrintError) return {error:error.message};
 throw error;
}

export function printSlot(value: unknown): PrintSlot {
 return value === 'Right' || value === 'right' ? 'Right' : 'Left';
}

type Dependencies = {
 tempDir?: string;
 exec: (command: string, args: string[]) => Promise<{stdout: string; stderr: string}>;
 history: () => Promise<PrintHistoryRepository>;
};
const dryRunLifetime = 60 * 60 * 1000;
type JobFiles = Pick<PrintResult, 'svgPath' | 'pdfPath'>;

function privateDirectory(path: string) {
 const stat = lstatSync(path);
 return stat.isDirectory() && stat.uid === process.getuid!() && !(stat.mode & 0o077);
}

function cleanJob(dir: string, expiredOnly: boolean) {
 try {
  if (!privateDirectory(dirname(dir)) || !privateDirectory(dir)) return;
  if (expiredOnly) {
   const marker = lstatSync(join(dir, '.dry-run'));
   if (!marker.isFile() || Date.now() - marker.mtimeMs < dryRunLifetime) return;
  }
  for (const name of ['label.svg', 'label.pdf', '.dry-run']) rmSync(join(dir, name), {force:true});
  rmdirSync(dir);
 } catch { /* Never mask an error or invite a retry of an accepted job. */ }
}

async function withJobFiles(base: string, run: (files: JobFiles) => Promise<PrintResult>) {
 const root = join(base, `livmo-server-print-${process.getuid!()}`);
 mkdirSync(root, {recursive:true, mode:0o700});
 if (!privateDirectory(root)) throw new Error('Expected a private print directory.');
 // Recover expired previews after a restart. Active jobs have no marker.
 try {
  for (const name of readdirSync(root)) {
   if (/^job-[a-zA-Z0-9]{6}$/.test(name)) cleanJob(join(root, name), true);
  }
 } catch { /* A failed sweep must not block printing. */ }
 const dir = mkdtempSync(join(root, 'job-'));
 let retained = false;
 try {
  const result = await run({svgPath:join(dir, 'label.svg'), pdfPath:join(dir, 'label.pdf')});
  if (result.dryRun) {
   writeFileSync(join(dir, '.dry-run'), '', {flag:'wx'});
   setTimeout(() => cleanJob(dir, true), dryRunLifetime + 1000).unref();
   retained = true;
  }
  return result;
 } finally {
  if (!retained) cleanJob(dir, false);
 }
}

export function createPrinter(deps: Dependencies) {
 async function submit(archive: ArchiveInput, files: JobFiles, dryRun: boolean): Promise<PrintResult> {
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
  return withJobFiles(deps.tempDir ?? tmpdir(), async files => {
   const directory = dirname(files.svgPath);
   const google = lines.some(line => line.segments.some(s => isGoogleFont(s.fontFamily)))
     ? await googlePrintLayout(lines, directory) : undefined;
   const measure = google?.measure ?? await measurePrintedText(lines, directory);
   const svg = Buffer.from(renderLabelSvg({lines, fitMode, stockId: profile.id}, measure, google?.renderLine));
   writeFileSync(files.svgPath, svg);
   // Each frozen PDF page maps to one physical label.
   await deps.exec('rsvg-convert', ['--format=pdf', '--output', files.pdfPath, ...Array(copies).fill(files.svgPath)]);
   return submit({profile,stockId:profile.id,name,text,content,fitMode,quantity:copies,slot:inputSlot,sourceKind:source.kind,source,svg,pdf:readFileSync(files.pdfPath)}, files, dryRun);
  });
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
  const profile = entry.profile ?? stock(entry.stockId);
  if (profile.version !== stock(profile.id).version) throw new StockError('Archived stock geometry has changed.');
  return withJobFiles(deps.tempDir ?? tmpdir(), files => {
   writeFileSync(files.svgPath, artifacts.svg);
   writeFileSync(files.pdfPath, pdf);
   return submit({profile,stockId:profile.id,name:entry.name,text:entry.text,content:entry.content,fitMode:entry.fitMode,quantity:copies,slot:printSlot(slot),sourceKind:'history',source:{kind:'history',id,originalSource:entry.source},reprintOfId:id,svg:artifacts.svg,pdf}, files, dryRun);
  });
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
