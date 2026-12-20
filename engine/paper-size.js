/*! SPDX-License-Identifier: LicenseRef-PolyForm-Shield-1.0.0 | Copyright (c) 2026 Van Nguyen | github.com/vannt-dev/browser-extension */
import { pageTurn } from './page-view.js';

/**
 * Paper sizes a PDF's pages can be scaled onto, and where a page goes on the paper. Kept free of
 * pdf-lib so the sums can be checked on their own.
 */

/** Width and height in points (1/72 inch), portrait. */
export const PAPER_SIZES = {
  A4: [595.28, 841.89],
  Letter: [612, 792],
  Legal: [612, 1008],
  A3: [841.89, 1190.55],
  A5: [419.53, 595.28],
};

/** Every page on portrait paper, every page on landscape paper, or each turned as it is seen. */
export const PAPER_ORIENTATIONS = ['auto', 'portrait', 'landscape'];

/**
 * The paper one page goes on, as [width, height].
 * @param {string} size A key of PAPER_SIZES
 * @param {'auto'|'portrait'|'landscape'} orientation `auto` turns the paper the way the page is
 *   seen: landscape for a page wider than it is tall, else portrait (square pages included)
 * @param {number} width The page's width as seen, after its own turn
 * @param {number} height Its height as seen
 */
export function paperFor(size, orientation, width, height) {
  const paper = Object.hasOwn(PAPER_SIZES, size) ? PAPER_SIZES[size] : null;
  if (!paper) throw new Error(`Unknown paper size ${size}: pick A4, Letter, Legal, A3 or A5.`);
  if (!PAPER_ORIENTATIONS.includes(orientation)) {
    throw new Error('Paper is portrait, landscape, or turned the way each page is (auto).');
  }
  const landscape = orientation === 'landscape' || (orientation === 'auto' && width > height);
  return landscape ? [paper[1], paper[0]] : [...paper];
}

/**
 * The matrix that draws a page's visible box (`box`, in the page's own coordinates) on the paper
 * as the reader saw it: turned by the page's /Rotate, scaled to fit without cropping and with its
 * shape kept, and centred.
 * @param {{ x: number, y: number, width: number, height: number }} box The page's CropBox
 * @param {number} angle The page's /Rotate
 * @param {[number, number]} paper
 * @returns {number[]} [a, b, c, d, e, f], for the `cm` operator
 */
export function fitOnPaper(box, angle, paper) {
  const { x, y, width: w, height: h } = box;
  const turn = pageTurn(angle);
  const sideways = turn % 180 === 90;
  const [seenW, seenH] = sideways ? [h, w] : [w, h];
  // The box moved to 0, 0 and turned clockwise as a viewer turns it, so it shows upright.
  const [a, b, c, d, e, f] = {
    0: [1, 0, 0, 1, 0, 0],
    90: [0, -1, 1, 0, 0, w],
    180: [-1, 0, 0, -1, w, h],
    270: [0, 1, -1, 0, h, 0],
  }[turn];
  const s = Math.min(paper[0] / seenW, paper[1] / seenH);
  const padX = (paper[0] - s * seenW) / 2;
  const padY = (paper[1] - s * seenH) / 2;
  // Apply: move by -x, -y; turn; scale by s; move by the padding.
  return [
    s * a,
    s * b,
    s * c,
    s * d,
    s * (e - a * x - c * y) + padX,
    s * (f - b * x - d * y) + padY,
  ];
}
