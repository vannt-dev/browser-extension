/*! SPDX-License-Identifier: LicenseRef-PolyForm-Shield-1.0.0 | Copyright (c) 2026 Van Nguyen | github.com/vannt-dev/browser-extension */

/**
 * The page order of a double-sided scan made on a one-sided scanner: the front sides are scanned
 * as one stack, then the stack is turned over and the back sides are scanned, which usually puts
 * them in reverse order (the back of the last sheet comes first).
 */

/** The fronts and the backs have different page counts, so the sides cannot be paired. */
export const DUPLEX_UNEVEN = 'duplex-uneven';
/** One PDF with every front and then every back has an odd page count. */
export const DUPLEX_ODD = 'duplex-odd';

/**
 * The error for sides that do not pair up. `code` lets a page show it in its own language;
 * `fronts` and `backs` are the two page counts (for one PDF with both, `backs` is null and
 * `fronts` is its page count).
 */
export function duplexCountError(fileName, fronts, backs = null) {
  const message =
    backs === null
      ? `${fileName} has ${fronts} pages: one PDF with every front and then every back needs an even ` +
        'number of pages. Add the missing side as a blank page (Insert pages), then merge again.'
      : `The fronts (${fileName}) have ${fronts} pages and the backs ${backs}: a double-sided scan ` +
        'needs a back for every front. Add the missing side as a blank page (Insert pages), then ' +
        'merge again.';
  return Object.assign(new Error(message), {
    code: backs === null ? DUPLEX_ODD : DUPLEX_UNEVEN,
    fileName,
    fronts,
    backs
  });
}

/**
 * The reading order of a double-sided scan of `sheets` sheets: front 1, back 1, front 2, back 2...
 * The two stacks always hold the same number of pages: unequal counts are refused before this
 * (see duplexCountError) rather than padded, because with the backs in reverse order one missing
 * side would put every back after the wrong front, and nothing in the pages says which is missing.
 * @param {number} sheets How many sheets, so how many fronts and how many backs
 * @param {boolean} [backsReversed] The backs were scanned last sheet first
 * @returns {{ side: 'front'|'back', index: number }[]} Zero-based indexes into each stack
 */
export function duplexOrder(sheets, backsReversed = true) {
  const order = [];
  for (let sheet = 0; sheet < sheets; sheet++) {
    order.push({ side: 'front', index: sheet });
    order.push({ side: 'back', index: backsReversed ? sheets - 1 - sheet : sheet });
  }
  return order;
}
