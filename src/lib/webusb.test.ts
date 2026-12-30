import { expect, test } from 'bun:test';
import { connectWebUSB, encode30252 } from './webusb';

const dots = new Uint8Array(299 * 963);
dots[0] = dots[298] = dots[299 * 2 + 7] = 1;

test('30252 packs black dots MSB first, preserves empty rows and trims trailing whitespace', () => {
  const { page } = encode30252(dots, 32, 'Left');
  expect([...page.slice(0, 12)]).toEqual([27,76,4,26,27,66,0,27,68,38,22,128]);
  expect(page[48]).toBe(0x20); // dot 298 is the third bit of the final byte
  expect(page[49]).toBe(22);
  expect([...page.slice(-3)]).toEqual([0,27,71]);
  expect(page[89]).toBe(1);
  expect(page.length).toBe(10 + 3 * 39 + 2);
  expect(() => encode30252(new Uint8Array(dots.length), 34, 'Left')).toThrow('Empty');
  expect(() => encode30252(dots, 33, 'Right')).toThrow('Right roll');
});

function mock(statuses: number[], shortWrite = false) {
  const writes: Uint8Array[] = [];
  const calls: string[] = [];
  const device = {
    vendorId: 0x0922, productId: 34, opened: false,
    configuration: { interfaces: [{ interfaceNumber: 0, alternate: {
      interfaceClass: 7, endpoints: ['in','out'].map(direction => ({ type: 'bulk', direction, endpointNumber: 2 }))
    } }] },
    async open() { this.opened = true; },
    async selectConfiguration() { throw Error('Already configured'); },
    async claimInterface() { calls.push('claim'); },
    async releaseInterface() { calls.push('release'); },
    async close() { calls.push('close'); this.opened = false; },
    async transferOut(endpoint: number, data: Uint8Array) {
      expect(endpoint).toBe(2);
      writes.push(data);
      return { status: 'ok', bytesWritten: shortWrite && data[1] === 76 ? 1 : data.length };
    },
    async transferIn() {
      return { status: 'ok', data: new DataView(Uint8Array.of(statuses.shift()!).buffer) };
    }
  };
  return { writes, calls, connect: () => connectWebUSB({ requestDevice: async () => device }) };
}

test('connection only queries status; one explicit job selects Right, checks again and ejects once', async () => {
  const { writes, calls, connect } = mock([3, 3, 3]);
  const printer = await connect();
  expect(await printer.status()).toBe('Idle');
  expect(writes.map(bytes => [...bytes])).toEqual([[27,65]]);
  await printer.print(dots, 'Right');
  expect(writes.map(bytes => bytes.length)).toEqual([2, 2, 156, 14, 2, 129, 2]);
  expect([...writes[3].slice(-3)]).toEqual([27,113,50]);
  expect([...writes[6]]).toEqual([27,69]);
  expect(calls).toEqual(['claim','release','close','claim','release','close']);
});

test('empty selected roll aborts before page; short write never retries or ejects', async () => {
  for (const short of [false, true]) {
    const { writes, calls, connect } = mock([3, short ? 3 : 0x23], short);
    const printer = await connect();
    await expect(printer.print(dots, 'Left')).rejects.toThrow(short ? 'Incomplete' : 'Out of labels');
    expect(writes.filter(data => data[1] === 76)).toHaveLength(short ? 1 : 0);
    expect(writes.some(data => data[1] === 69)).toBe(false);
    expect(calls).toEqual(['claim','release','close']);
  }
});
