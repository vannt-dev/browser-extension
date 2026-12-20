/*! SPDX-License-Identifier: LicenseRef-PolyForm-Shield-1.0.0 | Copyright (c) 2026 Van Nguyen | github.com/vannt-dev/browser-extension */
import { t } from '../shared/i18n.js';
import { errorReason } from '../shared/error-text.js';
import { ZipEngine } from '../engine/zip-engine.js';
import { isPdfFile } from '../engine/file-types.js';
import { PDF_PASSWORD_NEEDED, PDF_PASSWORD_WRONG } from '../engine/pdf-password.js';

/**
 * Fill a PDF form: the fields of one PDF listed as inputs, filled in here and saved, still
 * fillable or flattened. Nothing leaves the device.
 */

const loadPdfTools = () => import('../engine/pdf-tools.js');

const el = (id) => document.getElementById(id);

const state = {
  file: null,
  /** The fields as listPdfFormFields gives them, each with the input that holds its answer. */
  fields: [],
};

function setStatus(text) {
  el('form-status').textContent = text;
}

function showSaveButton() {
  el('run-form-btn').disabled = !state.fields.some((field) => !field.readOnly);
}

/** A <select> of the field's choices, with "none" first unless several can be chosen. */
function choiceSelect(field, { multiple = false } = {}) {
  const select = document.createElement('select');
  select.className = 'dash-select';
  select.multiple = multiple;
  if (multiple) select.size = Math.min(Math.max(field.options.length, 2), 6);
  else select.append(new Option(t('formNone'), ''));
  for (const option of field.options) select.append(new Option(option, option));
  const chosen = [].concat(field.value);
  for (const option of select.options) option.selected = option.value !== '' && chosen.includes(option.value);
  return select;
}

/** The input for one field, holding its answer as the PDF has it now. */
function inputFor(field, id) {
  let input;
  if (field.type === 'text') {
    input = document.createElement(field.multiline ? 'textarea' : 'input');
    if (field.multiline) input.rows = 3;
    else input.type = 'text';
    input.className = 'dash-input';
    if (field.maxLength) input.maxLength = field.maxLength;
    input.value = field.value;
  } else if (field.type === 'checkbox') {
    input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = field.value;
  } else if (field.type === 'dropdown' && field.editable) {
    // A choice from the list or a text of one's own.
    input = document.createElement('input');
    input.type = 'text';
    input.className = 'dash-input';
    input.value = field.value;
    const list = document.createElement('datalist');
    list.id = `${id}-choices`;
    for (const option of field.options) list.append(new Option(option, option));
    input.setAttribute('list', list.id);
    input.choices = list;
  } else {
    input = choiceSelect(field, { multiple: field.type === 'list' && field.multiSelect });
  }
  input.id = id;
  input.disabled = field.readOnly;
  return input;
}

function answerIn(field) {
  const { input } = field;
  if (field.type === 'checkbox') return input.checked;
  if (field.type === 'list') return [...input.selectedOptions].map((option) => option.value).filter(Boolean);
  return input.value;
}

/** Writes the list of fields, keeping the answers already typed. */
function drawFields() {
  const box = el('form-fields');
  const typed = new Map(state.fields.filter((field) => field.input).map((field) => [field.name, answerIn(field)]));
  box.replaceChildren();
  state.fields.forEach((field, index) => {
    const id = `form-field-${index}`;
    field.input = inputFor(field, id);
    if (typed.has(field.name)) {
      const answer = typed.get(field.name);
      if (field.type === 'checkbox') field.input.checked = answer;
      else if (field.input.multiple) {
        for (const option of field.input.options) option.selected = answer.includes(option.value);
      } else field.input.value = [].concat(answer)[0] ?? '';
    }
    const row = document.createElement('div');
    row.className = 'form-group form-tool-field';
    row.dataset.name = field.name;
    const where = field.page ? ` · ${t('formPage', field.page)}` : '';
    if (field.type === 'checkbox') {
      const label = document.createElement('label');
      label.className = 'crop-check';
      label.append(field.input, ` ${field.label}${where}`);
      row.append(label);
    } else {
      const label = document.createElement('label');
      label.htmlFor = id;
      label.textContent = `${field.label}${where}`;
      row.append(label, field.input);
      if (field.input.choices) row.append(field.input.choices);
    }
    box.append(row);
  });
  box.hidden = !state.fields.length;
}

async function openForm() {
  const file = state.file;
  state.fields = [];
  drawFields();
  showSaveButton();
  setStatus('');
  if (!file) return;
  if (!isPdfFile(file)) {
    setStatus(t('signNotPdf', file.name));
    return;
  }
  setStatus(t('formReading'));
  try {
    const { listPdfFormFields } = await loadPdfTools();
    const fields = await listPdfFormFields(file, { password: el('form-password').value });
    if (file !== state.file) return;
    state.fields = fields;
    drawFields();
    showSaveButton();
    setStatus(fields.length ? t('formFieldsFound', fields.length) : t('formNoFields', file.name));
  } catch (err) {
    if (file !== state.file) return;
    if (err?.code === PDF_PASSWORD_NEEDED || err?.code === PDF_PASSWORD_WRONG) {
      el('form-password-group').hidden = false;
      el('form-password').focus();
      setStatus(err.code === PDF_PASSWORD_NEEDED ? t('signPasswordNeeded', file.name) : errorReason(err, 'dashboard'));
      return;
    }
    console.error('Fill PDF form: the PDF could not be opened:', err);
    setStatus(t('signOpenError', errorReason(err, 'dashboard')));
  }
}

async function saveForm() {
  const run = el('run-form-btn');
  if (!state.file || !state.fields.length) return;
  const values = Object.fromEntries(
    state.fields.filter((field) => !field.readOnly).map((field) => [field.name, answerIn(field)])
  );
  const flatten = el('form-flatten').checked;
  run.disabled = true;
  setStatus(t('formWorking'));
  try {
    const { fillPdfForm } = await loadPdfTools();
    const result = await fillPdfForm(state.file, { values, flatten, password: el('form-password').value });
    ZipEngine.downloadBlob(result.blob, result.filename);
    setStatus(t(flatten ? 'formDoneFlat' : 'formDone', result.filename, result.filled));
  } catch (err) {
    console.error('Fill PDF form:', err);
    setStatus(t('formError', errorReason(err, 'dashboard')));
  } finally {
    showSaveButton();
  }
}

/** Writes again what the tool wrote itself, after the language changed. */
export function showFormTexts() {
  if (!el('form-fields')) return;
  drawFields();
}

export function setupFormTool() {
  if (!el('form-fields')) return;
  el('form-file-input').addEventListener('change', (event) => {
    state.file = event.target.files?.[0] ?? null;
    el('form-password').value = '';
    el('form-password-group').hidden = true;
    openForm();
  });
  el('form-open-btn').addEventListener('click', () => openForm());
  el('form-password').addEventListener('keydown', (event) => event.key === 'Enter' && openForm());
  el('run-form-btn').addEventListener('click', saveForm);
  showSaveButton();
}
