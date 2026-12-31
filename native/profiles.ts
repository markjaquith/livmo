import { stocks } from '../src/lib/label-stock';

for (const s of stocks) {
  console.log(`{"${s.id}", ${s.pageWidth}, ${s.pageHeight}, ${s.x}, ${s.y}, ${s.width}, ${s.height}},`);
}
