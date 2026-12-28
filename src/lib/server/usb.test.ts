import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { printLabel } from './printer';
import { decodeStatus, usbHelper } from './usb';

test('USB status distinguishes ready, feeding, paper out and error', () => {
 expect([3, 0x43, 0x23, 0x83].map(decodeStatus)).toEqual(['Idle','Busy','Out of labels','Printer error']);
});

test('offline Twin Turbo stream selects roll, prints identical pages and ejects once', async () => {
 execFileSync('make', ['-C','native']);
 const result = await printLabel({text:'Livmo USB'}, true, 2);
 try {
  const encode = (roll:string) => execFileSync(usbHelper, ['encode',roll,result.pdfPath]);
  const left = encode('Left');
  const right = encode('Right');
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
