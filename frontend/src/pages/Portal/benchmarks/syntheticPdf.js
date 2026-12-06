function pdfString(value) {
  const text = String(value);
  if ([...text].some((character) => character.charCodeAt(0) > 127)) {
    throw new Error('Synthetic PDF generator accepts ASCII fixture text only.');
  }
  return text.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

function assemble(objects) {
  let body = '%PDF-1.4\n%synthetic-test-only\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

// A minimal searchable PDF with known page text. It is generated at test time and is never an account document.
export function buildSyntheticTextPdf(pages, rotations = []) {
  const objects = [null, null, null];
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  const pageIds = pages.map((_, index) => 4 + index * 2);
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  pages.forEach((pageLines, index) => {
    const pageId = pageIds[index];
    const contentId = pageId + 1;
    const commands = [
      'BT', '/F1 10 Tf', '13 TL', '36 760 Td',
      ...pageLines.flatMap((line, lineIndex) => [
        ...(lineIndex ? ['T*'] : []), `(${pdfString(line)}) Tj`,
      ]),
      'ET',
    ].join('\n');
    objects[pageId - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]${rotations[index] ? ` /Rotate ${rotations[index]}` : ''} /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId - 1] = `<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`;
  });
  return assemble(objects);
}

// Represents a synthetic scan with no searchable text. It verifies text-layer detection only; OCR is a separate
// browser capability and is not simulated by this fixture.
export function buildSyntheticImageOnlyPdf(rotation = 0) {
  const commands = 'q\n612 0 0 792 0 0 cm\n/Im1 Do\nQ';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]${rotation ? ` /Rotate ${rotation}` : ''} /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>`,
    '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length 3 >>\nstream\nFF>\nendstream',
    `<< /Length ${commands.length} >>\nstream\n${commands}\nendstream`,
  ];
  // This PDF uses object numbers 1..5; the page tree and page references above already match them.
  return assemble(objects);
}
