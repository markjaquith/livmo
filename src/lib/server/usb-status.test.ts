import { expect, test } from 'bun:test';
import { createUsb } from './usb';

function reply(productId: number, status: number) {
 return {stdout:JSON.stringify({productId, status}), stderr:''};
}

test('overlapping status requests share one probe; later checks see device changes', async () => {
 const calls: string[][] = [];
 const usb = createUsb(async args => {
  calls.push(args);
  if (calls.length === 2) throw Object.assign(new Error('missing'), {code:2});
  return calls.length === 1 ? reply(34, 3) : reply(32, 0x43);
 }, {});
 for (const expected of [
  {status:'Idle', rollCount:2, ok:true},
  {status:'Disconnected', rollCount:null, ok:false},
  {status:'Busy', rollCount:1, ok:false}
 ]) {
  const readings = await Promise.all(Array.from({length:10}, () => usb.printerStatus()));
  for (const reading of readings) expect(reading).toMatchObject({...expected, jobCount:0});
 }
 expect(calls).toEqual([['status-json'], ['status-json'], ['status-json']]);
});

test('queued jobs supersede an active probe and stay serialized across failure', async () => {
 const probe = Promise.withResolvers<void>();
 const started = Promise.withResolvers<void>();
 const finish = Promise.withResolvers<void>();
 const events: string[] = [];
 const usb = createUsb(async ([command]) => {
  events.push(command);
  if (events.length === 1) await probe.promise;
  if (command === 'first') {
   started.resolve();
   await finish.promise;
  }
  return reply(33, events.length === 1 ? 3 : 0x23);
 }, {});
 const reading = usb.printerStatus();
 await Promise.resolve();
 const shared = usb.printerStatus();
 const first = usb.sendJob(['first']);
 const second = usb.sendJob(['second']);
 const busy = {status:'Busy', ok:true, jobCount:2};
 expect(await usb.printerStatus()).toMatchObject(busy);
 expect(events).toEqual(['status-json']);
 probe.resolve();
 await started.promise;
 for (const result of await Promise.all([reading, shared, usb.printerStatus()]))
  expect(result).toMatchObject({...busy, rollCount:1});
 expect(events).toEqual(['status-json', 'first']);
 finish.reject(new Error('print failed'));
 await expect(first).rejects.toThrow('print failed');
 await second;
 expect(await usb.printerStatus()).toMatchObject({status:'Out of labels', ok:false, jobCount:0});
 expect(events).toEqual(['status-json', 'first', 'second', 'status-json']);
});
