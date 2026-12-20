/*! SPDX-License-Identifier: LicenseRef-PolyForm-Shield-1.0.0 | Copyright (c) 2026 Van Nguyen | github.com/vannt-dev/browser-extension */
import { t } from './i18n.js';
import { PDF_ALREADY_PROTECTED, PDF_PASSWORD_NEEDED, PDF_PASSWORD_WRONG } from '../engine/pdf-password.js';
import { STAMP_TEXT_UNSUPPORTED } from '../engine/stamp-text.js';
import { DUPLEX_ODD, DUPLEX_UNEVEN } from '../engine/duplex.js';
import { FORM_TEXT_UNSUPPORTED } from '../engine/form-text.js';

/**
 * A short status for a file a password kept shut, one that is already protected, or one whose
 * stamp text cannot be drawn, in the page's language; null for other errors.
 */
export function shortStatus(err) {
  if (err?.code === PDF_PASSWORD_NEEDED) return t('statusPasswordNeeded');
  if (err?.code === PDF_PASSWORD_WRONG) return t('statusPasswordWrong');
  if (err?.code === PDF_ALREADY_PROTECTED) return t('statusAlreadyProtected');
  if (err?.code === STAMP_TEXT_UNSUPPORTED) return t('statusStampTextUnsupported');
  if (err?.code === DUPLEX_UNEVEN || err?.code === DUPLEX_ODD) return t('statusDuplexUneven');
  if (err?.code === FORM_TEXT_UNSUPPORTED) return t('statusFormTextUnsupported');
  return null;
}

/**
 * Why a file failed, in the page's language when it is a password or stamp text that cannot be
 * drawn; the engine's text otherwise.
 * @param {Error} err
 * @param {'dashboard'|'popup'} page Where the password can be entered differs
 */
export function errorReason(err, page) {
  if (err?.code === PDF_PASSWORD_NEEDED) {
    return page === 'popup' ? t('pdfPasswordNeededPopup', err.fileName) : t('pdfPasswordNeeded', err.fileName);
  }
  if (err?.code === PDF_PASSWORD_WRONG) return t('pdfPasswordWrong', err.fileName);
  if (err?.code === PDF_ALREADY_PROTECTED) return t('pdfAlreadyProtected', err.fileName);
  if (err?.code === STAMP_TEXT_UNSUPPORTED) return t('stampTextUnsupported', err.characters);
  if (err?.code === DUPLEX_UNEVEN) return t('duplexUneven', err.fileName, String(err.fronts), String(err.backs));
  if (err?.code === DUPLEX_ODD) return t('duplexOdd', err.fileName, String(err.fronts));
  if (err?.code === FORM_TEXT_UNSUPPORTED) return t('formTextUnsupported', err.characters);
  return err?.message || '';
}
