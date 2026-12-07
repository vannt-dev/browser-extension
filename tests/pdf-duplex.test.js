import { describe, it, expect } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { mergeDuplexScan } from '../engine/pdf-tools.js';
import { DUPLEX_ODD, DUPLEX_UNEVEN, duplexOrder } from '../engine/duplex.js';
import { PDF_PASSWORD_NEEDED } from '../engine/pdf-password.js';
import { errorReason, shortStatus } from '../shared/error-text.js';

/** A PDF whose pages each have their own width, so they can be told apart once merged. */
async function pdfFile(name, widths, { password } = {}) {
  const doc = await PDFDocument.create();
  widths.forEach((width) => doc.addPage([width, 200]));
  if (password) doc.encrypt({ userPassword: password, ownerPassword: 'owner-secret' });
  return new File([await doc.save()], name, { type: 'application/pdf' });
}

async function pageWidths(blob) {
  const doc = await PDFDocument.load(await blob.arrayBuffer());
  return doc.getPages().map((page) => page.getWidth());
}

describe('duplexOrder', () => {
  it('pairs each front with its back, the backs taken last sheet first', () => {
    const label = (order) => order.map(({ side, index }) => `${side[0]}${index + 1}`).join(' ');
    expect(label(duplexOrder(3))).toBe('f1 b3 f2 b2 f3 b1');
    expect(label(duplexOrder(3, false))).toBe('f1 b1 f2 b2 f3 b3');
    expect(duplexOrder(0)).toEqual([]);
  });
});

describe('mergeDuplexScan', () => {
  // Fronts 101-103; the backs as a one-sided scanner gives them after the stack is turned over:
  // the back of sheet 3 (203) first.
  it('puts reversed backs after their fronts: f1, b1, f2, b2, f3, b3', async () => {
    const fronts = await pdfFile('scan fronts.pdf', [101, 102, 103]);
    const backs = await pdfFile('scan backs.pdf', [203, 202, 201]);

    const merged = await mergeDuplexScan(fronts, { backs });

    expect(merged.filename).toBe('scan fronts_duplex.pdf');
    expect(merged.pageCount).toBe(6);
    expect(merged.blob.type).toBe('application/pdf');
    expect(await pageWidths(merged.blob)).toEqual([101, 201, 102, 202, 103, 203]);
  });

  it('keeps the backs in order when they were not scanned in reverse', async () => {
    const fronts = await pdfFile('fronts.pdf', [101, 102]);
    const backs = await pdfFile('backs.pdf', [201, 202]);

    const merged = await mergeDuplexScan(fronts, { backs, backsReversed: false });

    expect(await pageWidths(merged.blob)).toEqual([101, 201, 102, 202]);
  });

  it('reads one PDF with every front and then every back', async () => {
    const both = await pdfFile('scan.pdf', [101, 102, 103, 203, 202, 201]);

    const merged = await mergeDuplexScan(both);
    expect(merged.filename).toBe('scan_duplex.pdf');
    expect(await pageWidths(merged.blob)).toEqual([101, 201, 102, 202, 103, 203]);

    const inOrder = await pdfFile('scan.pdf', [101, 102, 201, 202]);
    const plain = await mergeDuplexScan(inOrder, { backsReversed: false });
    expect(await pageWidths(plain.blob)).toEqual([101, 201, 102, 202]);
  });

  it('refuses fronts and backs of different counts, saying both counts', async () => {
    const fronts = await pdfFile('fronts.pdf', [101, 102, 103]);
    const backs = await pdfFile('backs.pdf', [202, 201]);

    const error = await mergeDuplexScan(fronts, { backs }).catch((e) => e);

    expect(error.code).toBe(DUPLEX_UNEVEN);
    expect(error.fileName).toBe('fronts.pdf');
    expect([error.fronts, error.backs]).toEqual([3, 2]);
    expect(error.message).toMatch(/fronts \(fronts\.pdf\) have 3 pages and the backs 2/);
    expect(error.message).toMatch(/blank page \(Insert pages\)/);
    // The dashboard says it in its own words, the same as the engine's in English.
    expect(shortStatus(error)).toBe('Sides do not pair up');
    expect(errorReason(error, 'dashboard')).toBe(error.message);
  });

  it('refuses one PDF of fronts and backs with an odd page count', async () => {
    const error = await mergeDuplexScan(await pdfFile('scan.pdf', [101, 102, 201])).catch((e) => e);

    expect(error.code).toBe(DUPLEX_ODD);
    expect([error.fileName, error.fronts, error.backs]).toEqual(['scan.pdf', 3, null]);
    expect(error.message).toMatch(/scan\.pdf has 3 pages/);
    expect(shortStatus(error)).toBe('Sides do not pair up');
    expect(errorReason(error, 'dashboard')).toBe(error.message);
  });

  it('opens locked PDFs with the password and saves without one', async () => {
    const fronts = await pdfFile('fronts.pdf', [101, 102], { password: 'pw' });
    const backs = await pdfFile('backs.pdf', [202, 201], { password: 'pw' });

    await expect(mergeDuplexScan(fronts, { backs })).rejects.toMatchObject({ code: PDF_PASSWORD_NEEDED });
    const merged = await mergeDuplexScan(fronts, { backs, password: 'pw' });

    expect(/\/Encrypt/.test(new TextDecoder('latin1').decode(await merged.blob.arrayBuffer()))).toBe(false);
    expect(await pageWidths(merged.blob)).toEqual([101, 201, 102, 202]);
  });
});
