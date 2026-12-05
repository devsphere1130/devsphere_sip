import { describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import corpus from './corpus/source_documents.json';
import { buildSyntheticImageOnlyPdf, buildSyntheticTextPdf } from './syntheticPdf.js';
import { parseCas } from '../casText.js';
import { hasReadableText, textLines } from '../textLayout.js';

async function readPdf(bytes) {
  const loading = getDocument({ data: bytes, isEvalSupported: false });
  const pdf = await loading.promise;
  try {
    const pages = [];
    const rotations = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      rotations.push(page.rotate);
      const content = await page.getTextContent();
      pages.push(textLines(content.items));
    }
    return { pages, rotations };
  } finally {
    await pdf.destroy();
  }
}

describe('generated synthetic PDF corpus', () => {
  it('extracts searchable text from a real multi-page PDF and preserves CAS page evidence', async () => {
    const fixture = corpus.documents.find((document) => document.id === 'cas-multipage-digital');
    const bytes = buildSyntheticTextPdf(fixture.pages.map((page) => page.split('\n')));
    const result = await readPdf(bytes);
    expect(result.pages).toHaveLength(2);
    expect(hasReadableText(result.pages[0])).toBe(true);
    expect(result.pages[1]).toContain('Closing Unit Balance: 85.000 Closing NAV: 58.86');
    const parsed = parseCas(result.pages);
    expect(parsed.holdings).toHaveLength(1);
    expect(parsed.holdings[0]).toMatchObject({ folio: '91234567/12', units: 85, source_page: 2 });
    expect(parsed.holdings[0].evidence.units.page).toBe(2);
  });

  it('reads rotation metadata on an actual generated PDF page', async () => {
    const fixture = corpus.documents.find((document) => document.id === 'general-motor-rotated-digital');
    const bytes = buildSyntheticTextPdf(fixture.pages.map((page) => page.split('\n')), [fixture.rotation]);
    const result = await readPdf(bytes);
    expect(result.rotations).toEqual([90]);
    expect(result.pages[0]).toContain('ACM/2026/554433');
  });

  it('detects an image-only rotated PDF as needing OCR rather than searchable text', async () => {
    const { pages, rotations } = await readPdf(buildSyntheticImageOnlyPdf(90));
    expect(rotations).toEqual([90]);
    expect(pages).toEqual(['']);
    expect(hasReadableText(pages[0])).toBe(false);
  });
});
