import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, join } from 'node:path';
import { realpathSync } from 'node:fs';

const exec = promisify(execFile);
// Resolve the current symlink once so a release switch cannot mix versions.
const entry = process.argv[1] ?? '';
export const usbHelper = /(?:^|\/)build\/index\.js$/.test(entry)
 ? join(dirname(realpathSync(entry)), 'livmo-usb')
 : process.env.LIVMO_BUILD_DIR ? join(process.env.LIVMO_BUILD_DIR, 'livmo-usb') : './native/livmo-usb';

export function decodeStatus(bits: number) {
 if (bits & 0x20) return 'Out of labels';
 if (bits & 0x80) return 'Printer error';
 if ((bits & 0x40) || !(bits & 2)) return 'Busy';
 return 'Idle';
}

function capabilities(productId: unknown) {
 const model = productId === 32 ? 'DYMO LabelWriter 450'
  : productId === 33 ? 'DYMO LabelWriter 450 Turbo'
  : productId === 34 ? 'DYMO LabelWriter 450 Twin Turbo' : null;
 if (!model) throw new Error('Invalid USB product ID');
 const rollCount: 1 | 2 = productId === 34 ? 2 : 1;
 return {model, printer:model.replaceAll(' ', '_'), rollCount,
  slots:rollCount === 2 ? ['Left', 'Right'] : ['Left']} as const;
}

export class UnsupportedRollError extends Error {
 constructor() {
  super('This printer has no Right roll. Use Left or omit the roll selection.');
 }
}

type Run = (args: string[]) => Promise<{stdout:string; stderr:string}>;
export function createUsb(run: Run, env: Record<string, string | undefined>) {
 const offline = env.LIVMO_USB_OFFLINE === '1' || env.LABEL_DB_PATH === ':memory:';
 const pid = offline ? env.LIVMO_USB_OFFLINE_PRODUCT_ID : undefined;
 function offlineId() {
  if (pid === undefined) return 34;
  if (!/^3[234]$/.test(pid)) throw new Error('LIVMO_USB_OFFLINE_PRODUCT_ID must be 32, 33 or 34');
  return Number(pid);
 }

 // Status requests and print jobs share one bidirectional USB interface.
 let tail = Promise.resolve();
 let jobs = 0;
 let detected: ReturnType<typeof capabilities> | null = null;
 function exclusive<T>(task: () => Promise<T>) {
  const result = tail.then(task);
  tail = result.then(() => {}, () => {});
  return result;
 }

 async function sendJob(args: string[]) {
  jobs++;
  try {
   return await exclusive(async () => {
    // Live jobs always let the helper identify the attached printer afresh.
    if (!offline) return run(args);
    const encode = ['encode', ...args.slice(1)];
    if (pid !== undefined) encode.push(String(offlineId()));
    return run(encode);
   });
  } catch (error) {
   // livmo-usb exits with UNSUPPORTED_ROLL before transferring any bytes.
   if ((error as {code?:number})?.code === 3) throw new UnsupportedRollError();
   throw error;
  } finally { jobs--; }
 }

 async function printerStatus() {
  let status = 'Busy';
  let message = '';
  const queued = jobs > 0;
  try {
   if (offline) detected = capabilities(offlineId());
   if (!queued) {
    if (offline) status = 'Idle';
    else {
     const {stdout} = await exclusive(() => run(['status-json']));
     const value = JSON.parse(stdout);
     if (!Number.isInteger(value?.status) || value.status < 0 || value.status > 255)
      throw new Error('Invalid USB status');
     detected = capabilities(value.productId);
     status = decodeStatus(value.status);
    }
   }
  } catch (error) {
   detected = null;
   status = (error as {code?:number})?.code === 2 ? 'Disconnected' : 'Unavailable';
   message = error instanceof Error ? error.message : status;
  }
  const connected = status !== 'Disconnected' && status !== 'Unavailable';
  // Paper-out describes only the selected roll. A Twin can switch sides.
  const ok = status === 'Idle' || (status === 'Out of labels' && detected?.rollCount === 2)
   || (status === 'Busy' && queued);
  const info = detected ?? {printer:null, model:null, rollCount:null, slots:[]};
  return {ok, ...info, status, connected, enabled:connected, accepting:ok,
   jobCount:jobs, message:message || status, checkedAt:new Date().toISOString()};
 }
 return {sendJob, printerStatus};
}

export const {sendJob, printerStatus} = createUsb(async args => {
 if (args[0] === 'encode') {
  await exec(usbHelper, args, {encoding:'buffer', maxBuffer: 4 * 1024 * 1024});
  return {stdout:'Offline USB simulation', stderr:''};
 }
 return exec(usbHelper, args, args[0] === 'status-json' ? {timeout:5000} : {});
}, process.env);
