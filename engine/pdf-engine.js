/*! SPDX-License-Identifier: LicenseRef-PolyForm-Shield-1.0.0 | Copyright (c) 2026 Van Nguyen | github.com/vannt-dev/browser-extension */
// The legacy build: pdf.js's main build follows the newest browsers (version 6 calls
// Uint8Array.prototype.toHex on every document, which Chrome only has since 140), while the
// legacy one runs on Chrome 125 and later and on the Node versions the tests run on.
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDF_PASSWORD_NEEDED, PDF_PASSWORD_WRONG, pdfPasswordError } from './pdf-password.js';

// Configure pdfjs worker. The minified one: the full legacy worker names a .mjs file on
// github.com in a comment, which the build's remote-code check stops on.
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

// pdf.js decodes JPEG 2000 and JBIG2/CCITT fax images (what scanners write) with WebAssembly
// files it loads from here; scripts/copy-pdfjs-assets.js puts them in the package. This file is
// built into dist/chunks/, so the folder is dist/vendor/pdfjs/ whichever folder is loaded.
const WASM_URL = new URL(/* @vite-ignore */ `../vendor/pdfjs/`, import.meta.url).href;

// A PDF that only limits printing or copying opens without a password; one locked to readers
// needs it. pdf.js says which by a PasswordException: code 1 none given, 2 wrong.
async function openPdf(file, password = '') {
  const data = await file.arrayBuffer();
  try {
    return await pdfjsLib.getDocument({ data, wasmUrl: WASM_URL, ...(password ? { password } : {}) }).promise;
  } catch (error) {
    if (error?.name !== 'PasswordException') throw error;
    const wrong = error.code === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD;
    throw pdfPasswordError(file.name, wrong ? PDF_PASSWORD_WRONG : PDF_PASSWORD_NEEDED);
  }
}

/**
 * Universal PDF Engine (Extract PDF Pages as Images, PDF to Text)
 */
export class PdfEngine {
  /**
   * Reads a PDF file and renders all pages as PNG/JPG images
   */
  static async renderPdfToImages(file, options = {}) {
    const { format = 'png', scale = 1.5, password = '' } = options;
    const pdf = await openPdf(file, password);
    const pageImages = [];

    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale });
      // The page's own size in points, as it shows (its rotation applied).
      const { width, height } = page.getViewport({ scale: 1 });

      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');

      // With the default 'display' intent pdf.js draws each slice of the page in an animation
      // frame, and Chrome runs no animation frames in a background tab: converting a PDF, or
      // OCR of one, stopped while the dashboard was not the active tab. 'print' draws without
      // waiting for frames, and keeps the annotations meant to be printed, which is what a
      // picture of the page should hold.
      await page.render({ canvasContext: ctx, viewport, intent: 'print' }).promise;

      const mimeType = format === 'jpg' || format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const dataUrl = canvas.toDataURL(mimeType, 0.92);

      // Convert dataURL to Blob
      const res = await fetch(dataUrl);
      const blob = await res.blob();

      pageImages.push({
        pageNumber: i,
        width,
        height,
        blob,
        dataUrl,
        filename: `${file.name.replace(/\.[^/.]+$/, '')}_page_${i}.${format}`
      });
    }

    return pageImages;
  }

  /**
   * Opens a PDF to show its pages one at a time, as Sign PDF does: each page is drawn on its own
   * new canvas, no larger than asked, the way the reader sees it (its turn and crop applied).
   * @param {File} file
   * @param {{ password?: string }} [options] The password, if the PDF is locked with one
   * @returns {Promise<{ pageCount: number, render: Function, size: Function, text: Function, close: Function }>}
   *   `render(n, { maxWidth, maxHeight, scale })` resolves to `{ canvas, width, height }`, the size
   *   in points as seen; a `scale` (pixels per point) draws at that scale instead of fitting the
   *   page in the box, so two pages can be drawn alike. `size(n)` resolves to the size alone,
   *   without drawing, and `text(n)` to the page's text, a line break where pdf.js ends a line
   */
  static async openPages(file, { password = '' } = {}) {
    const pdf = await openPdf(file, password);
    return {
      pageCount: pdf.numPages,
      async render(pageNumber, { maxWidth = 900, maxHeight = 1200, scale } = {}) {
        const page = await pdf.getPage(pageNumber);
        const { width, height } = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: scale ?? Math.min(maxWidth / width, maxHeight / height) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        // 'print', as for pictures of pages: drawn without waiting for animation frames.
        await page.render({ canvasContext: canvas.getContext('2d'), viewport, intent: 'print' }).promise;
        return { canvas, width, height };
      },
      async size(pageNumber) {
        const { width, height } = (await pdf.getPage(pageNumber)).getViewport({ scale: 1 });
        return { width, height };
      },
      async text(pageNumber) {
        // pdf.js gives the spaces between words as items of their own, and splits a word into
        // several items where its font or spacing changes: joined with nothing, words stay whole.
        const { items } = await (await pdf.getPage(pageNumber)).getTextContent();
        return items.map((item) => (item.str ?? '') + (item.hasEOL ? '\n' : '')).join('');
      },
      // pdf.js 6 dropped destroy() from the document: its loading task frees it and its worker.
      close: () => pdf.loadingTask.destroy(),
    };
  }

  /**
   * Extract all plain text from a PDF file
   * @param {{ password?: string }} [options] The password, if the PDF is locked with one
   */
  static async extractPdfText(file, { password = '' } = {}) {
    const pdf = await openPdf(file, password);
    let fullText = '';

    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      const pageText = textContent.items.map((item) => item.str).join(' ');
      fullText += `--- Page ${i} ---\n${pageText}\n\n`;
    }

    return fullText.trim();
  }
}
