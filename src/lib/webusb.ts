import { capabilities, decodeStatus, UnsupportedRollError } from './dymo';
import { resolveFontCss, type LabelInput } from './label';
import { escapeXml, renderLabelSvg } from './label-render';
import { stock } from './label-stock';

// The subset of WebUSB used by the 450 series. No native modules or server calls.
type Endpoint = { type: string; direction: string; endpointNumber: number };
type Device = {
  vendorId: number;
  productId: number;
  opened: boolean;
  configuration: { interfaces: Array<{
    interfaceNumber: number;
    alternate: { interfaceClass: number; endpoints: Endpoint[] };
  }> } | null;
  open(): Promise<void>;
  selectConfiguration(value: number): Promise<void>;
  claimInterface(value: number): Promise<void>;
  releaseInterface(value: number): Promise<void>;
  transferOut(endpoint: number, data: Uint8Array): Promise<{ status: string; bytesWritten: number }>;
  transferIn(endpoint: number, length: number): Promise<{ status: string; data?: DataView }>;
  close(): Promise<void>;
};
type USB = { requestDevice(options: { filters: { vendorId: number; productId: number }[] }): Promise<Device> };
type Slot = 'Left' | 'Right';
const filters = [32, 33, 34].map(productId => ({ vendorId: 0x0922, productId }));

// Match the 300 dpi portrait page and crop in native/livmo-usb.c.
export async function rasterizeLabel(input: LabelInput, fontCss = '') {
  const { width, height, pageWidth, pageHeight, x: left, y: top } = stock(input.stockId);
  const canvas = document.createElement('canvas');
  canvas.width = pageWidth;
  canvas.height = pageHeight;
  const ctx = canvas.getContext('2d')!;
  const svg = renderLabelSvg(input, segment => {
    ctx.font = `${segment.italic ? 'italic' : 'normal'} ${segment.bold ? 700 : 400} 100px ${resolveFontCss(segment.fontFamily)}`;
    return ctx.measureText(segment.text).width / 100;
  });
  const image = new Image();
  // Image decoding has its own font set, isolated from document.fonts.
  const source = fontCss ? svg.replace('</svg>', () => `<style>${escapeXml(fontCss)}</style></svg>`) : svg;
  image.src = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml' }));
  try {
    await image.decode();
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, pageWidth, pageHeight);
    ctx.drawImage(image, 0, 0, pageWidth, pageHeight);
  } finally {
    URL.revokeObjectURL(image.src);
  }
  const pixels = ctx.getImageData(0, 0, pageWidth, pageHeight);
  const dots = new Uint8Array(width * height);
  for (let y = 0; y < pageHeight; y++) {
    for (let x = 0; x < pageWidth; x++) {
      const i = 4 * (y * pageWidth + x);
      const black = pixels.data[i + 1] < 128;
      if (black) {
        if (x < left || x >= left + width || y < top || y >= top + height)
          throw new Error('Text extends outside the printable area. Shorten the label.');
        dots[(y - top) * width + x - left] = 1;
      }
      pixels.data.fill(black ? 0 : 255, i, i + 3);
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return { canvas, dots };
}

export function encodeLabel(dots: Uint8Array, product: number, slot: Slot, stockId?: string) {
  const { width, height, stride, pageHeight } = stock(stockId);
  const { rollCount } = capabilities(product);
  if (slot !== 'Left' && slot !== 'Right') throw new Error('Choose a roll.');
  if (rollCount === 1 && slot === 'Right') throw new UnsupportedRollError();
  if (dots.length !== width * height || !dots.some(Boolean)) throw new Error('Empty or invalid label.');
  const reset = new Uint8Array(156).fill(27);
  const setup = [27,81,0,0, 27,66,0, 27,104, 27,101];
  if (rollCount === 2) setup.push(27,113,slot === 'Left' ? 49 : 50);
  const page = new Uint8Array(10 + height * (stride + 1) + 2);
  page.set([27,76,pageHeight >> 8,pageHeight & 255, 27,66,0, 27,68,stride]);
  let end = 10;
  for (let y = 0; y < height; y++) {
    const row = 10 + y * (stride + 1);
    page[row] = 0x16;
    for (let x = 0; x < width; x++) {
      if (!dots[y * width + x]) continue;
      page[row + 1 + (x >> 3)] |= 0x80 >> (x & 7);
      end = row + 1 + stride;
    }
  }
  page.set([27,71], end);
  return { reset, setup: Uint8Array.from(setup), page: page.slice(0, end + 2), eject: Uint8Array.of(27,69) };
}

async function timed<T>(transfer: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([transfer, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('USB transfer timed out.')), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

export async function connectWebUSB(usb = (navigator as Navigator & { usb?: USB }).usb) {
  if (!usb?.requestDevice) throw new Error('WebUSB is unavailable in this browser.');
  const device = await usb.requestDevice({ filters });
  if (device.vendorId !== 0x0922) throw new Error('Expected a DYMO printer.');
  const printer = capabilities(device.productId);
  let busy = false;

  // Claim only for the duration of a single operation so the API can use
  // the same printer between jobs. Never reset it or detach a driver.
  async function session(job?: ReturnType<typeof encodeLabel>, copies = 1) {
    if (!Number.isInteger(copies) || copies < 1 || copies > 99) throw new Error('Expected 1–99 copies.');
    if (busy) throw new Error('Another USB operation is in progress.');
    busy = true;
    let claimed: number | undefined;
    try {
      await device.open();
      if (!device.configuration) await device.selectConfiguration(1);
      const iface = device.configuration?.interfaces.find(i => i.alternate.interfaceClass === 7);
      if (!iface) throw new Error('Missing printer interface.');
      const endpoint = (direction: string) => iface.alternate.endpoints.find(
        e => e.direction === direction && e.type === 'bulk'
      )?.endpointNumber;
      const out = endpoint('out'), input = endpoint('in');
      if (!out || !input) throw new Error('Missing USB printer endpoints.');
      await device.claimInterface(iface.interfaceNumber);
      claimed = iface.interfaceNumber;
      async function write(bytes: Uint8Array) {
        const result = await timed(device.transferOut(out!, bytes), 10000);
        if (result.status !== 'ok' || result.bytesWritten !== bytes.length) throw new Error('Incomplete USB write.');
      }
      async function status() {
        await write(Uint8Array.of(27,65));
        const { status, data } = await timed(device.transferIn(input!, 64), 2000);
        if (status !== 'ok' || !data?.byteLength) throw new Error('No printer status.');
        return decodeStatus(data.getUint8(data.byteLength - 1));
      }
      const initial = await status();
      if (!job) return initial;
      if (initial === 'Busy' || initial === 'Printer error') throw new Error(initial);
      await write(job.reset);
      await write(job.setup);
      // The selected roll can differ from the one checked on connection.
      for (let copy = 0; copy < copies; copy++) {
        for (let i = 0; ; i++) {
          const state = await status();
          if (state === 'Idle') break;
          if (state !== 'Busy' || i === 49) throw new Error(state);
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        await write(job.page);
      }
      await write(job.eject);
      return 'Submitted';
    } finally {
      try {
        if (claimed !== undefined) await device.releaseInterface(claimed);
      } finally {
        try { if (device.opened) await device.close(); }
        finally { busy = false; }
      }
    }
  }
  return {
    ...printer,
    device,
    status: () => session(),
    print: (dots: Uint8Array, slot: Slot, copies = 1, stockId?: string) => session(encodeLabel(dots, device.productId, slot, stockId), copies)
  };
}

export { encodeLabel as encode30252 };
