import { richLinesFromInput, type LabelInput } from '../../src/lib/label';
import { rasterizeLabel } from '../../src/lib/webusb';
import { prepareFonts } from '../../src/lib/google-fonts';

export async function rasterizeHosted(input: LabelInput) {
  const css = await prepareFonts(richLinesFromInput(input).flatMap(line => line.segments));
  return rasterizeLabel(input, css);
}
