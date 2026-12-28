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
const offline = process.env.LIVMO_USB_OFFLINE === '1' || process.env.LABEL_DB_PATH === ':memory:';

// Status requests and print jobs share one bidirectional USB interface.
let tail = Promise.resolve();
let jobs = 0;
function exclusive<T>(run: () => Promise<T>) {
 const result = tail.then(run);
 tail = result.then(() => {}, () => {});
 return result;
}

export async function sendJob(args: string[]) {
 jobs++;
 try {
  return await exclusive(async () => {
   if (offline) {
    await exec(usbHelper, ['encode', ...args.slice(1)], {encoding:'buffer', maxBuffer: 4 * 1024 * 1024});
    return {stdout:'Offline USB simulation', stderr:''};
   }
   return exec(usbHelper, args);
  });
 } finally { jobs--; }
}

export function decodeStatus(bits: number) {
 if (bits & 0x20) return 'Out of labels';
 if (bits & 0x80) return 'Printer error';
 if ((bits & 0x40) || !(bits & 2)) return 'Busy';
 return 'Idle';
}

export async function printerStatus() {
 let status = 'Busy';
 let message = '';
 try {
  if (!jobs) {
   const value = offline ? '3' : (await exclusive(() => exec(usbHelper, ['status'], {timeout:5000}))).stdout.trim();
   if (!/^\d+$/.test(value) || Number(value) > 255) throw new Error('Invalid USB status');
   status = decodeStatus(Number(value));
  }
 } catch (error) {
  status = (error as {code?:number}).code === 2 ? 'Disconnected' : 'Unavailable';
  message = error instanceof Error ? error.message : status;
 }
 const connected = status !== 'Disconnected' && status !== 'Unavailable';
 // A paper-out reading applies only to the last selected roll. Allow switching
 // rolls; the helper checks the requested side before transmitting any rows.
 const ok = status === 'Idle' || status === 'Out of labels' || (status === 'Busy' && jobs > 0);
 return {ok, printer:'DYMO_LabelWriter_450_Twin_Turbo', status, connected,
  enabled:connected, accepting:ok, jobCount:jobs, message:message || status, checkedAt:new Date().toISOString()};
}
