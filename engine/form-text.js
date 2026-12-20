/*! SPDX-License-Identifier: LicenseRef-PolyForm-Shield-1.0.0 | Copyright (c) 2026 Van Nguyen | github.com/vannt-dev/browser-extension */

/** An answer in a PDF form has characters the form font cannot write, such as Chinese or Arabic. */
export const FORM_TEXT_UNSUPPORTED = 'form-text-unsupported';

/**
 * The error for answers the form font cannot write. `code` lets a page show it in its own
 * language; `characters` lists the ones that cannot be written, each once, separated by spaces.
 * @param {string[]} characters
 */
export function formTextError(characters) {
  const list = characters.join(' ');
  return Object.assign(
    new Error(
      `The answers have characters the form font (Latin letters, Vietnamese included) cannot ` +
        `write: ${list}. Write them without those characters.`
    ),
    { code: FORM_TEXT_UNSUPPORTED, characters: list }
  );
}
