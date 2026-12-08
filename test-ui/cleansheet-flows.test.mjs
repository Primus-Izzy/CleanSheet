// Browser test of the CleanSheet sidebar and Settings dialog with a messy contact list: analysis,
// quick fixes with their confirmation card, cancelling, a custom rule with a column picker,
// templates, history and undo. The generic ui.test.mjs only clicks buttons on sample data.
//
// Requires Playwright with Chromium: npx playwright install chromium
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createAddonRuntime } from '../tools/gas-mock/index.mjs';
import { loadPlaywright } from '../tools/ui-harness.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const pw = loadPlaywright();
const midnightNY = (y, m, d) => new Date(Date.UTC(y, m - 1, d, 5));
const isDate = value => Object.prototype.toString.call(value) === '[object Date]';

const CONTACTS = () => [
  ['Name', 'Email', 'Phone', 'Joined', 'Amount', 'Zip', 'Category', 'Total'],
  ['  alice JOHNSON ', 'Alice@Example.com ', '555-123-4567', midnightNY(2024, 1, 15), "'1,250.50", "'02134", 'sales', '=E2*2'],
  ['Bob Smith', 'bob@example.com', '(555) 987 6543', "'2024-02-03", 980, "'10001", 'Sales', '=E3*2'],
  ['', '', '', '', '', '', '', ''],
  ['Carol  White', 'carol@example.com', 5551112222, 'March 8, 2024', ' 450 ', "'94105", 'SALES', '=E5*2'],
  ['bob smith', 'BOB@example.com', '(555) 987 6543', "'2024-02-03", "'980", "'10001", 'Sales', '=E6*2'],
  ['  <b>Zed</b> ', 'zed@example.com', '555 444 3333', "'2024-04-01", "'75", "'02139", 'support', '=E7*2'],
];

async function openUi(browser, rt, ui, viewport = { width: 300, height: 1400 }) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  const host = [];
  page.on('pageerror', e => errors.push(`page error: ${e.message}`));
  page.on('console', m => m.type() === 'error' && errors.push(`console.error: ${m.text()}`));
  page.on('dialog', d => {
    errors.push(`unexpected browser dialog: ${d.message()}`);
    d.dismiss();
  });
  let inflight = 0;
  await page.exposeBinding('__gasCall', async (_source, name, argsJson) => {
    inflight++;
    try {
      const value = rt.callFromClient(name, ...JSON.parse(argsJson));
      for (const p of rt.state.clientProblems.splice(0)) errors.push(`unsendable: ${p.problems.join('; ')}`);
      return JSON.stringify({ ok: true, value: value === undefined ? null : value });
    } catch (e) {
      if (/TypeError|ReferenceError|is not a function|is not defined/.test(`${e.name} ${e.message}`)) errors.push(`server bug: ${name}: ${e.message}`);
      return JSON.stringify({ ok: false, error: e.message });
    } finally {
      inflight--;
    }
  });
  await page.exposeBinding('__gasHost', async (_source, action) => {
    host.push(action);
  });
  const names = JSON.stringify(rt.functionNames().filter(n => !n.endsWith('_')));
  const bridge = `<script>(function () {
    function runner(onOk, onFail) {
      var r = { withSuccessHandler: function (f) { return runner(f, onFail); }, withFailureHandler: function (f) { return runner(onOk, f); } };
      ${names}.forEach(function (n) {
        r[n] = function () {
          window.__gasCall(n, JSON.stringify([].slice.call(arguments))).then(function (raw) {
            var res = JSON.parse(raw);
            setTimeout(function () { if (res.ok) { if (onOk) onOk(res.value); } else if (onFail) { onFail(new Error(res.error)); } }, 0);
          });
        };
      });
      return r;
    }
    window.google = { script: { run: runner(null, null), host: { close: function () { window.__gasHost('close'); } } } };
  })();</script>`;
  await page.setContent(ui.html.replace(/<head[^>]*>/i, m => m + bridge), { waitUntil: 'load' });
  const settle = async () => {
    await page.waitForTimeout(150);
    for (let i = 0; i < 100 && inflight > 0; i++) await page.waitForTimeout(50);
    await page.waitForTimeout(200);
  };
  await settle();
  return { page, errors, host, settle };
}

