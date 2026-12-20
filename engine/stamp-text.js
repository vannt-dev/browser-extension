/*! SPDX-License-Identifier: LicenseRef-PolyForm-Shield-1.0.0 | Copyright (c) 2026 Van Nguyen | github.com/vannt-dev/browser-extension */

/** The stamp text has characters the stamp font cannot draw, such as Chinese or Arabic. */
export const STAMP_TEXT_UNSUPPORTED = 'stamp-text-unsupported';

/**
 * The error for stamp text the stamp font cannot draw. `code` lets a page show it in its own
 * language; `characters` lists the ones that cannot be drawn, each once, separated by spaces.
 * @param {string[]} characters
 */
export function stampTextError(characters) {
  const list = characters.join(' ');
  return Object.assign(
    new Error(
      `The stamp text has characters its font (Latin letters, Vietnamese included) cannot draw: ` +
        `${list}. Write it without them, or stamp it as a picture.`
    ),
    { code: STAMP_TEXT_UNSUPPORTED, characters: list }
  );
}
