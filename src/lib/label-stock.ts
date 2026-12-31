// DYMO CUPS 1.4.0 lw450/lw450t/lw450tt: portrait page and imageable
// rectangle in 300 dpi dots, measured from top left. Retail sizes are nominal.
const defaults = { left: 14.4, right: 14.4, top: 6, bottom: 6 };
function profile(id: string, title: string, size: string, pageWidth: number, pageHeight: number,
  x: number, y: number, width: number, height: number, overrides: Partial<typeof defaults> = {}) {
  const stride = Math.ceil(width / 8);
  if (stride > 84 || x + width > pageWidth || y + height > pageHeight || pageHeight > 1200 || pageWidth > 694)
    throw new Error(`Invalid DYMO geometry: ${id}`);
  return { id, name: `DYMO ${id} ${title}`, size, pageWidth, pageHeight, x, y, width, height, stride,
    widthPt: pageWidth * 72 / 300, heightPt: pageHeight * 72 / 300,
    safe: { ...defaults, ...overrides }, version: 1 };
}

export const stocks = [
  profile('30252', 'Address', '1⅛″ × 3½″', 329, 1050, 18, 69, 299, 963),
  profile('30321', 'Large address', '1.4″ × 3½″', 422, 1046, 18, 67, 392, 961),
  profile('30330', 'Return address', '¾″ × 2″', 225, 600, 17, 68, 196, 514),
  profile('30336', 'Multipurpose', '1″ × 2⅛″', 300, 638, 17, 27, 271, 593),
  profile('30323', 'Shipping', '2⅛″ × 4″', 638, 1191, 18, 64, 608, 1109),
  profile('30256', 'Large shipping', '2⁵⁄₁₆″ × 4″', 694, 1200, 17, 70, 665, 1112)
];
export type Stock = typeof stocks[number];
export type Rolls = Record<'Left' | 'Right', string>;
export const defaultStock = '30252';
export class StockError extends Error {}
export function stock(id: unknown = defaultStock) {
  const found = stocks.find(item => item.id === id);
  if (!found) throw new StockError('Unknown DYMO label size.');
  return found;
}
export function checkStock(slot: keyof Rolls, assigned: string, expected = defaultStock) {
  if (assigned !== expected)
    throw new StockError(`${slot} roll is set to ${assigned}. Load and select ${expected} before printing.`);
}
