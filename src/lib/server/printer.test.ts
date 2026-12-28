import { describe, expect, test } from 'bun:test';
import { readFileSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { printLabel } from './printer';

describe('DYMO print quantity', () => {
  test.each([[undefined, 1], [0, 1], [2.9, 2], [100, 99]] as const)(
    'renders quantity %s as %s pages with the calibrated label size',
    async (quantity, expectedPages) => {
      const result = await printLabel({ text: 'Quantity boundary check' }, true, quantity);
      try {
        const pdf = await PDFDocument.load(readFileSync(result.pdfPath));
        expect(pdf.getPageCount()).toBe(expectedPages);
        for (const page of pdf.getPages()) {
          expect(page.getWidth()).toBeCloseTo(78.96);
          expect(page.getHeight()).toBeCloseTo(252);
        }
        expect(result.command).toEqual(['./native/livmo-usb', 'print', 'Left', result.pdfPath]);
      } finally {
        rmSync(dirname(result.pdfPath), { recursive: true, force: true });
      }
    }
  );
  test('renders three labels as three PDF pages without relying on driver copies', async () => {
    const result = await printLabel({ text: 'Quantity regression check' }, true, 3, 'Right');
    try {
      const pdf = await PDFDocument.load(readFileSync(result.pdfPath));
      expect(pdf.getPageCount()).toBe(3);
      expect(result.command).toEqual(['./native/livmo-usb', 'print', 'Right', result.pdfPath]);
      expect(result.stdout).toBe('');
    } finally {
      rmSync(dirname(result.pdfPath), { recursive: true, force: true });
    }
  });
});
