import { expect, test } from 'bun:test';
import { createUsb, UnsupportedRollError } from './usb';

function mockUsb(env: Record<string, string> = {}) {
 const calls: string[][] = [];
 let reply: unknown = {productId:32, status:3};
 const usb = createUsb(async args => {
  calls.push(args);
  if (reply instanceof Error) throw reply;
  return {stdout:JSON.stringify(reply), stderr:''};
 }, env);
 return {...usb, calls, respond(value: unknown) { reply = value; }};
}

for (const [productId, model] of [
 [32, 'DYMO LabelWriter 450'],
 [33, 'DYMO LabelWriter 450 Turbo'],
 [34, 'DYMO LabelWriter 450 Twin Turbo']
] as const) {
 test(`${model}: reports rolls, retains them while queued and handles paper-out`, async () => {
  const usb = mockUsb({LIVMO_USB_OFFLINE_PRODUCT_ID:'34'});
  const twin = productId === 34;
  const info = {model, printer:model.replaceAll(' ', '_'), rollCount:twin ? 2 : 1,
   slots:twin ? ['Left','Right'] : ['Left']};
  usb.respond({productId, status:3});
  expect(await usb.printerStatus()).toMatchObject({...info, status:'Idle', ok:true});
  const job = usb.sendJob(['print','Left','test.pdf']);
  expect(await usb.printerStatus()).toMatchObject({...info, status:'Busy', jobCount:1, ok:true});
  await job;
  expect(usb.calls).toEqual([['status-json'], ['print','Left','test.pdf']]);
  usb.respond({productId, status:0x23});
  expect(await usb.printerStatus()).toMatchObject({...info, status:'Out of labels', ok:twin, accepting:twin});
  usb.respond({productId, status:0x83});
  expect(await usb.printerStatus()).toMatchObject({...info, status:'Printer error', ok:false});
 });
}

test('disconnects, failed probes and invalid native fields clear capabilities', async () => {
 const usb = mockUsb();
 const disconnected = Object.assign(new Error('missing'), {code:2});
 for (const reply of [disconnected, new Error('timeout'), {productId:35,status:3},
  {productId:'32',status:3}, {productId:32,status:'3'}, {productId:32,status:256}]) {
  usb.respond({productId:33,status:3});
  expect((await usb.printerStatus()).rollCount).toBe(1);
  usb.respond(reply);
  expect(await usb.printerStatus()).toMatchObject({status:reply === disconnected ? 'Disconnected' : 'Unavailable',
   connected:false, ok:false, model:null, printer:null, slots:[], rollCount:null});
 }
});

test('only unsupported roll errors are translated, without a status probe', async () => {
 const usb = mockUsb();
 const args = ['print','Right','test.pdf'];
 for (const code of [1, 2, 3]) {
  const failure = Object.assign(new Error('private command path'), {code});
  usb.respond(failure);
  if (code === 3) await expect(usb.sendJob(args)).rejects.toBeInstanceOf(UnsupportedRollError);
  else await expect(usb.sendJob(args)).rejects.toBe(failure);
 }
 expect(usb.calls).toEqual([args, args, args]);
});

test('offline encode appends a decimal PID only for an explicit override', async () => {
 for (const pid of ['', '32', '33', '34']) {
  const usb = mockUsb(pid ? {LABEL_DB_PATH:':memory:', LIVMO_USB_OFFLINE_PRODUCT_ID:pid} : {LIVMO_USB_OFFLINE:'1'});
  const job = usb.sendJob(['print','Left','test.pdf']);
  expect(await usb.printerStatus()).toMatchObject({status:'Busy', rollCount:!pid || pid === '34' ? 2 : 1});
  await job;
  expect(usb.calls).toEqual([['encode','Left','test.pdf', ...(pid ? [pid] : [])]]);
 }
 const invalid = mockUsb({LIVMO_USB_OFFLINE:'1', LIVMO_USB_OFFLINE_PRODUCT_ID:'0x20'});
 expect((await invalid.printerStatus()).status).toBe('Unavailable');
 await expect(invalid.sendJob(['print','Left','test.pdf'])).rejects.toThrow('OFFLINE_PRODUCT_ID');
 expect(invalid.calls).toEqual([]);
});
