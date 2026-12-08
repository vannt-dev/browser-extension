// The offline browser test kit: runs the features of a built Universal File Converter package
// (the dist/ folder or the release .zip) in a real Chrome that cannot resolve any host name, and
// fails if a feature breaks or anything tries to leave the package. See the README's section on
// the offline browser test kit.
//
//   npm run test:offline -- [dist-folder-or-zip] [--only=convert,png,text,password,numbers,stamp,protect,crop,ocr,background,compress,insert,sign,compare,duplex,form,scale]
//                           [--cases=scan-g4.pdf,...] [--work=<dir>] [--verbose]
//
// --only runs some groups, --cases some files of the PDF -> PNG group, --work keeps the browser
// profile, downloads and console.log in a folder of your choice, --verbose logs all console output.
//
// CHROME=<path> picks the browser; otherwise a Playwright Chromium is looked for. Branded Google
// Chrome ignores --load-extension since version 137, so it has to be Chromium or Chrome for Testing.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { homedir, platform, tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import sharp from 'sharp';
import { launch, newPage, serviceWorker, sleep } from './cdp.mjs';
import { PDFDocument, PDFName, PDFString, StandardFonts, degrees } from '@cantoo/pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { SCAN_PAGES, TEXT_DOC, docx, g4ScanPdf, lockedPdf, picture, textPdf } from './fixtures.mjs';

const here = dirname(fileURLToPath(import.meta.url));
// The PDFs the extension writes are read back here with the pdf.js the extension ships.
pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(
  resolve(here, '../../node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs')
).href;
const options = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith('--'))
    .map((a) => {
      const [key, ...value] = a.slice(2).split('=');
      return [key, value.length ? value.join('=') : true];
    })
);
const target = resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'dist');
const groups = ['convert', 'png', 'text', 'password', 'numbers', 'stamp', 'protect', 'crop', 'ocr', 'background', 'compress', 'insert', 'sign', 'compare', 'duplex', 'form', 'scale'];
const only = options.only ? String(options.only).split(',') : groups;
const say = (...parts) => console.log(...parts);

// ---------------------------------------------------------------- results
const failures = [];
let passed = 0;
function check(name, ok, detail = '') {
  say(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (ok) passed++;
  else failures.push(name);
}

// ---------------------------------------------------------------- the browser
function findChrome() {
  if (process.env.CHROME) {
    if (!existsSync(process.env.CHROME))
      throw new Error(`CHROME=${process.env.CHROME} does not exist`);
    return process.env.CHROME;
  }
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
    join(homedir(), 'Library', 'Caches', 'ms-playwright')
  ].filter((root) => root && existsSync(root));
  const executables =
    {
      win32: ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe'],
      linux: ['chrome-linux64/chrome', 'chrome-linux/chrome'],
      darwin: [
        'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
        'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
        'chrome-mac/Chromium.app/Contents/MacOS/Chromium'
      ]
    }[platform()] ?? [];
  for (const root of roots) {
    const builds = readdirSync(root)
      .filter((name) => /^chromium-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    for (const build of builds) {
      for (const exe of executables)
        if (existsSync(join(root, build, exe))) return join(root, build, exe);
    }
  }
  throw new Error(
    'no Chromium found: set CHROME=<path to chrome>, or run `npx playwright install chromium`'
  );
}

/** The folder to load: the folder given, or the .zip unpacked into the work folder. */
async function extensionFolder(work) {
  if (!existsSync(target)) throw new Error(`${target} does not exist (run npm run build first?)`);
  if (!target.toLowerCase().endsWith('.zip')) return target;
  const folder = join(work, 'extension');
  const zip = await JSZip.loadAsync(readFileSync(target));
  for (const entry of Object.values(zip.files)) {
    const out = resolve(folder, entry.name);
    if (!out.startsWith(folder + sep))
      throw new Error(`the zip has an entry outside its folder: ${entry.name}`);
    if (entry.dir) continue;
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, await entry.async('nodebuffer'));
  }
  return folder;
}

// ---------------------------------------------------------------- helpers
/** Share of dark pixels and of strongly red pixels in a picture. */
async function ink(bytes) {
  const { data, info } = await sharp(bytes)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let dark = 0;
  let red = 0;
  for (let i = 0; i < data.length; i += info.channels) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    if ((r + g + b) / 3 < 128) dark++;
    if (r > 150 && g < 90 && b < 90) red++;
  }
  const n = info.width * info.height;
  return { width: info.width, height: info.height, dark: dark / n, red: red / n };
}
const percent = (share) => `${(share * 100).toFixed(2)}%`;

/** Size of a picture and the name of the colour at each point asked for (red, blue, green, black, white). */
async function colours(bytes, points) {
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const name = ([r, g, b]) =>
    ({ '100': 'red', '001': 'blue', '010': 'green', '000': 'black', '111': 'white' })[
      [r, g, b].map((c) => (c > 200 ? 1 : c < 60 ? 0 : '?')).join('')
    ] ?? `rgb(${r},${g},${b})`;
  return {
    size: `${info.width}x${info.height}`,
    at: points.map(([x, y]) => {
      const i = (y * info.width + x) * info.channels;
      return name([data[i], data[i + 1], data[i + 2]]);
    })
  };
}

