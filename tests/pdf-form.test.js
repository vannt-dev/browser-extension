import { describe, it, expect, beforeAll } from 'vitest';
import { readFile } from 'fs/promises';
import { resolve } from 'path';
import { PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { fillPdfForm, listPdfFormFields } from '../engine/pdf-tools.js';
import { FORM_TEXT_UNSUPPORTED } from '../engine/form-text.js';
import { PDF_PASSWORD_NEEDED } from '../engine/pdf-password.js';
import { errorReason, shortStatus } from '../shared/error-text.js';

beforeAll(() => {
  // The engine fetches its font from the package; here the package is the repository.
  const fetchOnline = globalThis.fetch;
  globalThis.fetch = async (url, ...rest) => {
    const font = /\/assets\/fonts\/([^/?#]+)$/.exec(new URL(url).pathname);
    return font ? new Response(await readFile(resolve('assets/fonts', font[1]))) : fetchOnline(url, ...rest);
  };
});

/** A two-page form with one field of each kind, the way a form-making program writes them. */
async function formPdf(name = 'application.pdf', { password } = {}) {
  const doc = await PDFDocument.create();
  const [one, two] = [doc.addPage([600, 800]), doc.addPage([600, 800])];
  const form = doc.getForm();
  // Added out of page order: the list follows the pages.
  const notes = form.createTextField('notes');
  notes.enableMultiline();
  notes.addToPage(two, { x: 40, y: 600, width: 400, height: 80 });
  const fullName = form.createTextField('person.name');
  fullName.setMaxLength(40);
  fullName.addToPage(one, { x: 40, y: 700, width: 300, height: 24 });
  fullName.acroField.dict.set(PDFName.of('TU'), PDFString.of('Full name'));
  const id = form.createTextField('person.id');
  id.setText('A-17');
  id.enableReadOnly();
  id.addToPage(one, { x: 40, y: 650, width: 200, height: 24 });
  form.createCheckBox('agree').addToPage(one, { x: 40, y: 600 });
  const size = form.createRadioGroup('size');
  size.addOptionToPage('S', one, { x: 40, y: 550 });
  size.addOptionToPage('L', one, { x: 80, y: 550 });
  const city = form.createDropdown('city');
  city.addOptions(['Hanoi', 'Hue', 'Saigon']);
  city.addToPage(one, { x: 40, y: 500, width: 200, height: 24 });
  const days = form.createOptionList('days');
  days.addOptions(['Mon', 'Tue', 'Wed']);
  days.enableMultiselect();
  days.addToPage(two, { x: 40, y: 400, width: 200, height: 60 });
  form.createButton('print').addToPage('Print', two, { x: 40, y: 300 });
  if (password) doc.encrypt({ userPassword: password, ownerPassword: 'owner-secret' });
  return new File([await doc.save()], name, { type: 'application/pdf' });
}

async function reopen(blob) {
  return PDFDocument.load(await blob.arrayBuffer());
}

describe('listPdfFormFields', () => {
  it('lists the fields that can be filled, page by page, with what they hold now', async () => {
    const fields = await listPdfFormFields(await formPdf());

    expect(fields.map((f) => f.name)).toEqual(['person.name', 'person.id', 'agree', 'size', 'city', 'notes', 'days']);
    const byName = Object.fromEntries(fields.map((f) => [f.name, f]));
    expect(byName['person.name']).toMatchObject({ type: 'text', label: 'Full name', value: '', maxLength: 40, page: 1, readOnly: false });
    expect(byName['person.id']).toMatchObject({ type: 'text', label: 'person.id', value: 'A-17', readOnly: true });
    expect(byName.notes).toMatchObject({ type: 'text', multiline: true, page: 2 });
    expect(byName.agree).toMatchObject({ type: 'checkbox', value: false });
    expect(byName.size).toMatchObject({ type: 'radio', value: '', options: ['S', 'L'] });
    expect(byName.city).toMatchObject({ type: 'dropdown', value: '', options: ['Hanoi', 'Hue', 'Saigon'], editable: false });
    expect(byName.days).toMatchObject({ type: 'list', value: [], options: ['Mon', 'Tue', 'Wed'], multiSelect: true });
  });

  it('gives an empty list for a PDF without a form', async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    const plain = new File([await doc.save()], 'plain.pdf', { type: 'application/pdf' });
    expect(await listPdfFormFields(plain)).toEqual([]);
    await expect(fillPdfForm(plain, { values: {} })).rejects.toThrow(/plain\.pdf has no form fields/);
  });
});

describe('fillPdfForm', () => {
  const answers = {
    'person.name': 'Jane Doe',
    'person.id': 'changed?',
    agree: true,
    size: 'L',
    city: 'Hue',
    notes: 'Line one\nLine two',
    days: ['Mon', 'Wed'],
  };

  it('fills every kind of field and keeps the form fillable', async () => {
    const result = await fillPdfForm(await formPdf(), { values: answers });

    expect(result.filename).toBe('application_filled.pdf');
    expect(result.blob.type).toBe('application/pdf');
    expect(result.filled).toBe(7);
    const form = (await reopen(result.blob)).getForm();
    expect(form.getTextField('person.name').getText()).toBe('Jane Doe');
    // A read-only field keeps what it had.
    expect(form.getTextField('person.id').getText()).toBe('A-17');
    expect(form.getCheckBox('agree').isChecked()).toBe(true);
    expect(form.getRadioGroup('size').getSelected()).toBe('L');
    expect(form.getDropdown('city').getSelected()).toEqual(['Hue']);
    expect(form.getTextField('notes').getText()).toBe('Line one\nLine two');
    expect(form.getOptionList('days').getSelected()).toEqual(['Mon', 'Wed']);
  });

  it('clears what is left empty', async () => {
    const filled = await fillPdfForm(await formPdf(), { values: answers });
    const file = new File([filled.blob], 'again.pdf', { type: 'application/pdf' });

    const cleared = await fillPdfForm(file, { values: { 'person.name': '', agree: false, size: '', city: '', days: [] } });

    const form = (await reopen(cleared.blob)).getForm();
    expect(form.getTextField('person.name').getText() ?? '').toBe('');
    expect(form.getCheckBox('agree').isChecked()).toBe(false);
    expect(form.getRadioGroup('size').getSelected()).toBeUndefined();
    expect(form.getDropdown('city').getSelected()).toEqual([]);
    expect(form.getOptionList('days').getSelected()).toEqual([]);
    expect(cleared.filled).toBe(2); // person.id (read-only) and notes kept theirs
  });

  it('flattens: the answers become part of the page and no field is left', async () => {
    const result = await fillPdfForm(await formPdf(), { values: answers, flatten: true });

    const doc = await reopen(result.blob);
    expect(doc.getForm().getFields()).toHaveLength(0);
    expect(doc.getPageCount()).toBe(2);
    // The answers are drawn on the pages as form pictures (XObjects).
    const xObjects = doc.getPage(0).node.Resources().lookup(PDFName.of('XObject'));
    expect(xObjects?.keys().length).toBeGreaterThan(0);
  });

  it.each([
    ['Latin', answers],
    ['Vietnamese', { ...answers, 'person.name': 'Nguyễn Văn Ánh' }],
  ])('keeps the font each field names (%s) in the form, so it can be typed into again', async (_, values) => {
    const form = (await reopen((await fillPdfForm(await formPdf(), { values })).blob)).getForm();
    const fonts = form.acroForm.dict.lookup(PDFName.of('DR'))?.lookup(PDFName.of('Font'));

    for (const name of ['person.name', 'city', 'notes', 'days']) {
      const da = form.getField(name).acroField.getDefaultAppearance();
      const font = fonts?.lookup(PDFName.of(/\/(\S+)\s+[\d.]+\s+Tf/.exec(da)[1]));
      expect(font?.lookup(PDFName.of('Type')), `${name}: ${da}`).toBe(PDFName.of('Font'));
    }
  });

  it("keeps a tick box's own font, ticked or not", async () => {
    // As Acrobat writes them: the ZapfDingbats font and no picture for "off", which makes pdf-lib
    // draw the box again and name a dummy font.
    const doc = await PDFDocument.load(await (await formPdf()).arrayBuffer());
    const box = doc.getForm().createCheckBox('second');
    box.addToPage(doc.getPage(0), { x: 80, y: 600 });
    for (const name of ['agree', 'second']) {
      const field = doc.getForm().getCheckBox(name).acroField;
      field.setDefaultAppearance('/ZaDb 0 Tf 0 g');
      field.getWidgets()[0].dict.lookup(PDFName.of('AP')).lookup(PDFName.of('N')).delete(PDFName.of('Off'));
    }
    const file = new File([await doc.save({ updateFieldAppearances: false })], 'boxes.pdf', { type: 'application/pdf' });

    const form = (await reopen((await fillPdfForm(file, { values: { agree: true, 'person.name': 'Nguyễn' } })).blob)).getForm();

    expect(form.getCheckBox('agree').acroField.getDefaultAppearance()).toBe('/ZaDb 0 Tf 0 g');
    expect(form.getCheckBox('second').acroField.getDefaultAppearance()).toBe('/ZaDb 0 Tf 0 g');
  });

  it('shows the tick of a box that had no look of its own', async () => {
    const doc = await PDFDocument.load(await (await formPdf()).arrayBuffer());
    const widget = doc.getForm().getCheckBox('agree').acroField.getWidgets()[0];
    widget.dict.delete(PDFName.of('AP'));
    widget.dict.delete(PDFName.of('AS'));
    const file = new File([await doc.save({ updateFieldAppearances: false })], 'bare.pdf', { type: 'application/pdf' });

    const form = (await reopen((await fillPdfForm(file, { values: { agree: true } })).blob)).getForm();

    const box = form.getCheckBox('agree');
    expect(box.isChecked()).toBe(true);
    // The picture a viewer shows is the one the widget's state (AS) names: the ticked one.
    expect(box.acroField.getWidgets()[0].getAppearanceState()).toBe(box.acroField.getOnValue());
  });

  it('writes Vietnamese, filled in and flattened', async () => {
    const values = { 'person.name': 'Nguyễn Văn Ánh', city: 'Hue' };

    const kept = await fillPdfForm(await formPdf(), { values });
    expect((await reopen(kept.blob)).getForm().getTextField('person.name').getText()).toBe('Nguyễn Văn Ánh');

    const flat = await fillPdfForm(await formPdf(), { values, flatten: true });
    expect((await reopen(flat.blob)).getForm().getFields()).toHaveLength(0);
  });

  it('refuses text its font cannot draw, naming the characters', async () => {
    const error = await fillPdfForm(await formPdf(), { values: { 'person.name': '王小明' } }).catch((e) => e);

    expect(error.code).toBe(FORM_TEXT_UNSUPPORTED);
    expect(error.characters).toBe('王 小 明');
    expect(error.message).toMatch(/王 小 明/);
    expect(shortStatus(error)).toBe('Text the form font cannot write');
    expect(errorReason(error, 'dashboard')).toBe(error.message);
  });

  it('refuses an answer longer than its field takes', async () => {
    await expect(fillPdfForm(await formPdf(), { values: { 'person.name': 'x'.repeat(41) } })).rejects.toThrow(
      /"Full name" takes at most 40 characters/
    );
  });

  it('opens a locked form with its password, and saves it without one', async () => {
    const locked = await formPdf('locked.pdf', { password: 'pw' });
    await expect(listPdfFormFields(locked)).rejects.toMatchObject({ code: PDF_PASSWORD_NEEDED });

    const fields = await listPdfFormFields(locked, { password: 'pw' });
    expect(fields).toHaveLength(7);

    const result = await fillPdfForm(locked, { values: { 'person.name': 'Jane Doe' }, password: 'pw' });
    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    expect(Buffer.from(bytes).includes('/Encrypt')).toBe(false);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getForm().getTextField('person.name').getText()).toBe('Jane Doe');
    expect(doc.getPageCount()).toBe(2);
  });
});

describe('an option list taller than its box', () => {
  /** A box at y 200 on a page, `height` high, with these choices. */
  async function listPdf(options, height) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 300]);
    const list = doc.getForm().createOptionList('greek');
    list.addOptions(options);
    list.addToPage(page, { x: 40, y: 200, width: 200, height });
    return new File([await doc.save()], 'list.pdf', { type: 'application/pdf' });
  }
  const greek = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta'];
  const shortList = () => listPdf(greek, 20);

  /** The words drawn inside the box (y 200 to 200 + height): the rest of the list is cut off. */
  async function textOf(blob, height = 20) {
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const { pathToFileURL } = await import('url');
    pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(
      resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs')
    ).href;
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
    return (await (await pdf.getPage(1)).getTextContent()).items
      .filter((item) => item.str.trim() && item.transform[5] >= 200 && item.transform[5] <= 200 + height)
      .map((item) => item.str)
      .join(' ');
  }

  it('leaves a list that fits its box as it is', async () => {
    const days = await listPdf(['Mon', 'Tue', 'Wed'], 60);
    const flat = await fillPdfForm(days, { values: { greek: ['Wed'] }, flatten: true });
    expect(await textOf(flat.blob, 60)).toBe('Mon Tue Wed');
    const kept = await fillPdfForm(days, { values: { greek: ['Wed'] } });
    expect((await reopen(kept.blob)).getForm().getOptionList('greek').acroField.dict.has(PDFName.of('TI'))).toBe(false);
  });

  it('shows the chosen answer, flattened and not', async () => {
    const flat = await fillPdfForm(await shortList(), { values: { greek: ['Zeta'] }, flatten: true });
    expect(await textOf(flat.blob)).toBe('Zeta');

    // Still fillable: the list is scrolled to the answer (top index), as viewers show it.
    const kept = await fillPdfForm(await shortList(), { values: { greek: ['Zeta'] } });
    const list = (await reopen(kept.blob)).getForm().getOptionList('greek');
    expect(list.acroField.dict.lookup(PDFName.of('TI'))?.asNumber()).toBe(5);
  });
});
