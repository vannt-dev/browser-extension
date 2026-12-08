import { describe, it, expect, beforeAll } from 'vitest';
import { resolve } from 'path';
import { pathToFileURL } from 'url';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument, PDFName, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { scalePdfToPaper } from '../engine/pdf-tools.js';
import { PAPER_SIZES, paperFor } from '../engine/paper-size.js';
import { PDF_PASSWORD_NEEDED } from '../engine/pdf-password.js';

/**
 * What the scaled pages look like is read back with pdf.js, the way a viewer shows them: each
 * marker's place on the page as seen, after the page's own turn, before and after scaling.
 */
beforeAll(() => {
  pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(
    resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs')
  ).href;
});

/**
 * A PDF of pages, each with a marker near two of its corners. `box` gives a page a MediaBox that
 * does not start at 0, 0 and a CropBox inside it; `blank` leaves a page with nothing on it.
 */
async function pdfBytes(pages, { password } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  pages.forEach(({ size = [600, 800], rotate = 0, crop, blank }, index) => {
    const page = doc.addPage(size);
    if (crop) page.setCropBox(...crop);
    if (!blank) {
      const { x, y, width, height } = page.getCropBox();
      page.drawText(`P${index + 1}low`, { x: x + 20, y: y + 20, size: 12, font });
      page.drawText(`P${index + 1}high`, { x: x + width - 80, y: y + height - 40, size: 12, font });
    }
    page.setRotation(degrees(rotate));
  });
  if (password) doc.encrypt({ userPassword: password, ownerPassword: 'owner-secret' });
  return doc.save();
}
const pdfFile = async (name, pages, options) =>
  new File([await pdfBytes(pages, options)], name, { type: 'application/pdf' });

/** Each page's view size and its markers: where they start in the view and which way they run. */
async function readView(data) {
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(data) }).promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const view = page.getViewport({ scale: 1 });
    const markers = {};
    for (const item of (await page.getTextContent()).items) {
      if (!item.str.trim()) continue;
      const [a, b, , , e, f] = pdfjsLib.Util.transform(view.transform, item.transform);
      markers[item.str] = { a, b, e, f };
    }
    pages.push({ width: view.width, height: view.height, rotate: page.rotate, markers });
  }
  return pages;
}

async function boxes(blob) {
  const doc = await PDFDocument.load(await blob.arrayBuffer());
  return doc.getPages().map((page) => ({
    media: page.node.MediaBox().asArray().map((n) => n.asNumber()),
    rotate: page.getRotation().angle,
  }));
}

const close = (actual, expected) => expect(Math.abs(actual - expected)).toBeLessThan(0.05);

/**
 * Every marker of the source page is where scaling the page as seen by `s` and centring it on the
 * paper puts it, and runs the same way, `s` times as large.
 */
function expectScaledAndCentred(source, out, paper) {
  close(out.width, paper[0]);
  close(out.height, paper[1]);
  const s = Math.min(paper[0] / source.width, paper[1] / source.height);
  const padX = (paper[0] - s * source.width) / 2;
  const padY = (paper[1] - s * source.height) / 2;
  expect(Object.keys(out.markers).sort()).toEqual(Object.keys(source.markers).sort());
  for (const [text, from] of Object.entries(source.markers)) {
    const to = out.markers[text];
    close(to.e, padX + s * from.e);
    close(to.f, padY + s * from.f);
    close(to.a, s * from.a);
    close(to.b, s * from.b);
  }
  return s;
}

describe('paperFor', () => {
  it('turns the paper the way asked, or the way each page is seen', () => {
    expect(paperFor('A4', 'portrait', 800, 600)).toEqual(PAPER_SIZES.A4);
    expect(paperFor('A4', 'landscape', 600, 800)).toEqual([...PAPER_SIZES.A4].reverse());
    expect(paperFor('Letter', 'auto', 800, 600)).toEqual([792, 612]);
    expect(paperFor('Letter', 'auto', 600, 800)).toEqual([612, 792]);
    expect(paperFor('Legal', 'auto', 500, 500)).toEqual([612, 1008]);
    expect(() => paperFor('B9', 'portrait', 1, 1)).toThrow(/paper size/);
    expect(() => paperFor('A4', 'sideways', 1, 1)).toThrow(/portrait, landscape/);
  });
});