/** Puts a file into a page's <input type=file> and fires its change event. */
const putFile = (page, inputId, name, type, bytes) =>
  page.evaluate(`(() => {
    const bytes = Uint8Array.from(atob("${bytes.toString('base64')}"), (c) => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} }));
    const input = document.getElementById(${JSON.stringify(inputId)});
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);

/**
 * Polls a page expression (JSON) until `done(state)` or the time is up; returns the last state.
 * Its `seen` (not printed) lists every visibility state the page had while it was polled.
 */
async function poll(page, expression, done, seconds) {
  let state = {};
  const seen = new Set();
  const result = (extra) =>
    Object.defineProperty({ ...state, ...extra }, 'seen', { value: [...seen] });
  for (const end = Date.now() + seconds * 1000; Date.now() < end; ) {
    await sleep(250);
    state = JSON.parse(
      await page.evaluate(
        `JSON.stringify({ ...${expression}, visibility: document.visibilityState })`
      )
    );
    seen.add(state.visibility);
    if (done(state)) return result();
  }
  return result({ timedOut: `after ${seconds} s` });
}

// ---------------------------------------------------------------- the run
const work = options.work
  ? resolve(String(options.work))
  : mkdtempSync(join(tmpdir(), 'ufc-offline-'));
mkdirSync(work, { recursive: true });
const downloads = join(work, 'downloads');
const consoleLog = [];
let browser;

try {
  const extension = await extensionFolder(work);
  const manifest = JSON.parse(readFileSync(join(extension, 'manifest.json'), 'utf8'));
  const chrome = findChrome();
  browser = await launch({
    chrome,
    extension,
    profile: join(work, 'profile'),
    downloads,
    extra: [
      // No host name resolves: whatever wanted a script, font or model from elsewhere fails.
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-background-networking',
      '--disable-component-update',
      // A window covered by another one counts as hidden on Windows, which would throttle the
      // dashboard while it is meant to be in front. Background tabs are still background tabs.
      '--disable-backgrounding-occluded-windows',
      '--disable-features=CalculateNativeWinOcclusion',
      // GitHub's Ubuntu runners do not let Chromium set up its sandbox.
      ...(process.env.CI ? ['--no-sandbox'] : [])
    ]
  });
  say(`package  ${target}`);
  say(`browser  ${browser.product} (${chrome})`);
  say(`extension ${manifest.name} ${manifest.version}`);

  // Every request of every page and worker, and what they print.
  const requests = [];
  const kinds = new Map();
  browser.on((m) => {
    if (m.method === 'Target.attachedToTarget') {
      const { sessionId, targetInfo } = m.params;
      kinds.set(
        sessionId,
        `${targetInfo.type} ${targetInfo.url.replace(/^chrome-extension:\/\/[a-z]+/, 'ext:')}`
      );
      browser.send('Network.enable', {}, sessionId).catch(() => {});
      browser.send('Runtime.enable', {}, sessionId).catch(() => {});
      // The pages' own workers (pdf.js, tesseract) are attached as they start.
      browser
        .send(
          'Target.setAutoAttach',
          { autoAttach: true, waitForDebuggerOnStart: false, flatten: true },
          sessionId
        )
        .catch(() => {});
    }
    const from = kinds.get(m.sessionId) ?? '';
    if (m.method === 'Network.requestWillBeSent')
      requests.push({ from, url: m.params.request.url });
    if (m.method === 'Runtime.consoleAPICalled') {
      const text = m.params.args.map((a) => a.value ?? a.description ?? a.type).join(' ');
      if (options.verbose || ['error', 'warning'].includes(m.params.type)) {
        consoleLog.push(`${from} ${m.params.type}: ${text.slice(0, 300)}`);
      }
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      consoleLog.push(`${from} exception: ${(d.exception?.description ?? d.text).slice(0, 300)}`);
    }
  });

  const worker = await serviceWorker(browser, manifest.background.service_worker);
  const base = `chrome-extension://${worker.id}`;
  const dash = await newPage(browser, `${base}/${manifest.options_page}`);

  // Downloads arrive in the profile's download folder; each is taken once.
  const taken = new Set();
  async function nextDownload(seconds = 90) {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; ) {
      const files = readdirSync(downloads);
      const fresh = files.filter((f) => !taken.has(f) && !/\.(crdownload|tmp)$/.test(f));
      if (fresh.length && !files.some((f) => f.endsWith('.crdownload'))) {
        await sleep(300);
        taken.add(fresh[0]);
        return { name: fresh[0], bytes: readFileSync(join(downloads, fresh[0])) };
      }
      await sleep(250);
    }
    return null;
  }

  /**
   * Queues one file in the dashboard's converter and converts it to `format`. `afterStart` runs
   * once the button is clicked, before the waiting starts.
   */
  async function dashConvert(
    name,
    type,
    bytes,
    format,
    { seconds = 120, afterStart, password = '', fields = {}, expectFile = true } = {}
  ) {
    await dash.evaluate(`document.getElementById("dash-clear-queue-btn")?.click()`);
    await putFile(dash, 'dash-file-input', name, type, bytes);
    await dash.evaluate(`(() => {
      const select = document.getElementById("dash-target-format");
      select.value = "${format}";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      document.getElementById("dash-pdf-password").value = ${JSON.stringify(password)};
      for (const [id, value] of Object.entries(${JSON.stringify(fields)})) document.getElementById(id).value = value;
      document.getElementById("dash-convert-btn").click();
    })()`);
    await afterStart?.();
    const state = await poll(
      dash,
      `{ busy: document.getElementById("dash-convert-btn").disabled,
         text: document.getElementById("dash-status-0")?.textContent.trim(),
         why: document.getElementById("dash-status-0")?.title }`,
      (s) => !s.busy,
      seconds
    );
    return { state, file: await nextDownload(state.timedOut || !expectFile ? 3 : 90) };
  }

  /**
   * Runs OCR from the dashboard's AI Studio and waits for it to finish. `afterStart` runs once the
   * button is clicked, before the waiting starts.
   */
  async function dashOcr(name, type, bytes, lang, output, { seconds = 180, afterStart } = {}) {
    await dash.evaluate(`document.querySelector('.menu-item[data-tab="ai-studio"]').click()`);
    await putFile(dash, 'ocr-file-input', name, type, bytes);
    await dash.evaluate(`(() => {
      document.getElementById("ocr-lang-select").value = "${lang}";
      document.getElementById("ocr-output-select").value = "${output}";
      document.getElementById("run-ocr-btn").click();
    })()`);
    await afterStart?.();
    return poll(
      dash,
      `{ busy: document.getElementById("run-ocr-btn").disabled,
         progress: document.getElementById("ocr-progress").textContent,
         text: document.getElementById("ocr-result-text").value }`,
      (s) => !s.busy,
      seconds
    );
  }

  const fixture = (name) => readFileSync(join(here, 'fixtures', name));
  const isPdf = (file) => Boolean(file) && file.bytes.subarray(0, 5).toString() === '%PDF-';
  const describe = (file) => (file ? `${file.name}, ${file.bytes.length} bytes` : 'no file');
  const textDoc = await textPdf(browser);
  const scan = await g4ScanPdf(dash);

  async function group(name, title, body) {
    if (!only.includes(name)) return;
    say(`\n${title}`);
    consoleLog.push(`--- ${name}`);
    try {
      // Every group starts with the dashboard as the active tab; a page in a background tab is
      // throttled by Chrome, which is a case of its own.
      await dash.front();
      await body();
    } catch (error) {
      check(`${name}: the steps ran to the end`, false, error.stack ?? String(error));
    }
  }

  // ---- jsPDF and mammoth
  await group('convert', '1. picture -> PDF and DOCX -> PDF (dashboard)', async () => {
    const png = await picture(dash, 900, 300, 'ctx.fillRect(100, 60, 400, 150);');
    let { state, file } = await dashConvert('shape.png', 'image/png', png, 'pdf');
    check('picture -> PDF ends as done', state.text === 'Done', JSON.stringify(state));
    check(
      'shape.pdf is a PDF with the picture in it',
      isPdf(file) && file.name === 'shape.pdf' && file.bytes.includes('/Subtype /Image'),
      describe(file)
    );

    const sentence = 'Hello from the offline kit docx';
    ({ state, file } = await dashConvert(
      'letter.docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      await docx(sentence),
      'pdf'
    ));
    check('DOCX -> PDF ends as done', state.text === 'Done', JSON.stringify(state));
    check(
      'letter.pdf holds the sentence of the document',
      isPdf(file) && file.bytes.includes(`(${sentence}) Tj`),
      describe(file)
    );
  });

  // ---- pdf.js and its WebAssembly decoders
  await group('png', '2. PDF -> PNG (dashboard)', async () => {
    const cases = [
      {
        name: 'document.pdf',
        bytes: textDoc,
        what: 'printed by Chrome: fonts, figures',
        pages: 3,
        dark: 0.003,
        red: 0.002
      },
      { name: 'scan-g4.pdf', bytes: scan, what: 'scan, CCITT G4', pages: 2, dark: 0.01 },
      {
        name: 'ccitt_EndOfBlock_false.pdf',
        what: 'pdf.js test file, CCITT',
        pages: 1,
        dark: 0.001
      },
      { name: 'jbig2_symbol_offset.pdf', what: 'pdf.js test file, JBIG2', pages: 1, dark: 0.0005 },
      { name: 'jbig2_file_header.pdf', what: 'pdf.js test file, JBIG2', pages: 1, dark: 0.0005 },
      { name: 'bug_jpx.pdf', what: 'pdf.js test file, JPEG 2000', pages: 1, dark: 0.0005 },
      { name: 'jpx_numcomps.pdf', what: 'pdf.js test file, JPEG 2000', pages: 1, dark: 0.0005 }
    ];
    for (const c of cases.filter(
      (c) => !options.cases || String(options.cases).split(',').includes(c.name)
    )) {
      say(`  ${c.name} (${c.what})`);
      const { state, file } = await dashConvert(
        c.name,
        'application/pdf',
        c.bytes ?? fixture(c.name),
        'png'
      );
      let pictures = [];
      if (file?.name.endsWith('.png')) pictures = [file];
      if (file?.name.endsWith('.zip')) {
        const zip = await JSZip.loadAsync(file.bytes);
        const names = Object.keys(zip.files)
          .filter((n) => n.endsWith('.png'))
          .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
        pictures = await Promise.all(
          names.map(async (name) => ({ name, bytes: await zip.file(name).async('nodebuffer') }))
        );
      }
      check(`${c.name}: ends as done`, state.text === 'Done', JSON.stringify(state));
      check(
        `${c.name}: ${c.pages} page picture(s) saved`,
        pictures.length === c.pages,
        `${pictures.length}`
      );
      for (const p of pictures) {
        const m = await ink(p.bytes);
        check(
          `${p.name} has ink`,
          m.dark >= c.dark && (!c.red || m.red >= c.red),
          `${m.width}x${m.height}, dark ${percent(m.dark)}${c.red ? `, red ${percent(m.red)}` : ''}`
        );
      }
    }
  });

  // ---- pdf.js text in the popup
  await group('text', '3. PDF -> text (popup)', async () => {
    const popup = await newPage(browser, `${base}/${manifest.action.default_popup}`);
    await putFile(popup, 'file-input', 'document.pdf', 'application/pdf', textDoc);
    await sleep(300);
    await popup.evaluate(`(() => {
      const select = document.getElementById("target-format");
      select.value = "txt";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      document.getElementById("convert-btn").click();
    })()`);
    const state = await poll(
      popup,
      `{ busy: document.getElementById("convert-btn").disabled, text: document.getElementById("status-0")?.textContent.trim() }`,
      (s) => !s.busy && s.text && s.text !== 'Converting...',
      60
    );
    const file = await nextDownload(state.timedOut ? 1 : 60);
    const text = file?.bytes.toString('utf8') ?? '';
    check('PDF -> text ends as done', /done/i.test(state.text ?? ''), JSON.stringify(state));
    check(
      'document.txt has the title, every page heading and page markers',
      [TEXT_DOC.title, ...TEXT_DOC.pages, `--- Page ${TEXT_DOC.pages.length} ---`].every((s) =>
        text.includes(s)
      ),
      file ? `${file.name}, ${text.length} chars` : 'no file'
    );
    await popup.close();
  });

  // ---- pdf-lib and pdf.js opening PDFs locked with a password
  await group('password', '4. PDFs locked with a password (dashboard)', async () => {
    const locked = await lockedPdf('kit-pass');
    let { state, file } = await dashConvert('locked.pdf', 'application/pdf', locked, 'pdf-rotate', { seconds: 30 });
    const shown = await dash.evaluate(`getComputedStyle(document.getElementById("dash-pdf-password-group")).display`);
    check('the password field shows once a PDF is queued', shown === 'block', String(shown));
    check('no password: says it needs one', state.text === 'Needs a password' && !file, JSON.stringify(state));

    ({ state, file } = await dashConvert('locked.pdf', 'application/pdf', locked, 'pdf-rotate', { seconds: 30, password: 'nope' }));
    check('a wrong password: says so', state.text === 'Wrong password' && !file, JSON.stringify(state));

    ({ state, file } = await dashConvert('locked.pdf', 'application/pdf', locked, 'pdf-rotate', { password: 'kit-pass' }));
    check('the right password: rotating ends as done', state.text === 'Done', JSON.stringify(state));
    let pages = null;
    try {
      const doc = await PDFDocument.load(file.bytes);
      pages = doc.getPages().map((page) => `${page.getWidth()}@${page.getRotation().angle}`);
    } catch (error) {
      pages = String(error.message);
    }
    check(
      'the rotated PDF opens without a password, every page turned',
      isPdf(file) && !file.bytes.includes('/Encrypt') && JSON.stringify(pages) === JSON.stringify(['300@90', '400@90', '500@90']),
      `${describe(file)}: ${JSON.stringify(pages)}`
    );

    ({ state, file } = await dashConvert('locked.pdf', 'application/pdf', locked, 'png', { password: 'kit-pass' }));
    check('the right password: PDF -> PNG ends as done', state.text === 'Done', JSON.stringify(state));
    check('the pages come out as PNG pictures in a ZIP', file?.bytes.subarray(0, 2).toString() === 'PK', describe(file));

    ({ state, file } = await dashConvert('restricted.pdf', 'application/pdf', await lockedPdf(''), 'pdf-split'));
    check('a PDF that only limits printing splits without a password', state.text === 'Done', JSON.stringify(state));
    check('its pages come out in a ZIP', file?.bytes.subarray(0, 2).toString() === 'PK', describe(file));
  });

  // ---- pdf-lib writing on pages, read back with pdf.js as a viewer would
  await group('numbers', '5. Page numbers (dashboard)', async () => {
    const shown = await dash.evaluate(`(() => {
      const select = document.getElementById("dash-target-format");
      select.value = "pdf-number";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return getComputedStyle(document.getElementById("dash-number-group")).display;
    })()`);
    check('the numbering fields show for "Add page numbers"', shown === 'block', String(shown));

    const { state, file } = await dashConvert('document.pdf', 'application/pdf', textDoc, 'pdf-number', {
      fields: { 'dash-number-position': 'top-right', 'dash-number-style': 'of-total', 'dash-number-start': '0', 'dash-page-tools-pages': '2-' },
    });
    check('numbering ends as done', state.text === 'Done', JSON.stringify(state));
    let numbers = 'no file';
    try {
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(file.bytes) }).promise;
      numbers = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const view = page.getViewport({ scale: 1 });
        const hit = (await page.getTextContent()).items.find((item) => /^\d+ \/ \d+$/.test(item.str));
        const [, , , , e, f] = hit ? pdfjsLib.Util.transform(view.transform, hit.transform) : [];
        numbers.push(hit ? `${hit.str}@${e / view.width > 0.8 ? 'right' : 'x'},${f / view.height < 0.1 ? 'top' : 'y'}` : '-');
      }
    } catch (error) {
      numbers = String(error.message);
    }
    check(
      'document_numbered.pdf: no number on the cover, then 1 / 2 and 2 / 2 at the top right',
      file?.name === 'document_numbered.pdf' && JSON.stringify(numbers) === JSON.stringify(['-', '1 / 2@right,top', '2 / 2@right,top']),
      `${describe(file)}: ${JSON.stringify(numbers)}`
    );
  });

  await group('stamp', '6. Stamp a PDF (dashboard)', async () => {
    const shown = await dash.evaluate(`(() => {
      const select = document.getElementById("dash-target-format");
      select.value = "pdf-stamp";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      const fields = getComputedStyle(document.getElementById("dash-stamp-group")).display;
      const place = document.getElementById("dash-stamp-position");
      place.value = "custom";
      place.dispatchEvent(new Event("change", { bubbles: true }));
      const custom = getComputedStyle(document.getElementById("dash-stamp-custom-group")).display;
      place.value = "center";
      place.dispatchEvent(new Event("change", { bubbles: true }));
      return fields + "," + custom;
    })()`);
    check('the stamp fields show for "Stamp a PDF", the custom place on demand', shown === 'flex,flex', String(shown));

    // The sample document with its second page turned a quarter, as a scan saved sideways is.
    const turned = await PDFDocument.load(textDoc);
    turned.getPage(1).setRotation(degrees(90));
    const signature = await picture(
      dash,
      200,
      80,
      `ctx.strokeStyle = "#1e3a8a"; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(10, 60);
       ctx.bezierCurveTo(60, 0, 90, 90, 190, 20); ctx.stroke();`
    );
    await putFile(dash, 'dash-stamp-image', 'signature.png', 'image/png', signature);
    await dash.evaluate(`document.getElementById("dash-stamp-date").checked = true`);
    let { state, file } = await dashConvert('document.pdf', 'application/pdf', Buffer.from(await turned.save()), 'pdf-stamp', {
      fields: { 'dash-stamp-text': 'ĐÃ DUYỆT', 'dash-stamp-position': 'top-right', 'dash-page-tools-pages': '1-2' },
    });
    check('stamping ends as done', state.text === 'Done', JSON.stringify(state));
    const stamps = [];
    try {
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(file.bytes) }).promise;
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const view = page.getViewport({ scale: 1 });
        const items = (await page.getTextContent()).items;
        const place = (item) => {
          if (!item) return '-';
          const [a, b, , , e, f] = pdfjsLib.Util.transform(view.transform, item.transform);
          const upright = a > 0 && Math.abs(b) < 1e-6 ? 'upright' : 'turned';
          return `${e / view.width > 0.6 ? 'right' : 'x'},${f / view.height < 0.45 ? 'top' : 'y'},${upright}`;
        };
        // The picture: the centre of each one pdf.js paints, in the top right quarter.
        const { fnArray, argsArray } = await page.getOperatorList();
        let ctm = [1, 0, 0, 1, 0, 0];
        const saved = [];
        let pictures = 0;
        fnArray.forEach((fn, i) => {
          if (fn === pdfjsLib.OPS.save) saved.push(ctm);
          else if (fn === pdfjsLib.OPS.restore) ctm = saved.pop() ?? ctm;
          else if (fn === pdfjsLib.OPS.transform) ctm = pdfjsLib.Util.transform(ctm, argsArray[i]);
          else if (fn === pdfjsLib.OPS.paintImageXObject) {
            const m = pdfjsLib.Util.transform(view.transform, ctm);
            const [x, y] = [(m[0] + m[2]) / 2 + m[4], (m[1] + m[3]) / 2 + m[5]];
            if (x / view.width > 0.6 && y / view.height < 0.3) pictures++;
          }
        });
        const text = place(items.find((item) => item.str === 'ĐÃ DUYỆT'));
        const date = place(items.find((item) => /^\d{4}-\d{2}-\d{2}$/.test(item.str)));
        stamps.push(`${text}|${date}|${pictures}`);
      }
    } catch (error) {
      stamps.push(String(error.message));
    }
    const stamped = 'right,top,upright|right,top,upright|1';
    check(
      'document_stamped.pdf: ĐÃ DUYỆT, date and picture top right on pages 1-2 (one turned), not on 3',
      file?.name === 'document_stamped.pdf' && JSON.stringify(stamps) === JSON.stringify([stamped, stamped, '-|-|0']),
      `${describe(file)}: ${JSON.stringify(stamps)}`
    );

    // A script the stamp font has no letters for: refused, and said why.
    ({ state, file } = await dashConvert('document.pdf', 'application/pdf', textDoc, 'pdf-stamp', {
      fields: { 'dash-stamp-text': '承認 OK' },
      expectFile: false,
    }));
    check(
      'text the stamp font cannot draw: says so and names the letters, writes no file',
      state.text === 'Text cannot be drawn' && /承 認/.test(state.why ?? '') && !file,
      JSON.stringify(state)
    );
    await dash.evaluate(`(() => {
      const input = document.getElementById("dash-stamp-image");
      input.value = "";
      document.getElementById("dash-stamp-date").checked = false;
    })()`);
  });

  // ---- pdf-lib encrypting a PDF, opened again with pdf.js as a viewer would
  await group('protect', '7. Protect a PDF with a password (dashboard)', async () => {
    const typed = (password, confirm) => ({ 'dash-protect-password': password, 'dash-protect-confirm': confirm });
    const problem = () =>
      dash.evaluate(`(() => {
        const error = document.getElementById("dash-protect-error");
        return getComputedStyle(error).display === "none" ? "" : error.textContent;
      })()`);

    let { state, file } = await dashConvert('document.pdf', 'application/pdf', textDoc, 'pdf-protect', {
      seconds: 10,
      fields: typed('', ''),
      expectFile: false,
    });
    const shown = await dash.evaluate(`(() => {
      const show = (id) => getComputedStyle(document.getElementById(id)).display;
      return show("dash-protect-group") + "," + show("dash-pdf-password-group");
    })()`);
    check('the password fields show for "Protect a PDF", the one for locked PDFs does not', shown === 'flex,none', shown);
    check('no password: asks for one and writes no file', (await problem()) === 'Enter a password first.' && !file, await problem());

    ({ state, file } = await dashConvert('document.pdf', 'application/pdf', textDoc, 'pdf-protect', {
      seconds: 10,
      fields: typed('kit-secret', 'kit-secrte'),
      expectFile: false,
    }));
    check(
      'two different passwords: says so and writes no file',
      (await problem()) === 'The two passwords are not the same. Type them again.' && state.text === 'Ready' && !file,
      `${await problem()} ${JSON.stringify(state)}`
    );

    const types = await dash.evaluate(`(() => {
      const show = document.getElementById("dash-protect-show");
      const read = () => ["dash-protect-password", "dash-protect-confirm"].map((id) => document.getElementById(id).type).join(",");
      const before = read();
      show.click();
      const shown = read();
      show.click();
      return [before, shown, read()].join(" > ");
    })()`);
    check('"Show the password" shows both fields and hides them again', types === 'password,password > text,text > password,password', types);

    const password = 'kit mật khẩu';
    ({ state, file } = await dashConvert('document.pdf', 'application/pdf', textDoc, 'pdf-protect', {
      fields: typed(password, password),
    }));
    check('the same password twice: protecting ends as done', state.text === 'Done' && (await problem()) === '', JSON.stringify(state));
    const read = async (withPassword) => {
      try {
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(file.bytes), password: withPassword, verbosity: 0 }).promise;
        const pages = [];
        for (let n = 1; n <= pdf.numPages; n++) {
          const text = (await (await pdf.getPage(n)).getTextContent()).items.map((item) => item.str).join(' ');
          pages.push(TEXT_DOC.pages.find((heading) => text.includes(heading)) ?? '-');
        }
        return JSON.stringify(pages);
      } catch (error) {
        return String(error?.name ?? error);
      }
    };
    const opened = [await read(), await read('kit-secret'), await read(password)];
    check(
      'document_protected.pdf is encrypted: shut without the password, its three pages with it',
      file?.name === 'document_protected.pdf' &&
        isPdf(file) &&
        file.bytes.includes('/Encrypt') &&
        !file.bytes.includes(Buffer.from(password)) &&
        JSON.stringify(opened) === JSON.stringify(['PasswordException', 'PasswordException', JSON.stringify(TEXT_DOC.pages)]),
      `${describe(file)}: ${opened.join(' | ')}`
    );

    ({ state, file } = await dashConvert('locked.pdf', 'application/pdf', await lockedPdf('kit-pass'), 'pdf-protect', {
      seconds: 30,
      fields: typed(password, password),
      expectFile: false,
    }));
    check(
      'a PDF that already has a password: says so, writes no file',
      state.text === 'Already protected' && /locked\.pdf is already protected/.test(state.why ?? '') && !file,
      JSON.stringify(state)
    );
    await dash.evaluate(`for (const id of ["dash-protect-password", "dash-protect-confirm"]) document.getElementById(id).value = ""`);
  });

  // ---- the canvas cropping and mirroring a picture, chosen by dragging and by typing
  await group('crop', '8. Crop and flip a picture (dashboard)', async () => {
    // 200 x 120 in four quadrants: red, blue on top; green, black below.
    const quads = await picture(
      dash,
      200,
      120,
      'ctx.fillStyle = "#f00"; ctx.fillRect(0, 0, 100, 60); ctx.fillStyle = "#00f"; ctx.fillRect(100, 0, 100, 60);' +
        'ctx.fillStyle = "#0f0"; ctx.fillRect(0, 60, 100, 60); ctx.fillStyle = "#000"; ctx.fillRect(100, 60, 100, 60);'
    );
    const fields = `["crop-x", "crop-y", "crop-width", "crop-height"].map((id) => document.getElementById(id).value).join()`;
    const open = async (name, type, bytes) => {
      await dash.evaluate(`document.querySelector('.menu-item[data-tab="crop"]').click()`);
      await putFile(dash, 'crop-file-input', name, type, bytes);
      return poll(dash, `{ fields: ${fields}, shown: !document.getElementById("crop-frame").hidden }`, (s) => s.shown && s.fields === '0,0,200,120', 15);
    };
    const save = async (area, flips) => {
      await dash.evaluate(`(() => {
        const area = ${JSON.stringify(area)};
        for (const [id, value] of Object.entries(area)) {
          const field = document.getElementById(id);
          field.value = value;
          field.dispatchEvent(new Event("change", { bubbles: true }));
        }
        document.getElementById("flip-horizontal").checked = ${flips.includes('h')};
        document.getElementById("flip-vertical").checked = ${flips.includes('v')};
        document.getElementById("run-crop-btn").click();
      })()`);
      const state = await poll(dash, `{ status: document.getElementById("crop-status").textContent }`, (s) => /^(✅|❌)/.test(s.status), 30);
      return { state, file: await nextDownload(state.timedOut ? 1 : 30) };
    };

    let state = await open('quads.png', 'image/png', quads);
    check('the picture shows, the fields hold the whole of it', !state.timedOut, JSON.stringify(state));

    // A drag with the real mouse from the picture's (50, 30) to (150, 90).
    const frame = JSON.parse(await dash.evaluate(`JSON.stringify(document.getElementById("crop-frame").getBoundingClientRect())`));
    const at = (x, y) => ({ x: frame.left + (x / 200) * frame.width, y: frame.top + (y / 120) * frame.height });
    const mouse = (type, { x, y }) =>
      browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, dash.sessionId);
    await mouse('mouseMoved', at(50, 30));
    await mouse('mousePressed', at(50, 30));
    await mouse('mouseMoved', at(100, 60));
    await mouse('mouseMoved', at(150, 90));
    await mouse('mouseReleased', at(150, 90));
    const dragged = (await dash.evaluate(fields)).split(',').map(Number);
    check(
      'dragging over the picture fills in the area (50, 30, 100 x 60)',
      dragged.every((v, i) => Math.abs(v - [50, 30, 100, 60][i]) <= 1),
      dragged.join()
    );

    let file;
    ({ state, file } = await save({ 'crop-x': 50, 'crop-y': 30, 'crop-width': 100, 'crop-height': 60 }, 'hv'));
    let seen = file ? await colours(file.bytes, [[10, 10], [90, 10], [10, 50], [90, 50]]) : null;
    check(
      'quads_edited.png: 100x60, the middle part turned both ways (black, green over blue, red)',
      file?.name === 'quads_edited.png' &&
        file.bytes.subarray(1, 4).toString() === 'PNG' &&
        JSON.stringify(seen) === JSON.stringify({ size: '100x60', at: ['black', 'green', 'blue', 'red'] }),
      `${describe(file)}: ${JSON.stringify(seen)} ${JSON.stringify(state)}`
    );

    const jpeg = await sharp(quads).jpeg({ quality: 95 }).toBuffer();
    state = await open('quads.jpg', 'image/jpeg', jpeg);
    ({ state, file } = await save({ 'crop-x': 0, 'crop-y': 0, 'crop-width': 100, 'crop-height': 120 }, 'v'));
    seen = file ? await colours(file.bytes, [[50, 20], [50, 100]]) : null;
    check(
      'quads_edited.jpg: still a JPEG, the left half upside down (green over red)',
      file?.name === 'quads_edited.jpg' &&
        file.bytes[0] === 0xff && file.bytes[1] === 0xd8 &&
        JSON.stringify(seen) === JSON.stringify({ size: '100x120', at: ['green', 'red'] }),
      `${describe(file)}: ${JSON.stringify(seen)} ${JSON.stringify(state)}`
    );
  });

  const words = await picture(
    dash,
    900,
    300,
    'ctx.font = "bold 64px Arial, Helvetica, sans-serif"; ctx.fillText("Hello World 2026", 40, 110); ctx.fillText("Xin chao Viet Nam", 40, 220);'
  );

  // ---- tesseract.js: worker, core and language data
  await group('ocr', '9. OCR (dashboard, AI Studio)', async () => {
    let state = await dashOcr('words.png', 'image/png', words, 'vie+eng', 'text');
    check(
      'a picture is read in Vietnamese + English',
      /Hello World 2026/.test(state.text ?? '') && /Viet Nam/.test(state.text ?? ''),
      JSON.stringify(state).slice(0, 300)
    );

    state = await dashOcr('scan-g4.pdf', 'application/pdf', scan, 'eng', 'pdf');
    check(
      'both pages of the CCITT scan are read',
      SCAN_PAGES.flat().every((line) => new RegExp(line, 'i').test(state.text ?? '')),
      JSON.stringify(state).slice(0, 300)
    );
    const file = await nextDownload(state.timedOut ? 1 : 60);
    check(
      'a searchable PDF is saved',
      isPdf(file) && /^scan-g4_searchable( \(\d+\))?\.pdf$/.test(file.name),
      describe(file)
    );
  });

  // ---- the same work while the user looks at another tab. Chrome stops animation frames and
  // throttles timers in a background tab; OCR has to finish anyway.
  await group('background', '10. OCR with the dashboard in a background tab', async () => {
    let other;
    const toBackground = async () => {
      other = await newPage(browser);
      await other.front();
    };
    const hidden = (state) => state.seen.length > 0 && state.seen.every((v) => v === 'hidden');
    try {
      let state = await dashOcr('words.png', 'image/png', words, 'eng', 'text', {
        seconds: 90,
        afterStart: toBackground
      });
      check('picture: the dashboard stays hidden while OCR runs', hidden(state), state.seen.join());
      check(
        'picture: OCR finishes in the background',
        /Hello World 2026/.test(state.text ?? ''),
        JSON.stringify(state).slice(0, 300)
      );
      await other.close();
      await dash.front();

      state = await dashOcr('scan-g4.pdf', 'application/pdf', scan, 'eng', 'pdf', {
        seconds: 90,
        afterStart: toBackground
      });
      check('scan: the dashboard stays hidden while OCR runs', hidden(state), state.seen.join());
      check(
        'scan: OCR of both pages finishes in the background',
        SCAN_PAGES.flat().every((line) => new RegExp(line, 'i').test(state.text ?? '')),
        JSON.stringify(state).slice(0, 300)
      );
      const file = await nextDownload(state.timedOut ? 1 : 60);
      check(
        'scan: the searchable PDF is saved',
        isPdf(file) && /^scan-g4_searchable( \(\d+\))?\.pdf$/.test(file.name),
        describe(file)
      );
      await other.close();
      await dash.front();

      const { state: png, file: pages } = await dashConvert(
        'scan-g4.pdf',
        'application/pdf',
        scan,
        'png',
        { seconds: 90, afterStart: toBackground }
      );
      check('PDF -> PNG: the dashboard stays hidden meanwhile', hidden(png), png.seen.join());
      check(
        'PDF -> PNG finishes in the background',
        png.text === 'Done' && Boolean(pages?.name.endsWith('.zip')),
        `${JSON.stringify(png)}, ${describe(pages)}`
      );
    } finally {
      await other?.close().catch(() => {});
    }
  });

  // ---- pdf-lib swapping the pictures of a PDF for JPEGs the browser's canvas wrote
  await group('compress', '11. Compress a PDF (dashboard)', async () => {
    // Four quadrants (red, blue / green, black) with grain, so the pictures are large to begin with.
    const quadrants = (width, height, channels) => {
      const data = Buffer.alloc(width * height * channels);
      let seed = 7;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const top = y < height / 2;
          const left = x < width / 2;
          const colour = top ? (left ? [220, 0, 0] : [0, 0, 220]) : left ? [0, 220, 0] : [0, 0, 0];
          for (let c = 0; c < channels; c++) {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            data[(y * width + x) * channels + c] = c < 3 ? colour[c] + (seed >> 27) : 255;
          }
        }
      }
      return data;
    };
    // A JPEG whose EXIF says "turn 90°": PDF viewers do not, so neither may the new picture.
    const jpeg = await sharp(quadrants(1600, 1200, 3), { raw: { width: 1600, height: 1200, channels: 3 } })
      .withMetadata({ orientation: 6 })
      .jpeg({ quality: 95 })
      .toBuffer();
    const png = await sharp(quadrants(1000, 800, 4), { raw: { width: 1000, height: 800, channels: 4 } })
      .png()
      .toBuffer();
    const words = 'Compress kit: this line stays text';
    const withText = async () => {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const page = doc.addPage([612, 792]);
      page.drawText(words, { x: 50, y: 740, size: 14, font });
      return { doc, page };
    };
    const { doc, page } = await withText();
    page.drawImage(await doc.embedJpg(jpeg), { x: 50, y: 400, width: 400, height: 300 });
    page.drawImage(await doc.embedPng(png), { x: 50, y: 60, width: 400, height: 320 });
    const photos = Buffer.from(await doc.save());

    const shown = await dash.evaluate(`(() => {
      const select = document.getElementById("dash-target-format");
      select.value = "pdf-compress";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      const show = (id) => getComputedStyle(document.getElementById(id)).display;
      return show("dash-compress-group") + "," + show("dash-quality-group");
    })()`);
    check('the picture quality choice shows for "Compress a PDF", the image slider does not', shown === 'flex,none', shown);

    let { state, file } = await dashConvert('photos.pdf', 'application/pdf', photos, 'pdf-compress', {
      fields: { 'dash-compress-level': 'low' },
    });
    check(
      'photos.pdf: the status gives the size before and after',
      /^\d+(\.\d)? (KB|MB) → \d+(\.\d)? (KB|MB) \(−\d+%\)$/.test(state.text ?? ''),
      JSON.stringify(state)
    );
    check(
      'photos_compressed.pdf is less than half the size',
      file?.name === 'photos_compressed.pdf' && isPdf(file) && file.bytes.length < photos.length / 2,
      `${describe(file)} from ${photos.length} bytes`
    );
    let text = '';
    const pictures = [];
    try {
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(file.bytes), verbosity: 0 }).promise;
      text = (await (await pdf.getPage(1)).getTextContent()).items.map((item) => item.str).join(' ');
      const out = await PDFDocument.load(file.bytes);
      for (const [, object] of out.context.enumerateIndirectObjects()) {
        const dict = object.dict;
        if (dict?.get(PDFName.of('Subtype'))?.toString() !== '/Image') continue;
        if (dict.get(PDFName.of('ColorSpace'))?.toString() === '/DeviceGray') continue; // the PNG's alpha
        const bytes = Buffer.from(object.contents);
        const { width, height } = await sharp(bytes).metadata();
        const at = (fx, fy) => [Math.floor(width * fx), Math.floor(height * fy)];
        const seen = await colours(bytes, [at(0.25, 0.25), at(0.75, 0.25), at(0.25, 0.75), at(0.75, 0.75)]);
        pictures.push(`${dict.get(PDFName.of('Filter'))} ${seen.size} ${seen.at.join(',')}`);
      }
    } catch (error) {
      text = String(error);
    }
    check('the text can still be selected and searched (pdf.js reads it)', text.includes(words), text.slice(0, 120));
    // Low is 96 pixels per inch of the 11-inch page: at most 1056 pixels on the longer side.
    check(
      'both pictures are JPEGs again, scaled down, colours in place and not turned',
      JSON.stringify(pictures.sort()) ===
        JSON.stringify(['/DCTDecode 1000x800 red,blue,green,black', '/DCTDecode 1056x792 red,blue,green,black']),
      JSON.stringify(pictures)
    );

    // A PDF Chrome printed (subset fonts, a vector figure): smaller or kept, its pages still read.
    ({ state, file } = await dashConvert('document.pdf', 'application/pdf', textDoc, 'pdf-compress', {
      seconds: 30,
      fields: { 'dash-compress-level': 'medium' },
      expectFile: false,
    }));
    let headings = 'kept';
    if (file) {
      try {
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(file.bytes), verbosity: 0 }).promise;
        const found = [];
        for (let n = 1; n <= pdf.numPages; n++) {
          const text = (await (await pdf.getPage(n)).getTextContent()).items.map((item) => item.str).join(' ');
          found.push(TEXT_DOC.pages.find((heading) => text.includes(heading)) ?? '-');
        }
        headings = JSON.stringify(found) === JSON.stringify(TEXT_DOC.pages) ? 'read' : JSON.stringify(found);
      } catch (error) {
        headings = String(error);
      }
    }
    check(
      'a PDF the browser printed: either kept, or smaller with its three pages still read',
      (state.text === 'Already small: kept' && headings === 'kept') ||
        (/→/.test(state.text ?? '') && file?.bytes.length < textDoc.length && headings === 'read'),
      `${JSON.stringify(state)} ${describe(file)} ${headings}`
    );

    const plain = await withText();
    ({ state, file } = await dashConvert('plain.pdf', 'application/pdf', Buffer.from(await plain.doc.save()), 'pdf-compress', {
      seconds: 30,
      expectFile: false,
    }));
    check(
      'a PDF that cannot get smaller: says so, keeps the original, writes no file',
      state.text === 'Already small: kept' && /plain\.pdf .* could not be made smaller/.test(state.why ?? '') && !file,
      JSON.stringify(state)
    );
  });

  // ---- pdf-lib putting pages in, read back with pdf.js: which page is where, and how wide
  await group('insert', '12. Insert pages into a PDF (dashboard)', async () => {
    const shown = await dash.evaluate(`(() => {
      const select = document.getElementById("dash-target-format");
      select.value = "pdf-insert";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      const display = (id) => getComputedStyle(document.getElementById(id)).display;
      const what = document.getElementById("dash-insert-what");
      const place = document.getElementById("dash-insert-place");
      const before = [display("dash-insert-group"), display("dash-insert-blank-group"), display("dash-insert-pdf-group")];
      what.value = "pdf";
      what.dispatchEvent(new Event("change", { bubbles: true }));
      place.value = "end";
      place.dispatchEvent(new Event("change", { bubbles: true }));
      const after = [display("dash-insert-blank-group"), display("dash-insert-pdf-group"), display("dash-insert-page-group")];
      what.value = "blank";
      what.dispatchEvent(new Event("change", { bubbles: true }));
      place.value = "before";
      place.dispatchEvent(new Event("change", { bubbles: true }));
      return [...before, ...after].join(",");
    })()`);
    check(
      'the insert fields show for "Insert pages", the other PDF and the page number on demand',
      shown === 'flex,flex,none,none,flex,none',
      shown
    );

    // Each page as its heading (or "blank") and its width, as pdf.js reads them.
    async function pagesOf(file) {
      try {
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(file.bytes), verbosity: 0 }).promise;
        const pages = [];
        for (let n = 1; n <= pdf.numPages; n++) {
          const page = await pdf.getPage(n);
          const items = (await page.getTextContent()).items.map((item) => item.str.trim());
          const heading = items.find((s) => TEXT_DOC.pages.includes(s) || /^Width \d+$/.test(s));
          pages.push(`${heading ?? (items.some(Boolean) ? '?' : 'blank')}@${Math.round(page.getViewport({ scale: 1 }).width)}`);
        }
        return pages;
      } catch (error) {
        return String(error.message);
      }
    }
    const original = await pagesOf({ bytes: textDoc });
    const width = original[0]?.split('@')[1];
    const [alpha, bravo, charlie] = TEXT_DOC.pages.map((heading) => `${heading}@${width}`);

    let { state, file } = await dashConvert('document.pdf', 'application/pdf', textDoc, 'pdf-insert', {
      fields: { 'dash-insert-what': 'blank', 'dash-insert-count': '2', 'dash-insert-place': 'after', 'dash-insert-page': '1' },
    });
    check('two blank pages after page 1: ends as done', state.text === 'Done', JSON.stringify(state));
    let pages = file ? await pagesOf(file) : 'no file';
    check(
      'document_pages_inserted.pdf: Alpha, two blank pages its size, Bravo, Charlie',
      file?.name === 'document_pages_inserted.pdf' &&
        JSON.stringify(pages) === JSON.stringify([alpha, `blank@${width}`, `blank@${width}`, bravo, charlie]),
      `${describe(file)}: ${JSON.stringify(pages)} (original ${JSON.stringify(original)})`
    );

    ({ state, file } = await dashConvert('document.pdf', 'application/pdf', textDoc, 'pdf-insert', {
      seconds: 10,
      fields: { 'dash-insert-what': 'pdf' },
      expectFile: false,
    }));
    const problem = await dash.evaluate(`(() => {
      const error = document.getElementById("dash-insert-error");
      return getComputedStyle(error).display === "none" ? "" : error.textContent;
    })()`);
    check(
      'pages of another PDF with none chosen: says so by the field, writes no file',
      /Choose the PDF/.test(problem) && !file,
      `${JSON.stringify(problem)} ${describe(file)}`
    );

    const locked = await lockedPdf('kit-pass');
    await putFile(dash, 'dash-insert-file', 'locked.pdf', 'application/pdf', locked);
    ({ state, file } = await dashConvert('document.pdf', 'application/pdf', textDoc, 'pdf-insert', {
      seconds: 30,
      fields: { 'dash-insert-what': 'pdf', 'dash-insert-place': 'end' },
      expectFile: false,
    }));
    check(
      'a locked other PDF and no password: says it needs one, names it, writes no file',
      state.text === 'Needs a password' && /locked\.pdf/.test(state.why ?? '') && !file,
      JSON.stringify(state)
    );

    ({ state, file } = await dashConvert('report.pdf', 'application/pdf', textDoc, 'pdf-insert', {
      password: 'kit-pass',
      fields: { 'dash-insert-what': 'pdf', 'dash-insert-pages': '3, 1', 'dash-insert-place': 'after', 'dash-insert-page': '2' },
    }));
    check('report.pdf, pages 3 and 1 of the locked PDF after page 2: ends as done', state.text === 'Done', JSON.stringify(state));
    pages = file ? await pagesOf(file) : 'no file';
    check(
      'Alpha, Bravo, then the other PDF\'s pages 3 and 1 at their own size, then Charlie; no password',
      file?.name === 'report_pages_inserted.pdf' &&
        !file.bytes.includes('/Encrypt') &&
        JSON.stringify(pages) === JSON.stringify([alpha, bravo, 'Width 500@500', 'Width 300@300', charlie]),
      `${describe(file)}: ${JSON.stringify(pages)}`
    );
    await dash.evaluate(`(() => {
      document.getElementById("dash-insert-file").value = "";
      document.getElementById("dash-insert-what").value = "blank";
      document.getElementById("dash-insert-pages").value = "";
    })()`);
  });

  await group('sign', '13. Sign a PDF (dashboard)', async () => {
    // Three pages: upright, turned a quarter, upright. The signature goes on the first two.
    const doc = await PDFDocument.create();
    doc.addPage([600, 800]);
    doc.addPage([600, 800]).setRotation(degrees(90));
    doc.addPage([600, 800]);
    const contract = Buffer.from(await doc.save());

    const rectOf = async (selector) =>
      JSON.parse(
        await dash.evaluate(`(() => {
          const element = document.querySelector(${JSON.stringify(selector)});
          element.scrollIntoView({ block: "center" });
          return JSON.stringify(element.getBoundingClientRect());
        })()`)
      );
    const mouse = (type, { x, y }) =>
      browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, dash.sessionId);
    const drag = async (points) => {
      await mouse('mouseMoved', points[0]);
      await mouse('mousePressed', points[0]);
      for (const point of points.slice(1)) await mouse('mouseMoved', point);
      await mouse('mouseReleased', points.at(-1));
    };
    /** The signature boxes on the page shown, as shares of the page (from its top left). */
    const boxesShown = async () =>
      JSON.parse(
        await dash.evaluate(`(() => {
          const frame = document.getElementById("sign-frame").getBoundingClientRect();
          return JSON.stringify([...document.querySelectorAll(".sign-box")].map((box) => {
            const r = box.getBoundingClientRect();
            return { x: (r.left - frame.left) / frame.width, y: (r.top - frame.top) / frame.height,
                     width: r.width / frame.width, height: r.height / frame.height };
          }));
        })()`)
      );
    const centre = (box) => [box.x + box.width / 2, box.y + box.height / 2];
    const close = (a, b, within = 0.01) => a.every((value, i) => Math.abs(value - b[i]) <= within);
    const round = (values) => values.map((value) => value.toFixed(3)).join(', ');

    await dash.evaluate(`document.querySelector('.menu-item[data-tab="sign"]').click()`);
    await putFile(dash, 'sign-file-input', 'contract.pdf', 'application/pdf', contract);
    const pageShown = (number) =>
      poll(
        dash,
        `{ page: document.getElementById("sign-frame").dataset.page,
           label: document.getElementById("sign-page-label").textContent,
           shown: !document.getElementById("sign-frame").hidden }`,
        (s) => s.shown && s.page === String(number),
        20
      );
    let state = await pageShown(1);
    check('the PDF opens on its first page, numbered 1 of 3', !state.timedOut && state.label === 'Page 1 of 3', JSON.stringify(state));

    // A zigzag drawn on the pad with the real mouse.
    const pad = await rectOf('#sign-pad');
    const onPad = (x, y) => ({ x: pad.left + x * pad.width, y: pad.top + y * pad.height });
    await drag([onPad(0.15, 0.6), onPad(0.3, 0.3), onPad(0.45, 0.7), onPad(0.6, 0.3), onPad(0.85, 0.55)]);
    state = await poll(
      dash,
      `{ src: (document.getElementById("sign-preview").getAttribute("src") || "").slice(0, 22),
         wide: document.getElementById("sign-preview").naturalWidth,
         high: document.getElementById("sign-preview").naturalHeight }`,
      (s) => s.src === 'data:image/png;base64,' && s.wide > 0,
      10
    );
    // The line runs across 70% of a 1200 x 400 pad and 40% of its height: trimmed, it is much
    // wider than tall, and far smaller than the pad.
    check(
      'drawing makes the signature, a PNG cut to the ink',
      !state.timedOut && state.wide < 1000 && state.high < 260 && state.wide > 2 * state.high,
      JSON.stringify(state)
    );

    // A click on the page puts the signature there, centred on the click.
    let frame = await rectOf('#sign-frame');
    let at = (x, y) => ({ x: frame.left + x * frame.width, y: frame.top + y * frame.height });
    await drag([at(0.3, 0.75)]);
    let [box] = await boxesShown();
    check('a click on page 1 at (30%, 75%) puts the signature centred there', Boolean(box) && close(centre(box), [0.3, 0.75]), JSON.stringify(box));

    // Dragged 10% right and 10% up, then made wider by its corner.
    await drag([at(...centre(box)), at(0.35, 0.7), at(0.4, 0.65)]);
    [box] = await boxesShown();
    check('dragging it moves it to (40%, 65%)', close(centre(box), [0.4, 0.65]), round(centre(box)));
    const before = box;
    await drag([at(box.x + box.width, box.y + box.height), at(box.x + box.width + 0.05, box.y + box.height)]);
    [box] = await boxesShown();
    check(
      'dragging its corner makes it 5% of the page wider, its top-left corner staying',
      close([box.x, box.y, box.width], [before.x, before.y, before.width + 0.05], 0.012) &&
        Math.abs(box.height / box.width - before.height / before.width) < 0.02,
      `${round([before.x, before.y, before.width])} -> ${round([box.x, box.y, box.width])}`
    );
    const onFirst = box;

    // Page 2 is turned: clicked at (75%, 25%) as it is seen.
    await dash.evaluate(`document.getElementById("sign-next-btn").click()`);
    state = await pageShown(2);
    frame = await rectOf('#sign-frame');
    at = (x, y) => ({ x: frame.left + x * frame.width, y: frame.top + y * frame.height });
    check('page 2 shows turned, wider than tall', !state.timedOut && frame.width > frame.height, JSON.stringify({ ...state, frame }));
    await drag([at(0.75, 0.25)]);
    const [onSecond] = await boxesShown();
    check('a click on page 2 at (75%, 25%) puts the signature centred there', Boolean(onSecond) && close(centre(onSecond), [0.75, 0.25]), JSON.stringify(onSecond));
    const placed = await dash.evaluate(`document.getElementById("sign-placed").textContent`);
    check('the list says pages 1 and 2, two signatures', placed === 'On page 1, 2 (2 in all)', placed);

    // Remembered: kept in the browser's storage, shown again by a new dashboard; forgotten on demand.
    await dash.evaluate(`(() => {
      const box = document.getElementById("sign-remember");
      box.checked = true;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    const saved = async (page) => page.evaluate(`chrome.storage.local.get("savedSignature").then((s) => (s.savedSignature || "").slice(0, 22))`);
    let kept = '';
    for (let i = 0; i < 20 && !kept; i++) {
      kept = await saved(dash);
      if (!kept) await sleep(250);
    }
    const again = await newPage(browser, `${base}/${manifest.options_page}`);
    const shownAgain = await poll(
      again,
      `{ src: (document.getElementById("sign-preview").getAttribute("src") || "").slice(0, 22),
         remember: document.getElementById("sign-remember").checked,
         forget: !document.getElementById("sign-forget-btn").hidden }`,
      (s) => s.src && s.remember && s.forget,
      10
    );
    check(
      'a remembered signature is stored, and a new dashboard starts with it',
      kept === 'data:image/png;base64,' && !shownAgain.timedOut,
      JSON.stringify({ kept, shownAgain })
    );
    await again.evaluate(`document.getElementById("sign-forget-btn").click()`);
    let gone = 'still there';
    for (let i = 0; i < 20 && gone; i++) {
      gone = await saved(again);
      if (gone) await sleep(250);
    }
    const after = JSON.parse(await again.evaluate(`JSON.stringify({ remember: document.getElementById("sign-remember").checked, forget: !document.getElementById("sign-forget-btn").hidden })`));
    check('Forget removes it from storage and unticks the box', gone === '' && !after.remember && !after.forget, JSON.stringify({ gone, after }));
    await again.close();
    await dash.front();

    // Saved: read back with pdf.js, the picture is where it was put on pages 1 and 2, not on 3.
    await dash.evaluate(`document.getElementById("run-sign-btn").click()`);
    state = await poll(dash, `{ status: document.getElementById("sign-status").textContent }`, (s) => /^(✅|❌)/.test(s.status), 30);
    const file = await nextDownload(state.timedOut ? 1 : 30);
    check('signing ends with the file saved', /^✅/.test(state.status ?? ''), JSON.stringify(state));
    let pictures = 'no file';
    if (file) {
      const multiply = (m, n) => [
        m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
        m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
        m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]
      ];
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(file.bytes), verbosity: 0 }).promise;
      pictures = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const view = page.getViewport({ scale: 1 });
        const { fnArray, argsArray } = await page.getOperatorList();
        let ctm = [1, 0, 0, 1, 0, 0];
        const stack = [];
        const boxes = [];
        fnArray.forEach((fn, i) => {
          if (fn === pdfjsLib.OPS.save) stack.push(ctm);
          else if (fn === pdfjsLib.OPS.restore) ctm = stack.pop() ?? ctm;
          else if (fn === pdfjsLib.OPS.transform) ctm = multiply(ctm, argsArray[i]);
          else if (fn === pdfjsLib.OPS.paintImageXObject) {
            const m = multiply(view.transform, ctm);
            const xs = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => (m[0] * u + m[2] * v + m[4]) / view.width);
            const ys = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => (m[1] * u + m[3] * v + m[5]) / view.height);
            boxes.push({ x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) });
          }
        });
        pictures.push(boxes);
      }
    }
    const matches = (found, shown) =>
      Boolean(found && shown) && close([found.x, found.y, found.width, found.height], [shown.x, shown.y, shown.width, shown.height]);
    check(
      'contract_signed.pdf: the signature on pages 1 and 2 exactly where it was shown, none on page 3, see-through',
      file?.name === 'contract_signed.pdf' &&
        Array.isArray(pictures) &&
        pictures.map((boxes) => boxes.length).join() === '1,1,0' &&
        matches(pictures[0][0], onFirst) &&
        matches(pictures[1][0], onSecond) &&
        file.bytes.includes('/SMask'),
      `${describe(file)}: ${JSON.stringify(pictures)} shown ${JSON.stringify([onFirst, onSecond])}`
    );

    // A picture of a signature on white paper: the paper goes, the bar of ink is what is left.
    const scanned = await picture(dash, 400, 200, 'ctx.fillRect(50, 80, 300, 40);');
    await dash.evaluate(`(() => {
      const source = document.getElementById("sign-source");
      source.value = "picture";
      source.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await putFile(dash, 'sign-picture-input', 'signature.png', 'image/png', scanned);
    state = await poll(
      dash,
      `{ wide: document.getElementById("sign-preview").naturalWidth, high: document.getElementById("sign-preview").naturalHeight }`,
      (s) => s.wide < 400,
      10
    );
    check('a picture on white paper is cut to its ink (300 x 40 and a little room)', Math.abs(state.wide - 304) <= 2 && Math.abs(state.high - 44) <= 2, JSON.stringify(state));

    // The signature on page 2, copied to the same place on every page.
    await dash.evaluate(`document.getElementById("sign-every-page-btn").click()`);
    state = await poll(dash, `{ placed: document.getElementById("sign-placed").textContent }`, (s) => s.placed === 'On page 1, 2, 3 (3 in all)', 10);
    check('"Same place on every page" puts it on all three pages', !state.timedOut, JSON.stringify(state));
  });

  await group('compare', '14. Compare two PDFs (dashboard)', async () => {
    // Two versions of a three-page PDF: one word swapped on page 2 ("brown" -> "red"), page 3 of
    // the later one on A4 instead of 600 x 800 with its text as far from the top. The later one is
    // locked with a password.
    const version = async ({ word, lastPage, password }) => {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const pages = [
        ['Offline kit comparison, page one.', 'Nothing changes on this page.'],
        [`The quick ${word} fox jumps over the lazy dog.`, 'The second line stays the same.'],
        ['Page three is set on another paper size.', 'Its words are the same.'],
      ];
      pages.forEach((lines, i) => {
        const [width, height] = i === 2 ? lastPage : [600, 800];
        const page = doc.addPage([width, height]);
        lines.forEach((line, j) => page.drawText(line, { x: 50, y: height - 100 - j * 30, size: 18, font }));
      });
      if (password) doc.encrypt({ userPassword: password, ownerPassword: 'offline-kit-owner' });
      return Buffer.from(await doc.save());
    };
    const draft = await version({ word: 'brown', lastPage: [600, 800] });
    const final = await version({ word: 'red', lastPage: [595, 842], password: 'kit-pass' });

    const shown = () =>
      dash.evaluate(`JSON.stringify({
        state: document.getElementById("compare-results").dataset.state,
        page: document.getElementById("compare-results").dataset.page,
        status: document.getElementById("compare-status").textContent,
        summary: document.getElementById("compare-summary").textContent,
        pageLabel: document.getElementById("compare-page-label").textContent,
        changeLabel: document.getElementById("compare-change-label").textContent,
        pageStatus: document.getElementById("compare-page-status").textContent,
        removed: [...document.querySelectorAll("#compare-text-a .compare-removed")].map((n) => n.textContent + (n.classList.contains("current") ? "*" : "")),
        added: [...document.querySelectorAll("#compare-text-b .compare-added")].map((n) => n.textContent + (n.classList.contains("current") ? "*" : "")),
        gaps: document.querySelectorAll("#compare-text-view .compare-gap").length,
        textA: document.getElementById("compare-text-a").textContent
      })`).then(JSON.parse);
    const click = (id) => dash.evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
    const choose = (id, value) =>
      dash.evaluate(`(() => {
        const select = document.getElementById(${JSON.stringify(id)});
        select.value = ${JSON.stringify(value)};
        select.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);

    await dash.evaluate(`document.querySelector('.menu-item[data-tab="compare"]').click()`);
    await putFile(dash, 'compare-file-a', 'draft.pdf', 'application/pdf', draft);
    await putFile(dash, 'compare-file-b', 'final.pdf', 'application/pdf', final);
    await click('run-compare-btn');
    let state = await poll(
      dash,
      `{ status: document.getElementById("compare-status").textContent,
         asks: !document.getElementById("compare-password-b-group").hidden,
         results: !document.getElementById("compare-results").hidden }`,
      (s) => s.asks,
      20
    );
    check(
      'B locked with a password: asks for it by name and shows no results',
      !state.timedOut && /final\.pdf/.test(state.status) && /password/i.test(state.status) && !state.results,
      JSON.stringify(state)
    );

    await dash.evaluate(`document.getElementById("compare-password-b").value = "kit-pass"`);
    await click('run-compare-btn');
    state = await poll(dash, `{ state: document.getElementById("compare-results").dataset.state }`, (s) => s.state === 'done', 30);
    let view = await shown();
    check(
      'the summary: text changed on 1 of 3 pages, one word added and one removed',
      !state.timedOut &&
        view.summary === 'Text changed on 1 of 3 pages. Words added: 1, words removed: 1.' &&
        view.status === '✅ Compared 3 pages.',
      JSON.stringify(view)
    );
    check(
      'it opens on the change: page 2, "brown" struck out in A and "red" put in B, nothing else marked',
      view.page === '1' &&
        view.pageLabel === 'A page 2 ↔ B page 2 (2/3)' &&
        view.changeLabel === 'Change 1 of 1' &&
        JSON.stringify(view.removed) === '["brown*"]' &&
        JSON.stringify(view.added) === '["red*"]' &&
        view.gaps === 0 &&
        view.textA.startsWith('The quick brown fox jumps over the lazy dog.'),
      JSON.stringify(view)
    );

    await click('compare-prev-page-btn');
    view = await shown();
    check(
      'page 1: the same text, nothing marked, no change before it',
      view.page === '0' &&
        view.pageStatus === 'The text of this page is the same in both.' &&
        !view.removed.length &&
        !view.added.length &&
        (await dash.evaluate(`document.getElementById("compare-prev-change-btn").disabled`)),
      JSON.stringify(view)
    );
    await click('compare-next-change-btn');
    view = await shown();
    check('"Next change" goes back to page 2 and marks the change', view.page === '1' && view.removed[0] === 'brown*', JSON.stringify(view));

    /** The picture shown: its mode, how many pixels differ, and the red pixels' box in points from the top left. */
    const picture = async () => {
      await poll(dash, `{ state: document.getElementById("compare-picture").dataset.state }`, (s) => s.state !== 'drawing', 20);
      return JSON.parse(
        await dash.evaluate(`(() => {
          const canvas = document.getElementById("compare-canvas");
          const { data, width, height } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
          let red = 0, top = height, bottom = -1, left = width, right = -1;
          for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            if (data[i] === 220 && data[i + 1] === 38 && data[i + 2] === 38) {
              red++; top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); right = Math.max(right, x);
            }
          }
          return JSON.stringify({
            state: document.getElementById("compare-picture").dataset.state,
            changed: Number(document.getElementById("compare-picture").dataset.changed),
            mode: canvas.dataset.mode, width, height, red,
            box: red ? [left, top, right, bottom] : null,
            note: document.getElementById("compare-visual-note").textContent
          });
        })()`)
      );
    };
    await choose('compare-view', 'visual');
    let seen = await picture();
    // 600 x 800 points drawn 1000 x 1300 at most: 1.625 pixels a point. "brown" is at about
    // 50 + 18 * 0.55 * 10 points from the left, 100 points from the top.
    const scale = seen.width / 600;
    const inPoints = seen.box?.map((value) => Math.round(value / scale));
    check(
      'pictures of page 2: only the swapped word differs, tinted red where "brown" was',
      seen.state === 'drawn' &&
        seen.mode === 'diff' &&
        seen.changed > 0 &&
        seen.red === seen.changed &&
        seen.changed / (seen.width * seen.height) < 0.01 &&
        Boolean(inPoints) && inPoints[0] >= 125 && inPoints[2] <= 500 && inPoints[1] >= 80 && inPoints[3] <= 110,
      JSON.stringify({ ...seen, inPoints })
    );
    await choose('compare-mode', 'b');
    seen = await picture();
    check('the picture switches to PDF B, with no red', seen.mode === 'b' && seen.red === 0, JSON.stringify(seen));
    await choose('compare-mode', 'diff');
    await click('compare-prev-page-btn');
    seen = await picture();
    check('pictures of page 1: no difference', seen.state === 'drawn' && seen.changed === 0 && seen.red === 0, JSON.stringify(seen));
    await click('compare-next-page-btn');
    await click('compare-next-page-btn');
    seen = await picture();
    check(
      'page 3 on another paper size: said so, lined up at the top left, nothing differs',
      seen.state === 'drawn' &&
        /not the same size \(A 600 × 800, B 595 × 842 points\)/.test(seen.note) &&
        seen.changed === 0,
      JSON.stringify(seen)
    );
    await choose('compare-view', 'text');

    await click('compare-report-btn');
    const file = await nextDownload(20);
    const report = file?.bytes.toString('utf8') ?? '';
    check(
      'the report: draft_vs_final_changes.html lists page 2, "brown" -> "red", and nothing else',
      file?.name === 'draft_vs_final_changes.html' &&
        report.includes('<del>brown</del> &rarr; <ins>red</ins>') &&
        (report.match(/<li>/g) ?? []).length === 1 &&
        report.includes('A page 2 ↔ B page 2') &&
        !/<script|https?:/.test(report),
      `${describe(file)}`
    );

    // Comparing again closes the PDFs opened the first time (pdf.js 6 frees them its own way).
    await click('run-compare-btn');
    state = await poll(
      dash,
      `{ state: document.getElementById("compare-results").dataset.state,
         summary: document.getElementById("compare-summary").textContent }`,
      (s) => s.state === 'done',
      30
    );
    check(
      'comparing again closes the first PDFs and gives the same result',
      !state.timedOut && state.summary === 'Text changed on 1 of 3 pages. Words added: 1, words removed: 1.',
      JSON.stringify(state)
    );
  });

  await group('duplex', '15. Merge a double-sided scan (dashboard)', async () => {
    // Pages that say which side of which sheet they are, as a one-sided scanner gives them.
    async function sidesPdf(labels, password = '') {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      for (const label of labels) doc.addPage([400, 300]).drawText(label, { x: 40, y: 140, size: 28, font });
      if (password) doc.encrypt({ userPassword: password, ownerPassword: 'offline-kit-owner' });
      return Buffer.from(await doc.save());
    }
    async function labelsOf(file) {
      try {
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(file.bytes), verbosity: 0 }).promise;
        const labels = [];
        for (let n = 1; n <= pdf.numPages; n++) {
          const items = (await (await pdf.getPage(n)).getTextContent()).items;
          labels.push(items.map((item) => item.str).join('').trim());
        }
        return labels.join(', ');
      } catch (error) {
        return String(error.message);
      }
    }
    const reading = 'Front 1, Back 1, Front 2, Back 2, Front 3, Back 3';
    const setReversed = (on) =>
      dash.evaluate(`document.getElementById("dash-duplex-reversed").checked = ${on}`);

    const shown = await dash.evaluate(`(() => {
      const select = document.getElementById("dash-target-format");
      select.value = "pdf-duplex";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      const display = (id) => getComputedStyle(document.getElementById(id)).display;
      const backs = document.getElementById("dash-duplex-backs");
      const before = [display("dash-duplex-group"), display("dash-duplex-file-group"),
        document.getElementById("dash-duplex-reversed").checked];
      backs.value = "second-half";
      backs.dispatchEvent(new Event("change", { bubbles: true }));
      const after = display("dash-duplex-file-group");
      backs.value = "file";
      backs.dispatchEvent(new Event("change", { bubbles: true }));
      return [...before, after].join(",");
    })()`);
    check(
      'the duplex fields show, the backs file only for "another PDF", reverse order ticked by default',
      shown === 'flex,flex,true,none',
      shown
    );

    let { state, file } = await dashConvert('fronts.pdf', 'application/pdf', await sidesPdf(['Front 1', 'Front 2', 'Front 3']), 'pdf-duplex', {
      seconds: 10,
      expectFile: false,
    });
    const problem = await dash.evaluate(`(() => {
      const error = document.getElementById("dash-duplex-error");
      return getComputedStyle(error).display === "none" ? "" : error.textContent;
    })()`);
    check(
      'backs in another PDF with none chosen: says so by the field, writes no file',
      /Choose the PDF of the back sides/.test(problem) && !file,
      `${JSON.stringify(problem)} ${describe(file)}`
    );

    // The backs scanned after turning the stack over, last sheet first, and locked.
    await putFile(dash, 'dash-duplex-file', 'backs.pdf', 'application/pdf', await sidesPdf(['Back 3', 'Back 2', 'Back 1'], 'kit-pass'));
    ({ state, file } = await dashConvert('fronts.pdf', 'application/pdf', await sidesPdf(['Front 1', 'Front 2', 'Front 3']), 'pdf-duplex', {
      password: 'kit-pass',
    }));
    check('fronts + reversed locked backs: ends as done', state.text === 'Done', JSON.stringify(state));
    let labels = file ? await labelsOf(file) : 'no file';
    check(
      'fronts_duplex.pdf reads front 1, back 1, front 2...; no password',
      file?.name === 'fronts_duplex.pdf' && !file.bytes.includes('/Encrypt') && labels === reading,
      `${describe(file)}: ${labels}`
    );

    await putFile(dash, 'dash-duplex-file', 'backs.pdf', 'application/pdf', await sidesPdf(['Back 2', 'Back 1']));
    ({ state, file } = await dashConvert('fronts.pdf', 'application/pdf', await sidesPdf(['Front 1', 'Front 2', 'Front 3']), 'pdf-duplex', {
      seconds: 30,
      expectFile: false,
    }));
    check(
      'three fronts and two backs: refused with both counts, writes no file',
      state.text === 'Sides do not pair up' && /have 3 pages and the backs 2/.test(state.why ?? '') && !file,
      JSON.stringify(state)
    );

    // One PDF: every front, then every back in scanning order.
    await setReversed(false);
    ({ state, file } = await dashConvert('scan.pdf', 'application/pdf', await sidesPdf(['Front 1', 'Front 2', 'Front 3', 'Back 1', 'Back 2', 'Back 3']), 'pdf-duplex', {
      fields: { 'dash-duplex-backs': 'second-half' },
    }));
    await setReversed(true);
    labels = file ? await labelsOf(file) : 'no file';
    check(
      'one PDF, backs not reversed: scan_duplex.pdf in reading order',
      state.text === 'Done' && file?.name === 'scan_duplex.pdf' && labels === reading,
      `${JSON.stringify(state)} ${describe(file)}: ${labels}`
    );
    await dash.evaluate(`(() => {
      document.getElementById("dash-duplex-file").value = "";
      document.getElementById("dash-duplex-backs").value = "file";
    })()`);
  });

  await group('form', '16. Fill a PDF form (dashboard)', async () => {
    // A locked two-page form: a name with a tooltip, a tick, a choice of two and a list of cities.
    async function formPdf({ password = '', fields = true } = {}) {
      const doc = await PDFDocument.create();
      const [one, two] = [doc.addPage([600, 800]), doc.addPage([600, 800])];
      if (fields) {
        const form = doc.getForm();
        const name = form.createTextField('applicant.name');
        name.acroField.dict.set(PDFName.of('TU'), PDFString.of('Full name'));
        name.addToPage(one, { x: 40, y: 700, width: 360, height: 28 });
        form.createCheckBox('agree').addToPage(one, { x: 40, y: 640 });
        const size = form.createRadioGroup('size');
        size.addOptionToPage('S', one, { x: 40, y: 580 });
        size.addOptionToPage('L', one, { x: 80, y: 580 });
        const city = form.createDropdown('city');
        city.addOptions(['Hà Nội', 'Huế', 'Sài Gòn']);
        city.addToPage(two, { x: 40, y: 700, width: 200, height: 28 });
      }
      if (password) doc.encrypt({ userPassword: password, ownerPassword: 'offline-kit-owner' });
      return Buffer.from(await doc.save());
    }
    async function pageTexts(file) {
      const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(file.bytes), verbosity: 0 }).promise;
      const texts = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        texts.push((await (await pdf.getPage(n)).getTextContent()).items.map((item) => item.str).join(' ').trim());
      }
      return texts;
    }
    const shown = () =>
      dash.evaluate(`JSON.stringify({
        status: document.getElementById("form-status").textContent,
        fields: [...document.querySelectorAll(".form-tool-field")].map((row) => row.textContent.trim() || row.dataset.name),
        password: !document.getElementById("form-password-group").hidden,
        save: !document.getElementById("run-form-btn").disabled })`).then(JSON.parse);
    const waitFor = (test, seconds = 20) =>
      poll(
        dash,
        `{ status: document.getElementById("form-status").textContent,
           rows: document.querySelectorAll(".form-tool-field").length }`,
        test,
        seconds
      );
    const save = async (flatten) => {
      await dash.evaluate(`(() => {
        document.getElementById("form-flatten").checked = ${flatten};
        document.getElementById("run-form-btn").click();
      })()`);
      const state = await waitFor((s) => /Saved|Could not/.test(s.status), 30);
      return { state, file: await nextDownload(/Saved/.test(state.status) ? 30 : 3) };
    };

    await dash.evaluate(`document.querySelector('.menu-item[data-tab="form"]').click()`);
    await putFile(dash, 'form-file-input', 'application.pdf', 'application/pdf', await formPdf({ password: 'kit-pass' }));
    await waitFor((s) => /locked/.test(s.status));
    let seen = await shown();
    check('a locked form asks for its password, nothing to save yet', seen.password && !seen.save && !seen.fields.length, JSON.stringify(seen));

    await dash.evaluate(`(() => {
      document.getElementById("form-password").value = "kit-pass";
      document.getElementById("form-open-btn").click();
    })()`);
    await waitFor((s) => s.rows > 0);
    seen = await shown();
    check(
      'with the password: 4 fields in page order, the tooltip as the label, the page named',
      seen.status === '4 field(s) to fill in.' && seen.save &&
        JSON.stringify(seen.fields.map((f) => f.split(' ·')[0])) === JSON.stringify(['Full name', 'agree', 'size', 'city']) &&
        seen.fields[3].includes('page 2'),
      JSON.stringify(seen)
    );

    await dash.evaluate(`(() => {
      const input = (name) => document.querySelector('.form-tool-field[data-name="' + name + '"]').querySelector("input, select, textarea");
      input("applicant.name").value = "Nguyễn Văn Ánh";
      input("agree").checked = true;
      input("size").value = "L";
      input("city").value = "Huế";
    })()`);
    let { state, file } = await save(false);
    let bytes = file?.bytes;
    let form = bytes ? (await PDFDocument.load(new Uint8Array(bytes))).getForm() : null;
    const answers = form
      ? [form.getTextField('applicant.name').getText(), form.getCheckBox('agree').isChecked(),
         form.getRadioGroup('size').getSelected(), form.getDropdown('city').getSelected()[0]].join('|')
      : 'no file';
    check(
      'saved still fillable: application_filled.pdf with every answer, no password',
      /^application_filled( \(\d+\))?\.pdf$/.test(file?.name ?? '') && !bytes.includes('/Encrypt') &&
        answers === 'Nguyễn Văn Ánh|true|L|Huế' && /4 field\(s\) filled in\.$/.test(state.status),
      `${describe(file)}: ${answers} ${JSON.stringify(state)}`
    );

    ({ state, file } = await save(true));
    const texts = file ? await pageTexts(file) : [];
    form = file ? (await PDFDocument.load(new Uint8Array(file.bytes))).getForm() : null;
    check(
      'flattened: no field left, the Vietnamese answers written on their pages',
      Boolean(file) && form.getFields().length === 0 && texts[0]?.includes('Nguyễn Văn Ánh') && texts[1]?.includes('Huế') &&
        /flattened\.$/.test(state.status),
      `${describe(file)}: ${JSON.stringify(texts)} ${JSON.stringify(state)}`
    );

    // Forms without tooltips show the fields' full names, often long and without a space
    // (topmostSubform[0].Page1[0].Address_ReadOrder[0].f1_07[0]): they wrap inside their row.
    const long = await PDFDocument.create();
    const longPage = long.addPage([600, 800]);
    for (let i = 0; i < 4; i++) {
      long.getForm()
        .createTextField(`topmostSubform[0].Page1[0].Address_ReadOrder[0].SomeVeryLongSection[0].f1_0${i}[0]`)
        .addToPage(longPage, { x: 40, y: 700 - i * 40, width: 300, height: 24 });
    }
    await putFile(dash, 'form-file-input', 'long-names.pdf', 'application/pdf', Buffer.from(await long.save()));
    await waitFor((s) => s.rows === 4 && /long|4 field/.test(s.status));
    const overflow = JSON.parse(await dash.evaluate(`JSON.stringify({
      page: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth,
      rows: [...document.querySelectorAll(".form-tool-field")].filter((row) => {
        const box = row.parentElement.getBoundingClientRect();
        return row.scrollWidth > row.clientWidth + 1 || row.getBoundingClientRect().right > box.right + 1;
      }).length })`));
    check(
      'long field names without spaces wrap inside their rows, the page does not scroll sideways',
      overflow.page <= 0 && overflow.rows === 0,
      JSON.stringify(overflow)
    );

    await putFile(dash, 'form-file-input', 'plain.pdf', 'application/pdf', await formPdf({ fields: false }));
    await waitFor((s) => /no form fields/.test(s.status));
    seen = await shown();
    check('a PDF without a form says so, nothing to save', !seen.save && !seen.fields.length, JSON.stringify(seen));
  });

  await group('scale', '17. Scale the pages to a paper size (dashboard)', async () => {
    // A locked PDF of a portrait page, a page turned a quarter (seen portrait) and a small
    // landscape page, each with a line of text that reads upright as the page is seen.
    async function mixedPdf(password = '') {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const pages = [
        { size: [700, 1000], text: 'Tall page', rotate: 0, at: [30, 30] },
        // Turned a quarter clockwise: written a quarter the other way, near the seen bottom left.
        { size: [500, 300], text: 'Turned page', rotate: 90, at: [470, 30] },
        { size: [300, 200], text: 'Small landscape', rotate: 0, at: [30, 30] },
      ];
      for (const { size, text, rotate, at } of pages) {
        const page = doc.addPage(size);
        page.drawText(text, { x: at[0], y: at[1], size: 16, font, rotate: degrees(rotate) });
        page.setRotation(degrees(rotate));
      }
      if (password) doc.encrypt({ userPassword: password, ownerPassword: 'offline-kit-owner' });
      return Buffer.from(await doc.save());
    }
    // Each page as pdf.js shows it: its size, its turn, its text and whether that reads upright.
    async function pagesOf(file) {
      try {
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(file.bytes), verbosity: 0 }).promise;
        const pages = [];
        for (let n = 1; n <= pdf.numPages; n++) {
          const page = await pdf.getPage(n);
          const view = page.getViewport({ scale: 1 });
          const items = (await page.getTextContent()).items.filter((item) => item.str.trim());
          const upright = items.every((item) => {
            const [a, b] = pdfjsLib.Util.transform(view.transform, item.transform);
            return a > 0 && Math.abs(b) < 1e-6;
          });
          const text = items.map((item) => item.str).join(' ');
          pages.push(`${Math.round(view.width)}x${Math.round(view.height)} r${page.rotate} ${text}${upright ? '' : ' (not upright)'}`);
        }
        return pages.join(', ');
      } catch (error) {
        return String(error.message);
      }
    }

    const shown = await dash.evaluate(`(() => {
      const select = document.getElementById("dash-target-format");
      select.value = "pdf-scale";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      const display = (id) => getComputedStyle(document.getElementById(id)).display;
      return [display("dash-scale-group"), document.getElementById("dash-scale-size").value,
        document.getElementById("dash-scale-orientation").value].join(",");
    })()`);
    check('the paper fields show, A4 and "the way each page is" chosen by default', shown === 'flex,A4,auto', shown);

    let { state, file } = await dashConvert('kit.pdf', 'application/pdf', await mixedPdf('kit-pass'), 'pdf-scale', {
      password: 'kit-pass',
    });
    check('locked PDF on A4, each page its own way: ends as done', state.text === 'Done', JSON.stringify(state));
    let pages = file ? await pagesOf(file) : 'no file';
    check(
      'kit_A4.pdf: two portrait A4 pages and a landscape one, unturned, text upright; no password',
      file?.name === 'kit_A4.pdf' && !file.bytes.includes('/Encrypt') &&
        pages === '595x842 r0 Tall page, 595x842 r0 Turned page, 842x595 r0 Small landscape',
      `${describe(file)}: ${pages}`
    );

    ({ state, file } = await dashConvert('kit.pdf', 'application/pdf', await mixedPdf(), 'pdf-scale', {
      fields: { 'dash-scale-size': 'Letter', 'dash-scale-orientation': 'landscape' },
    }));
    pages = file ? await pagesOf(file) : 'no file';
    check(
      'Letter, landscape for every page: kit_Letter.pdf, every page 792x612',
      state.text === 'Done' && file?.name === 'kit_Letter.pdf' &&
        pages === '792x612 r0 Tall page, 792x612 r0 Turned page, 792x612 r0 Small landscape',
      `${JSON.stringify(state)} ${describe(file)}: ${pages}`
    );
    await dash.evaluate(`(() => {
      document.getElementById("dash-scale-size").value = "A4";
      document.getElementById("dash-scale-orientation").value = "auto";
    })()`);
  });

  // ---- where everything went
  say('\nRequests seen, by where they went:');
  const where = (url) =>
    url.startsWith('chrome-extension://')
      ? 'the package itself'
      : /^(blob|data):/.test(url)
        ? url.split(':')[0] + ':'
        : new URL(url).origin;
  const tally = new Map();
  for (const { url } of requests) tally.set(where(url), (tally.get(where(url)) ?? 0) + 1);
  for (const [place, count] of tally) say(`  ${String(count).padStart(4)}  ${place}`);
  const outside = requests.filter(
    ({ url }) => !/^(chrome-extension|blob|data|about|chrome):/.test(url)
  );
  check(
    'no request left the package',
    outside.length === 0,
    outside.map((r) => `${r.from} -> ${r.url}`).join('; ')
  );
} catch (error) {
  check('the kit itself ran', false, error.stack ?? String(error));
} finally {
  await browser?.close();
  await sleep(500);
}

say(
  `\nErrors and warnings the pages printed:${consoleLog.some((l) => !l.startsWith('---')) ? '' : ' none'}`
);
for (const line of consoleLog) say('  ' + line);
writeFileSync(join(work, 'console.log'), consoleLog.join('\n'));
if (failures.length) {
  say(
    `\nFAILED ${failures.length} of ${failures.length + passed} checks:\n  - ${failures.join('\n  - ')}`
  );
  say(`work folder kept for a look: ${work}`);
} else {
  say(`\nPASSED all ${passed} checks`);
  if (!options.work) rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
process.exit(failures.length ? 1 : 0);
