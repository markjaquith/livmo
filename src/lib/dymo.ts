export function decodeStatus(bits: number) {
 if (bits & 0x20) return 'Out of labels';
 if (bits & 0x80) return 'Printer error';
 if ((bits & 0x40) || !(bits & 2)) return 'Busy';
 return 'Idle';
}

export function capabilities(productId: unknown) {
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