describe('scalePdfToPaper', () => {
  // Portrait, larger than A4; a quarter-turned landscape page; a half turn; a three-quarter turn;
  // a small page cropped away from 0, 0; a cropped page turned a quarter; and a blank page with
  // no content at all.
  const mixed = [
    { size: [700, 1000] },
    { size: [500, 300], rotate: 90 },
    { size: [612, 792], rotate: 180 },
    { size: [400, 300], rotate: 270 },
    { size: [500, 400], crop: [60, 50, 300, 200] },
    { size: [500, 400], crop: [40, 70, 200, 300], rotate: 90 },
    { size: [300, 300], blank: true },
  ];

  it('puts every page on A4 portrait, scaled, centred and turned as it was seen', async () => {
    const bytes = await pdfBytes(mixed);
    const result = await scalePdfToPaper(new File([bytes], 'report.pdf'), { size: 'A4', orientation: 'portrait' });

    expect(result.filename).toBe('report_A4.pdf');
    expect(result.pageCount).toBe(7);
    expect(result.blob.type).toBe('application/pdf');
    const [w, h] = PAPER_SIZES.A4;
    expect(await boxes(result.blob)).toEqual(Array(7).fill({ media: [0, 0, w, h], rotate: 0 }));
    // What is drawn is the page's visible box and nothing outside it.
    const drawnBoxes = (await PDFDocument.load(await result.blob.arrayBuffer())).getPages().map((page) => {
      const xObjects = page.node.Resources().lookup(PDFName.of('XObject'));
      const [name] = xObjects.keys();
      return xObjects.lookup(name).dict.lookup(PDFName.of('BBox')).asArray().map((n) => n.asNumber());
    });
    expect(drawnBoxes[0]).toEqual([0, 0, 700, 1000]);
    expect(drawnBoxes[4]).toEqual([60, 50, 360, 250]);
    expect(drawnBoxes[5]).toEqual([40, 70, 240, 370]);

    const source = await readView(bytes);
    const out = await readView(await result.blob.arrayBuffer());
    const scales = source.map((page, i) => expectScaledAndCentred(page, out[i], [w, h]));
    // Large pages shrink and small ones grow.
    expect(scales[0]).toBeLessThan(1);
    expect(scales[4]).toBeGreaterThan(1.5);
    expect(out[6].markers).toEqual({});
  });

  it('keeps each page as it is seen: landscape on landscape paper, portrait on portrait', async () => {
    const bytes = await pdfBytes(mixed);
    const result = await scalePdfToPaper(new File([bytes], 'report.pdf'), { size: 'Letter', orientation: 'auto' });

    expect(result.filename).toBe('report_Letter.pdf');
    const portrait = [612, 792];
    const landscape = [792, 612];
    // Seen as: portrait, portrait (500x300 turned), portrait, portrait (400x300 turned),
    // landscape (its 300x200 crop), landscape (its 200x300 crop turned), square.
    const papers = [portrait, portrait, portrait, portrait, landscape, landscape, portrait];
    expect((await boxes(result.blob)).map((b) => b.media)).toEqual(papers.map(([pw, ph]) => [0, 0, pw, ph]));
    const source = await readView(bytes);
    const out = await readView(await result.blob.arrayBuffer());
    source.forEach((page, i) => expectScaledAndCentred(page, out[i], papers[i]));
  });

  it('puts every page on landscape paper when asked, whatever the page', async () => {
    const bytes = await pdfBytes(mixed.slice(0, 4));
    const result = await scalePdfToPaper(new File([bytes], 'r.pdf'), { size: 'A3', orientation: 'landscape' });

    const paper = [...PAPER_SIZES.A3].reverse();
    const source = await readView(bytes);
    const out = await readView(await result.blob.arrayBuffer());
    source.forEach((page, i) => expectScaledAndCentred(page, out[i], paper));
  });

  it('keeps the text as text: pdf.js reads every word', async () => {
    const result = await scalePdfToPaper(await pdfFile('doc.pdf', mixed), { size: 'A5' });

    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await result.blob.arrayBuffer()) }).promise;
    const words = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      words.push((await (await pdf.getPage(n)).getTextContent()).items.map((item) => item.str).join(' ').trim());
    }
    expect(words).toEqual(['P1low P1high', 'P2low P2high', 'P3low P3high', 'P4low P4high', 'P5low P5high', 'P6low P6high', '']);
    expect(result.filename).toBe('doc_A5.pdf');
  });

  it('turns and crops a page the way its page tree says, when the page does not say itself', async () => {
    // pdf-lib writes the turn and the boxes on each page; other PDF makers often put them on the
    // page tree above it, for every page at once.
    const doc = await PDFDocument.load(await pdfBytes([{ size: [500, 300], crop: [20, 30, 400, 250], rotate: 270 }]));
    const page = doc.getPage(0);
    const tree = doc.catalog.Pages();
    for (const key of ['Rotate', 'CropBox']) {
      tree.set(PDFName.of(key), page.node.get(PDFName.of(key)));
      page.node.delete(PDFName.of(key));
    }
    const bytes = await doc.save();
    const source = await readView(bytes);
    expect([source[0].rotate, source[0].width, source[0].height]).toEqual([270, 250, 400]);

    const result = await scalePdfToPaper(new File([bytes], 'tree.pdf'), { size: 'A4', orientation: 'auto' });

    const [w, h] = PAPER_SIZES.A4;
    expect(await boxes(result.blob)).toEqual([{ media: [0, 0, w, h], rotate: 0 }]);
    expectScaledAndCentred(source[0], (await readView(await result.blob.arrayBuffer()))[0], [w, h]);
  });

  it('copies what the pages share once, not once per page', async () => {
    const pages = Array(20).fill({ size: [600, 800] });
    const one = await scalePdfToPaper(await pdfFile('one.pdf', pages.slice(0, 1)), { size: 'A4' });
    const twenty = await scalePdfToPaper(await pdfFile('twenty.pdf', pages), { size: 'A4' });
    const fonts = (bytes) => (new TextDecoder('latin1').decode(bytes).match(/\/BaseFont/g) || []).length;

    expect(fonts(await twenty.blob.arrayBuffer())).toBe(fonts(await one.blob.arrayBuffer()));
  });

  it('leaves out links and form fields, which would no longer sit on what they belong to', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    doc.getForm().createTextField('name').addToPage(page, { x: 40, y: 700, width: 200, height: 24 });
    const result = await scalePdfToPaper(new File([await doc.save()], 'form.pdf'), { size: 'A4' });

    const out = await PDFDocument.load(await result.blob.arrayBuffer());
    expect(out.getPage(0).node.lookup(PDFName.of('Annots'))).toBeUndefined();
    expect(out.getForm().getFields()).toHaveLength(0);
  });

  it('refuses a paper size or orientation it does not know', async () => {
    const file = await pdfFile('a.pdf', [{}]);
    await expect(scalePdfToPaper(file, { size: 'B9' })).rejects.toThrow(/A4, Letter, Legal, A3 or A5/);
    await expect(scalePdfToPaper(file, { size: 'A4', orientation: 'up' })).rejects.toThrow(/portrait, landscape/);
  });

  it('opens a locked PDF with the password and saves it without one', async () => {
    const file = await pdfFile('locked.pdf', mixed.slice(0, 2), { password: 'pw' });

    await expect(scalePdfToPaper(file, { size: 'A4' })).rejects.toMatchObject({ code: PDF_PASSWORD_NEEDED });
    const result = await scalePdfToPaper(file, { size: 'A4', password: 'pw' });

    const bytes = await result.blob.arrayBuffer();
    expect(/\/Encrypt/.test(new TextDecoder('latin1').decode(bytes))).toBe(false);
    const [w, h] = PAPER_SIZES.A4;
    expect(await boxes(result.blob)).toEqual(Array(2).fill({ media: [0, 0, w, h], rotate: 0 }));
    const source = await readView(await pdfBytes(mixed.slice(0, 2)));
    const out = await readView(bytes);
    source.forEach((page, i) => expectScaledAndCentred(page, out[i], [w, h]));
  });
});
