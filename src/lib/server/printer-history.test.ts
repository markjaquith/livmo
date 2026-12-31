import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { PDFArray, PDFDocument, PDFRawStream } from 'pdf-lib';
import { createPrintHistoryRepository } from './print-history';
import { createPrinter as makePrinter } from './printer';

let tempDir: string;
beforeEach(() => { tempDir = mkdtempSync(join(tmpdir(), 'livmo-printer-test-')); });
afterEach(() => rmSync(tempDir, {recursive:true, force:true}));
function createPrinter(deps: Parameters<typeof makePrinter>[0]) {
 return makePrinter({...deps, tempDir});
}

function setup(reject = false) {
 const db = new Database(':memory:');
 const history = createPrintHistoryRepository(db);
 const jobs: {args: string[]; pdf: Buffer<ArrayBuffer>; svg: Buffer<ArrayBuffer>}[] = [];
 const exec = async (command: string, args: string[]) => {
  if (command === 'rsvg-convert') {
   const pdf = await PDFDocument.create();
   for (const _ of args.slice(3)) {
    const page = pdf.addPage([78.96, 252]);
    page.drawText('Frozen page content', { x: 8, y: 100, size: 7 });
   }
   writeFileSync(args[2], await pdf.save());
  } else {
   expect(command).toBe('./native/livmo-usb');
   expect((db.query("SELECT status FROM print_history ORDER BY id DESC LIMIT 1").get() as any).status).toBe('pending');
   jobs.push({args, pdf: readFileSync(args[2]), svg: readFileSync(join(dirname(args[2]), 'label.svg'))});
   if (reject) throw new Error('USB rejected');
  }
  return {stdout: 'accepted', stderr: ''};
 };
 return {db, history, jobs, printer: createPrinter({exec, history: async () => history})};
}
const expectRemoved = (pdfPath: string) => expect(existsSync(dirname(pdfPath))).toBe(false);