test('the sidebar analyzes, cleans with confirmation, applies a custom rule, uses templates and undoes', { skip: !pw && 'playwright is not installed', timeout: 180000 }, async () => {
  const rt = createAddonRuntime(SRC, { spreadsheet: { name: 'Contacts list', sheets: { Contacts: CONTACTS() } } });
  rt.call('showSidebar');
  const browser = await pw.chromium.launch();
  try {
    const { page, errors, settle } = await openUi(browser, rt, rt.lastUi());
    const status = () => page.textContent('#status');
    const col = index => rt.values('Contacts').map(row => row[index]);
    const confirmCard = () => page.isVisible('#confirm');

    // Analysis on load
    assert.equal(await page.textContent('#sheet-label'), 'Sheet: Contacts');
    assert.equal(await page.textContent('#stat-rows'), '6');
    const issues = await page.textContent('#issue-grid');
    assert.match(issues, /Duplicate rows1/);
    assert.match(issues, /Numbers as text4/);
    assert.match(issues, /Dates as text4/);
    assert.match(await page.textContent('#columns-table'), /F · ZipCodes \(leading zeros\)/);
    assert.equal(await page.isChecked('#has-headers'), true);

    // Quick fix: trim whitespace, after a confirmation that shows examples (escaped)
    await page.click('[data-quick="whitespace"]');
    await settle();
    assert.equal(await confirmCard(), true);
    assert.match(await page.textContent('#confirm-text'), /This will change 5 cells in "Contacts"\. A backup copy is saved first/);
    assert.match(await page.textContent('#confirm-details'), /A2/);
    await page.click('#confirm-ok');
    await settle();
    assert.match(await status(), /Changed 5 cells in "Contacts"\. A backup was saved/);
    assert.deepEqual(col(0).slice(1), ['alice JOHNSON', 'Bob Smith', '', 'Carol White', 'bob smith', '<b>Zed</b>']);
    assert.deepEqual(col(5).slice(1), ['02134', '10001', '', '94105', '10001', '02139'], 'ZIP codes keep their zeros');
    assert.equal(rt.formulas('Contacts').length, 5, 'formulas are untouched');
    assert.match(await page.textContent('#issue-grid'), /Extra spaces0/, 'the analysis refreshes');

    // Quick fix: numbers and dates stored as text
    await page.click('[data-quick="formats"]');
    await settle();
    await page.click('#confirm-ok');
    await settle();
    assert.deepEqual(col(4).slice(1), [1250.5, 980, '', 450, 980, 75]);
    assert.ok(col(3).slice(1).filter(v => v !== '').every(isDate), 'every Joined value is a real date');
    assert.equal(rt.values('Contacts')[1][7], 2501, 'formulas now compute');

    // Quick fix: duplicates, cancelled first
    await page.click('[data-quick="duplicates"]');
    await settle();
    assert.match(await page.textContent('#confirm-details'), /Row 6.*duplicate of row 3/s);
    await page.click('#confirm-cancel');
    assert.equal(await confirmCard(), false);
    assert.equal(await status(), 'Cancelled. Nothing was changed.');
    assert.equal(rt.values('Contacts').length, 7);
    await page.click('[data-quick="duplicates"]');
    await settle();
    await page.click('#confirm-ok');
    await settle();
    assert.match(await status(), /Removed 1 row in "Contacts"/);
    assert.equal(rt.values('Contacts').length, 6);

    // Clean tab: custom rule on one column
    await page.click('.tab[data-tab="clean"]');
    assert.match(await page.textContent('#rules'), /No rules yet/);
    await page.click('#add-rule-btn');
    await page.selectOption('[data-rule] select[data-field="type"]', 'convertCase');
    await page.selectOption('[data-rule] select[data-field="config.caseType"]', 'upper');
    await page.click('[data-rule] details.columns summary');
    await page.check('[data-rule] input[data-column="Category"]');
    assert.equal(await page.textContent('[data-rule] details.columns summary'), 'Columns: Category');
    await page.click('#preview-btn');
    await settle();
    assert.match(await page.textContent('#preview'), /This will change 3 cells in "Contacts"\./);
    assert.match(await page.textContent('#preview'), /G2salesSALES/);
    await page.click('#apply-btn');
    await settle();
    await page.click('#confirm-ok');
    await settle();
    assert.deepEqual(col(6).slice(1), ['SALES', 'SALES', '', 'SALES', 'SUPPORT']);
    assert.equal(rt.values('Contacts')[1][0], 'alice JOHNSON', 'other columns are untouched');

    // Templates: load a built-in one, save the current rules, delete them again
    await page.click('.tab[data-tab="templates"]');
    await settle();
    assert.match(await page.textContent('#builtin-templates'), /Contact List Cleanup/);
    await page.click('#builtin-templates .template:has-text("Contact List Cleanup") [data-action="use-template"]');
    await settle();
    assert.equal(await page.isVisible('#tab-clean'), true, 'switches to the Clean tab');
    assert.equal(await page.locator('#rules .rule-card').count(), 3);
    assert.match(await status(), /Loaded "Contact List Cleanup"/);
    await page.click('.tab[data-tab="templates"]');
    await settle();
    await page.fill('#template-name', 'CRM <b>export</b>');
    await page.fill('#template-description', 'Weekly tidy-up');
    await page.click('#save-template-btn');
    await settle();
    assert.match(await status(), /Template "CRM <b>export<\/b>" saved\./);
    assert.match(await page.textContent('#saved-templates'), /CRM <b>export<\/b>/);
    assert.equal(await page.locator('#saved-templates b').count(), 0, 'template names are escaped');
    await page.click('#saved-templates [data-action="delete-template"]');
    assert.match(await page.textContent('#confirm-text'), /Delete the template "CRM <b>export<\/b>"\?/);
    await page.click('#confirm-ok');
    await settle();
    assert.match(await page.textContent('#saved-templates'), /No saved templates yet/);

    // History and undo
    await page.click('.tab[data-tab="history"]');
    await settle();
    assert.equal(await page.locator('#history-list .log').count(), 4);
    assert.match(await page.textContent('#undo-text'), /Last change: "Convert case" on "Contacts"/);
    await page.click('#undo-btn');
    assert.match(await page.textContent('#confirm-text'), /Restore "Contacts" to how it was before "Convert case"/);
    await page.click('#confirm-ok');
    await settle();
    assert.match(await status(), /Restored "Contacts"/);
    assert.deepEqual(col(6).slice(1), ['sales', 'Sales', '', 'SALES', 'support']);
    assert.equal(await page.locator('#history-list .log').count(), 5, 'the undo is in the history');
    assert.match(await page.textContent('#undo-text'), /Last change: "Remove duplicate rows"/);

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test('the Settings dialog saves settings that the sidebar then follows', { skip: !pw && 'playwright is not installed', timeout: 120000 }, async () => {
  const rt = createAddonRuntime(SRC, { spreadsheet: { name: 'Contacts list', sheets: { Contacts: CONTACTS() } } });
  rt.call('showSettings');
  const browser = await pw.chromium.launch();
  try {
    const dialog = await openUi(browser, rt, rt.lastUi(), { width: 460, height: 500 });
    assert.equal(await dialog.page.isChecked('#autoBackup'), true);
    assert.equal(await dialog.page.inputValue('#backupsToKeep'), '3');
    await dialog.page.fill('#backupsToKeep', '11');
    await dialog.page.click('#save-btn');
    await dialog.settle();
    assert.equal(dialog.host.length, 0, 'an invalid number keeps the dialog open');
    await dialog.page.fill('#backupsToKeep', '5');
    await dialog.page.uncheck('#confirmActions');
    await dialog.page.click('#save-btn');
    await dialog.settle();
    assert.deepEqual(dialog.host, ['close']);
    assert.deepEqual(rt.callFromClient('getSettings'), { autoBackup: true, backupsToKeep: 5, confirmActions: false, logOperations: true, defaultSampleSize: 10 });
    assert.deepEqual(dialog.errors, []);

    rt.call('showSidebar');
    const sidebar = await openUi(browser, rt, rt.lastUi());
    await sidebar.page.click('[data-quick="whitespace"]');
    await sidebar.settle();
    assert.equal(await sidebar.page.isVisible('#confirm'), false, 'no confirmation when it is turned off');
    assert.match(await sidebar.page.textContent('#status'), /Changed 5 cells in "Contacts"/);
    assert.deepEqual(sidebar.errors, []);
  } finally {
    await browser.close();
  }
});

test('the Tools tab previews and applies each tool, splits and merges, writes the reports and undoes', { skip: !pw && 'playwright is not installed', timeout: 180000 }, async () => {
  const rows = [
    ['Name', 'Joined', 'Amount', 'Tags'],
    ["  mary-jane o'neil ", "'03/04/2026", "'1,250.50", 'a;b'],
    ['ACME LTD', "'25/12/2026", "'12.5%", 'c;d'],
    ['Acme Limited', "'2026-01-31", '980', 'e;f'],
    ['<img src=x onerror=alert(1)>', 'n/a', 'ten', 'g'],
  ];
  const rt = createAddonRuntime(SRC, { spreadsheet: { name: 'Tools', sheets: { Data: rows } }, timeZone: 'Pacific/Auckland' });
  rt.call('showSidebar');
  const browser = await pw.chromium.launch();
  try {
    const { page, errors, settle } = await openUi(browser, rt, rt.lastUi());
    const status = () => page.textContent('#tool-status');
    const col = index => rt.values('Data').map(row => row[index]);

    // Five tabs still fit at 300 px, and the tab shows the scope
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 300), true, 'no sideways scrolling');
    assert.equal(await page.$$eval('.tab', tabs => tabs.every(t => t.scrollWidth <= t.clientWidth)), true, 'tab labels fit');
    await page.click('.tab[data-tab="tools"]');
    await settle();
    assert.match(await page.textContent('#tool-scope-summary'), /^20 cells across 1 sheet: Data A1:D5$/);
    assert.equal(await page.locator('#case-target option').count(), 4);

    // Case: preview changes nothing, apply asks the server's own question (answered "Yes" by the mock)
    await page.selectOption('#case-target', 'title');
    await page.click('#tool-preview');
    await settle();
    assert.match(await page.textContent('#tool-result'), /cell\(s\) would change out of 20 scanned/);
    assert.match(await page.textContent('#tool-result'), /<img src=x onerror=alert\(1\)>/, 'cell text is shown as text');
    assert.equal(await page.locator('#tool-result img').count(), 0);
    assert.equal(col(0)[2], 'ACME LTD');
    await page.click('#tool-apply');
    await settle();
    assert.match(await status(), /Changed \d+ cell\(s\) across 1 sheet\(s\)\. Undo point UNDO-1 stored\./);
    assert.deepEqual(col(0).slice(1, 4), ["  Mary-Jane O'Neil ", 'Acme Ltd', 'Acme Limited']);
    assert.equal(rt.state.alerts.at(-1).title, 'Case conversion');

    // The History tab offers the undo for it, in words that fit a Tools change
    await page.click('.tab[data-tab="history"]');
    await settle();
    assert.match(await page.textContent('#undo-text'), /Last change: "Case conversion" on "Data"/);
    await page.click('.tab[data-tab="tools"]');

    // Dates by locale: an ambiguous date is reported, the chosen order is used
    await page.selectOption('#tool-choice', 'dates');
    await page.selectOption('#date-order', 'auto');
    await page.click('#tool-preview');
    await settle();
    assert.match(await page.textContent('#tool-result'), /Ambiguous/);
    await page.selectOption('#date-order', 'DMY');
    await page.selectOption('#date-output', 'yyyy-MM-dd');
    await page.click('#tool-apply');
    await settle();
    assert.match(await status(), /Changed 3 cell\(s\)/);
    assert.ok(col(1).slice(1, 4).every(isDate));
    assert.equal(col(1)[4], 'N/A', 'text that is not a date is left alone (the case tool had capitalised it)');

    // Numbers by locale
    await page.selectOption('#tool-choice', 'numbers');
    await page.selectOption('#num-in-group', ',');
    await page.click('#tool-apply');
    await settle();
    assert.deepEqual(col(2).slice(1), [1250.5, 0.125, 980, 'Ten']);

    // Find and replace with a bad pattern, then a good one
    await page.selectOption('#tool-choice', 'replace');
    await page.check('#find-regex');
    await page.fill('#find-text', '(');
    await page.click('#tool-preview');
    await settle();
    assert.match(await status(), /That pattern is not valid/);
    await page.fill('#find-text', ';');
    await page.fill('#replace-text', ',');
    await page.uncheck('#find-regex');
    await page.click('#tool-apply');
    await settle();
    assert.deepEqual(col(3).slice(1), ['A,b', 'C,d', 'E,f', 'G']);

    // Split the tags column, then merge two columns; the new columns appear beside the originals
    await page.selectOption('#tool-choice', 'split');
    assert.equal(await page.isVisible('#split-pattern-field'), false);
    await page.selectOption('#split-method', 'regex');
    assert.equal(await page.isVisible('#split-pattern-field'), true);
    await page.selectOption('#split-method', 'delimiter');
    await page.fill('#split-column', '4');
    await page.fill('#split-delimiter', ',');
    await page.click('#tool-preview');
    await settle();
    assert.match(await page.textContent('#tool-result'), /Split column: 4 rows on sheet Data, creating 2 columns/);
    await page.click('#tool-apply');
    await settle();
    assert.deepEqual(rt.values('Data')[0], ['Name', 'Joined', 'Amount', 'Tags', 'Tags 1', 'Tags 2']);
    await page.selectOption('#tool-choice', 'merge');
    await page.fill('#merge-columns', '5,6');
    await page.fill('#merge-separator', '+');
    await page.click('#tool-apply');
    await settle();
    assert.deepEqual(col(6).slice(1), ['A+b', 'C+d', 'E+f', 'G']);

    // Reports: near duplicates (with the compare box) and data quality
    await page.selectOption('#tool-choice', 'near');
    assert.equal(await page.isVisible('#tool-actions'), false);
    assert.equal(await page.locator('#near-algorithm option').count(), 4);
    await page.fill('#compare-left', 'Acme Ltd');
    await page.fill('#compare-right', 'Acme Limited');
    await page.click('#compare-btn');
    await settle();
    assert.match(await page.textContent('#compare-result'), /Jaro-Winkler: 93%/);
    assert.match(await page.textContent('#compare-result'), /Levenshtein \(edit distance\): 67%/);
    await page.click('#tool-run-report');
    await settle();
    assert.match(await status(), /1 pair\(s\) at or above 85% similarity\. Written to the "Near Duplicates" sheet\./);
    assert.match(await page.textContent('#tool-result'), /rows 3 and 4/);
    assert.deepEqual(rt.values('Near Duplicates')[1].slice(1), [3, 'Acme Ltd', 4, 'Acme Limited']);
    assert.match(await page.textContent('#tool-scope-summary'), /Near Duplicates/, 'the scope follows the sheet the report opened');

    rt.eval("SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Data').activate()");
    await page.selectOption('#tool-choice', 'quality');
    assert.equal(await page.isVisible('#tool-report-actions'), true);
    await page.click('#tool-run-report');
    await settle();
    assert.match(await status(), /value\(s\) need a human decision\. Written to the "Data Issues" sheet\./);
    assert.match(await page.textContent('#tool-result'), /Should be a number but is not/);

    // Undo history: the list, one entry, "Undo last", then clearing
    await page.selectOption('#tool-choice', 'undo');
    await settle();
    assert.ok((await page.locator('#tool-undo-list .tool-undo-item').count()) >= 5);
    await page.click('#tool-undo-last');
    await settle();
    assert.match(await status(), /Restored \d+ cell value\(s\)/);
    assert.deepEqual(rt.values('Data')[0], ['Name', 'Joined', 'Amount', 'Tags', 'Tags 1', 'Tags 2'], 'undoing the merge took its column away again');
    await page.click('#tool-undo-clear');
    await settle();
    assert.match(await status(), /Undo history cleared/);
    assert.match(await page.textContent('#tool-undo-list'), /No undo points have been stored yet/);

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
