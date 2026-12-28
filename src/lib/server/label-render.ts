import { getLabelTextLayout, labelSafeArea, labelStock, resolveFontCss, type LabelInput, type RichSegment } from '$lib/label';

export function escapeXml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function normalizeBoundarySpaces(segments: RichSegment[]) {
  const normalized: RichSegment[] = [];
  const neutralStyle = { fontFamily: 'Helvetica', bold: false, italic: false };

  for (const [index, segment] of segments.entries()) {
    const text = segment.text;
    const leading = text.match(/^\s+/)?.[0] ?? '';
    const trailing = text.match(/\s+$/)?.[0] ?? '';
    const bodyStart = leading.length;
    const bodyEnd = text.length - trailing.length;
    const body = text.slice(bodyStart, bodyEnd);

    if (leading) {
      normalized.push({ ...segment, ...neutralStyle, text: leading });
    }
    if (body) {
      normalized.push({ ...segment, text: body });
    }
    if (trailing) {
      normalized.push({ ...segment, ...(index === segments.length - 1 ? {} : neutralStyle), text: trailing });
    }
  }

  return normalized;
}

export function renderLabelSvg(input: LabelInput, measureSegmentWidth?: (segment: RichSegment) => number) {
  const layout = getLabelTextLayout(input, measureSegmentWidth);
  let y = -layout.blockHeight / 2;
  const textElements = layout.lines
    .map((line) => {
      y += line.lineHeight / 2;
      const currentY = y;
      y += line.lineHeight / 2;
      const tspans = normalizeBoundarySpaces(line.segments)
        .map((segment) => {
          return `<tspan font-family="${escapeXml(resolveFontCss(segment.fontFamily))}" font-weight="${segment.bold ? '700' : '400'}" font-style="${segment.italic ? 'italic' : 'normal'}">${escapeXml(segment.text)}</tspan>`;
        })
        .join('');
      return `<text x="0" y="${currentY}" dominant-baseline="middle" text-anchor="middle" font-size="${line.fontSize}" fill="#111827">${tspans}</text>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${labelStock.widthPt}pt" height="${labelStock.heightPt}pt" viewBox="0 0 ${labelStock.widthPt} ${labelStock.heightPt}">
  <rect x="0" y="0" width="${labelStock.widthPt}" height="${labelStock.heightPt}" fill="white"/>
  <rect x="${labelSafeArea.verticalInsetPt}" y="${labelSafeArea.horizontalInsetPt}" width="${labelStock.widthPt - labelSafeArea.verticalInsetPt * 2}" height="${labelStock.heightPt - labelSafeArea.horizontalInsetPt * 2}" fill="none" stroke="#d5d9df" stroke-width="0.4" stroke-dasharray="2 2"/>
  <g transform="translate(${labelStock.widthPt / 2} ${labelStock.heightPt / 2}) rotate(90)">
    ${textElements}
  </g>
</svg>`;
}