describe('archive before queue submission', () => {
 test('later jobs expire only marked previews after one hour, including across printer instances', async () => {
  const {db, printer, history, jobs} = setup();
  try {
   const original = await printer.printLabel({text:'Original'});
   const preview = (await printer.reprintHistory(original.historyId!, 1, 'Right', true))!;
   expect(readFileSync(preview.pdfPath)).toEqual(jobs[0].pdf);
   expect(readFileSync(preview.svgPath)).toEqual(jobs[0].svg);
   const dir = dirname(preview.pdfPath);
   const other = join(dir, 'keep.txt');
   writeFileSync(other, 'keep');
   const outside = join(tempDir, 'label.pdf');
   writeFileSync(outside, 'untouched');
   writeFileSync(join(tempDir, '.dry-run'), '');
   utimesSync(join(tempDir, '.dry-run'), 1, 1);
   symlinkSync(tempDir, join(dirname(dir), 'job-abcdef'));
   const fresh = await printer.printLabel({text:'Fresh'}, true);
   const age = (path: string, minutes: number) =>
    utimesSync(join(dirname(path), '.dry-run'), 1, new Date(Date.now() - minutes * 60000));
   age(fresh.pdfPath, 59);
   age(preview.pdfPath, 61);
   let rejectedPath = '';
   const next = createPrinter({history:async()=>history, exec:async(_,args)=>{
    rejectedPath = args[2];
    throw new Error('USB rejected');
   }});
   await expect(next.reprintHistory(original.historyId!)).rejects.toThrow('USB rejected');
   expectRemoved(rejectedPath);
   expect(existsSync(preview.pdfPath)).toBe(false);
   expect(existsSync(preview.svgPath)).toBe(false);
   expect(readFileSync(other, 'utf8')).toBe('keep');
   expect(readFileSync(outside, 'utf8')).toBe('untouched');
   expect(existsSync(fresh.pdfPath)).toBe(true);
   expect(Buffer.from(history.artifacts(original.historyId!)!.pdf)).toEqual(jobs[0].pdf);
  } finally { db.close(); }
 });
 test('failed dry run removes partial rendering', async () => {
  let pdfPath = '';
  const printer = createPrinter({
   history: async () => {throw new Error('unexpected archive');},
   exec: async (_, args) => {
    pdfPath = args[2];
    writeFileSync(pdfPath, 'partial');
    throw new Error('renderer failed');
   }
  });
  await expect(printer.printLabel({text:'Dry'}, true)).rejects.toThrow('renderer failed');
  expectRemoved(pdfPath);
 });
 test.each([true,false])('unexpected files survive cleanup without changing USB outcome (reject=%s)', async reject => {
  const {db, history} = setup();
  let other = '';
  try {
   const printer = createPrinter({history:async()=>history, exec:async (cmd,args)=>{
    if (cmd === 'rsvg-convert') writeFileSync(args[2], '%PDF');
    else {
     other = join(dirname(args[2]), 'other');
     writeFileSync(other, 'keep');
     if (reject) throw new Error('USB rejected');
    }
    return {stdout:'accepted',stderr:''};
   }});
   const job = printer.printLabel({text:'Test'});
   if (reject) await expect(job).rejects.toThrow('USB rejected');
   else expect((await job).stdout).toBe('accepted');
   expect(readFileSync(other,'utf8')).toBe('keep');
   expect(existsSync(join(dirname(other),'label.pdf'))).toBe(false);
  } finally { db.close(); }
 });
 test('dry runs never resolve archive storage or submit jobs', async () => {
  const {db,printer,jobs} = setup();
  const isolated = createPrinter({history:async () => {throw new Error('must not open DB');},exec:async (_cmd,args) => {writeFileSync(args[2], '%PDF-dry');return {stdout:'',stderr:''};}});
  const result = await isolated.printLabel({text:'Dry'},true);
  try {expect(result.dryRun).toBe(true);expect(jobs).toHaveLength(0);expect(db.query('SELECT COUNT(*) AS n FROM print_history').get()).toEqual({n:0});} finally {db.close();}
 });
 test('archive insertion failure prevents USB submission', async () => {
  const {db,history,jobs} = setup();
  let files: string | undefined;
  db.exec("CREATE TRIGGER reject_archive BEFORE INSERT ON print_history BEGIN SELECT RAISE(FAIL, 'disk full'); END");
  const printer = createPrinter({history:async()=>history,exec:async (cmd,args)=>{expect(cmd).toBe('rsvg-convert');files=args[2];writeFileSync(args[2],'%PDF');return {stdout:'',stderr:''};}});
  await expect(printer.printLabel({text:'Cannot archive'})).rejects.toThrow('disk full');
  expect(jobs).toHaveLength(0);expectRemoved(files!);db.close();
 });
 test('rejected USB job remains failed and invisible', async () => {
  const {db,history,jobs,printer} = setup(true);
  await expect(printer.printLabel({text:'Rejected'})).rejects.toThrow('USB rejected');
  expect(history.list()).toEqual([]);
  expect(db.query('SELECT status FROM print_history').get()).toEqual({status:'failed'});
  expect(history.artifacts(1)).toBeNull();
  expectRemoved(jobs[0].args[2]);db.close();
 });
 test('post-submit storage failure returns success with warning, never resubmits', async () => {
  const {db,history,jobs,printer} = setup();
  const original = await printer.printLabel({text:'Archived'});
  db.exec("CREATE TRIGGER reject_confirmation BEFORE UPDATE OF status ON print_history WHEN NEW.status='submitted' BEGIN SELECT RAISE(FAIL, 'DB unavailable'); END");
  const result = await printer.reprintHistory(history.list()[0].id);
  expect(result?.stdout).toBe('accepted');expect(result?.historyWarning).toContain('Do not retry');
  expect(jobs).toHaveLength(2);expect(history.list()).toHaveLength(1);
  expect(db.query('SELECT status FROM print_history ORDER BY id DESC LIMIT 1').get()).toEqual({status:'pending'});
  expectRemoved(original.pdfPath);expectRemoved(result!.pdfPath);db.close();
 });
 test('reprint uses frozen PDF without rendering and does not multiply original quantity', async () => {
  const {db,history,jobs,printer} = setup();
  const original = await printer.printLabel({text:'Immutable'}, false, 3);
  const id = history.list()[0].id;
  const repeat = await printer.reprintHistory(id, 3, 'Right');
  const single = await printer.reprintHistory(id, 1, 'Left');
  try {
   expect(jobs[1].pdf).toEqual(jobs[0].pdf);
   const sourcePdf = await PDFDocument.load(jobs[0].pdf);
   const singlePdf = await PDFDocument.load(jobs[2].pdf);
   expect(singlePdf.getPageCount()).toBe(1);
   expect(singlePdf.getPage(0).getSize()).toEqual(sourcePdf.getPage(0).getSize());
   const streams = (pdf: PDFDocument) => {
    const contents = pdf.getPage(0).node.Contents();
    const items = contents instanceof PDFArray ? contents.asArray() : [contents];
    return items.map(item => {
     const stream = pdf.context.lookup(item!);
     expect(stream).toBeInstanceOf(PDFRawStream);
     return Array.from((stream as PDFRawStream).getContents());
    });
   };
   expect(streams(singlePdf)).toEqual(streams(sourcePdf));
   expect(jobs[2].args.slice(0,2)).toEqual(['print','Left']);
   expect(history.list()[0]).toMatchObject({sourceKind:'history',quantity:1,slot:'Left'});
   expect(history.get(history.list()[0].id)?.reprintOfId).toBe(id);
   expect(Buffer.from(history.artifacts(history.list()[0].id)!.svg)).toEqual(Buffer.from(history.artifacts(id)!.svg));
   for (const job of [original,repeat!,single!]) expectRemoved(job.pdfPath);
  } finally {db.close();}
 });
 test('successful job freezes actual bytes and normalized document before USB submission', async () => {
  const {db,history,jobs,printer} = setup();
  const result = await printer.printLabel({text: 'Hello Ada',fitMode:'shrink'}, false, 3, 'Right', {name:'Greeting'});
  try {
   expect(history.list(2)).toMatchObject([{name:'Greeting',text:'Hello Ada',quantity:3,slot:'Right',sourceKind:'label'}]);
   const id = history.list(2)[0].id;
   expect(Array.from(history.artifacts(id)!.pdf)).toEqual(Array.from(jobs[0].pdf));
   expect(Buffer.from(history.artifacts(id)!.svg)).toEqual(jobs[0].svg);
   expectRemoved(result.pdfPath);
   expect(history.get(id)?.content).toMatchObject({type:'doc'});
   expect(history.get(id)?.fitMode).toBe('shrink');
   expect(jobs[0].args.slice(0,2)).toEqual(['print','Right']);
  } finally {db.close();}
 });
});
