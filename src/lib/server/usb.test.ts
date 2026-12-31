import { expect, test } from 'bun:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { printLabel } from './printer';
import { decodeStatus, usbHelper } from './usb';
import { stocks } from '../label-stock';
import { encodeLabel } from '../webusb';

test('all six DYMO pages encode at their native feed length and printable stride', async () => {
 execFileSync('make', ['-C','native']);
 expect(stocks.map(s => [s.id,s.pageHeight,s.stride])).toEqual([
  ['30252',1050,38],['30321',1046,49],['30330',600,25],
  ['30336',638,34],['30323',1191,76],['30256',1200,84]
 ]);
 for (const s of stocks) {
  const result = await printLabel({text:'CR1220',stockId:s.id}, true);
  try {
   const bytes = execFileSync(usbHelper,['encode',...result.command.slice(2)]);
   const dots = new Uint8Array(s.width*s.height);
   dots[dots.length-1] = 1;
   const { page } = encodeLabel(dots,34,'Left',s.id);
   expect([...bytes.subarray(170,180)]).toEqual([...page.slice(0,10)]);
   expect(page.length).toBe(12+s.height*(s.stride+1));
   expect(page.at(-3)).toBe(128 >> ((s.width-1)%8));
   if (s.id !== '30252') expect(spawnSync(usbHelper,['encode','Left',result.pdfPath]).status).toBe(1);
  } finally { rmSync(dirname(result.pdfPath), {recursive:true,force:true}); }
 }
});

test('USB status distinguishes ready, feeding, paper out and error', () => {
 expect([3, 0x43, 0x23, 0x83].map(decodeStatus)).toEqual(['Idle','Busy','Out of labels','Printer error']);
});

test('offline 30252 streams select rolls only on Twin Turbo, repeat pages and eject once', async () => {
 execFileSync('make', ['-C','native']);
 const result = await printLabel({text:'Livmo USB'}, true, 2);
 try {
  const encode = (roll:string, ...pid:string[]) => execFileSync(usbHelper, ['encode',roll,result.pdfPath,...pid]);
  const left = encode('Left');
  const right = encode('Right');
  expect(left.equals(encode('Left','34'))).toBe(true);
  expect(right.equals(encode('Right','34'))).toBe(true);
  expect(left.subarray(0,156).equals(Buffer.alloc(156,27))).toBe(true);
  expect(left.subarray(156,167).toString()).toBe('\x1bQ\0\0\x1bB\0\x1bh\x1be');
  const single = Buffer.concat([left.subarray(0,167),left.subarray(170)]);
  for (const pid of ['32','33']) {
   expect(encode('Left',pid).equals(single)).toBe(true);
   const rejected = spawnSync(usbHelper,['encode','Right',result.pdfPath,pid]);
   expect(rejected.status).toBe(3);
   expect(rejected.stdout.length).toBe(0);
   expect(rejected.stderr.toString()).toContain('Right roll');
  }
  for (const pid of ['35','0x20','32junk']) {
   expect(spawnSync(usbHelper,['encode','Left',result.pdfPath,pid]).status).toBe(1);
  }
  expect(left.subarray(167,170).toString()).toBe('\x1bq1');
  expect(right.subarray(167,170).toString()).toBe('\x1bq2');
  expect(left.subarray(170).equals(right.subarray(170))).toBe(true);
  let offset = 170;
  const pages = [];
  for (let i = 0; i < 2; i++) {
   expect([...left.subarray(offset,offset+10)]).toEqual([27,76,4,26,27,66,0,27,68,38]);
   offset += 10;
   const start = offset;
   while (left[offset] === 22) offset += 39;
   const rows = (offset-start)/39;
   expect(rows).toBeGreaterThan(800);
   expect(rows).toBeLessThanOrEqual(963);
   pages.push(left.subarray(start,offset));
   expect(left.subarray(offset,offset+2).toString()).toBe('\x1bG');
   offset += 2;
  }
  expect(pages[0].equals(pages[1])).toBe(true);
  expect(left.subarray(offset).toString()).toBe('\x1bE');
 } finally { rmSync(dirname(result.pdfPath), {recursive:true,force:true}); }
});

test('fake USB identifies one supported device and rejects ambiguous or invalid jobs before transfer', async () => {
 const {pdfPath} = await printLabel({text:'USB detection'}, true);
 const dir = dirname(pdfPath);
 try {
  execFileSync('make',['-C','native','fake-usb',`TEST_DIR=${dir}`]);
  const run = (pids:string, ...args:string[]) => spawnSync(join(dir,'fake-usb'),args,{
   encoding:'utf8', env:{...process.env,TEST_PIDS:pids,FORBID_TRANSFER:args[0]==='print' ? '1' : undefined}
  });
  for (const pid of ['32','33','34']) {
   expect(run(pid,'status-json').stdout).toBe(`{"productId":${pid},"status":3}\n`);
   expect(run(pid,'status').stdout).toBe('3\n');
   if (pid !== '34') expect(run(pid,'print','Right',pdfPath).status).toBe(3);
  }
  expect(run('','status-json').status).toBe(2);
  for (const pids of ['32 33','33 34','34 34']) {
   expect(run(pids,'status-json').stderr).toContain('Multiple supported');
   expect(run(pids,'print','Left',pdfPath).stderr).toContain('Multiple supported');
  }
  expect(run('32','print','Right',pdfPath,'34').stderr).toContain('Usage:');
 } finally { rmSync(dir,{recursive:true,force:true}); }
});
