// Unit tests for CleanSheet's cleaning engine, run against the gas-mock Apps Script runtime with
// realistic messy data: numbers and dates stored as text, codes with leading zeros, formulas,
// blank rows, duplicates that differ in case and spacing, and mixed-case text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createAddonRuntime } from '../tools/gas-mock/index.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const NY = 'America/New_York';
const midnightNY = (y, m, d) => new Date(Date.UTC(y, m - 1, d, 5));
const plain = value => JSON.parse(JSON.stringify(value));
const isDate = value => Object.prototype.toString.call(value) === '[object Date]';
const localTime = (date, timeZone) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);

/** A contact list as it often arrives from an export (apostrophes keep values as text). */
const CONTACTS = () => [
  ['Name', 'Email', 'Phone', 'Joined', 'Amount', 'Zip', 'Category', 'Total'],
  ['  alice JOHNSON ', 'Alice@Example.com ', '555-123-4567', midnightNY(2024, 1, 15), "'1,250.50", "'02134", 'sales', '=E2*2'],
  ['Bob Smith', 'bob@example.com', '(555) 987 6543', "'2024-02-03", 980, "'10001", 'Sales', '=E3*2'],
  ['', '', '', '', '', '', '', ''],
  ['Carol  White', 'carol@example.com', 5551112222, 'March 8, 2024', ' 450 ', "'94105", 'SALES', '=E5*2'],
  ['bob smith', 'BOB@example.com', '(555) 987 6543', "'2024-02-03", "'980", "'10001", 'Sales', '=E6*2'],
  ['Dan Ray', 'dan@example.com', 'Order 1234567890', 'Version 2', '$1,100.00', "'60601", 'Room 101', '=E7*2'],
];

function contacts(options = {}) {
  return createAddonRuntime(SRC, { spreadsheet: { name: 'Contacts list', sheets: { Contacts: CONTACTS() } }, ...options });
}

function sheetWith(rows, options = {}) {
  return createAddonRuntime(SRC, { spreadsheet: { name: 'Test', sheets: { Data: rows } }, ...options });
}

const column = (rt, sheet, index) => rt.values(sheet).map(row => row[index]);
const numberFormats = (rt, a1) => plain(rt.eval(`SpreadsheetApp.getActive().getRange(${JSON.stringify(a1)}).getNumberFormats()`));
const backupSheets = rt => rt.sheetNames().filter(name => name.startsWith('CleanSheet backup'));
const rule = (type, config = {}) => ({ type, name: type, enabled: true, config });

test('the menu works before authorization, every item has a handler, and the dialogs open', () => {
  const rt = contacts();
  const items = rt.open('NONE');
  assert.deepEqual(items.map(item => item.caption), [
    'Open Data Cleaner', 'Remove Duplicate Rows', 'Trim Whitespace', 'Fix Case (Title Case)', 'Remove Empty Rows',
    'Find Near Duplicates', 'Check Data Quality', 'Undo Last Clean', 'Settings', 'Help',
  ]);
  for (const item of items) assert.ok(rt.hasFunction(item.functionName), `${item.functionName} exists`);
  assert.ok(rt.state.menus.every(menu => menu.isAddon), 'built with createAddonMenu()');

  const fresh = contacts();
  fresh.call('onInstall', fresh.installEvent());
  assert.equal(fresh.menuItems().length, 10);

  fresh.call('showSettings');
  fresh.call('showHelp');
  fresh.call('showSidebar');
  assert.deepEqual(fresh.state.ui.map(ui => [ui.type, ui.title]), [['modal', 'CleanSheet Settings'], ['modal', 'CleanSheet Help'], ['sidebar', 'CleanSheet']]);
  assert.ok(fresh.state.ui.every(ui => !ui.html.includes('<?')), 'templates are evaluated');
  assert.match(fresh.state.ui[1].html, /Undo Last Clean/);
  assert.doesNotMatch(fresh.state.ui[1].html, /\\n/, 'no literal \\n in the help text');
});

test('analysis of a messy contact list returns plain data with accurate counts and column types', () => {
  const rt = contacts();
  const info = rt.callFromClient('getSheetInfo');
  assert.notEqual(info, null, 'google.script.run can deliver the result (no Date objects)');
  assert.deepEqual(rt.state.clientProblems, []);
  assert.equal(info.sheetName, 'Contacts');
  assert.equal(info.hasHeaders, true);
  assert.equal(info.dataRows, 6);
  assert.deepEqual(info.issues, {
    duplicates: 1, // "bob smith / BOB@example.com / '980" repeats row 3 apart from case, spacing and text-vs-number
    emptyRows: 1,
    emptyCells: 0,
    whitespaceIssues: 4,
    caseInconsistencies: 4, // sales/SALES, bob smith, BOB@example.com
    numbersAsText: 4,
    datesAsText: 3,
    formatInconsistencies: 7,
    emptyColumns: 0,
  });
  assert.deepEqual(info.columns.map(c => `${c.key}:${c.type}`), [
    'Name:text', 'Email:email', 'Phone:phone', 'Joined:date', 'Amount:number', 'Zip:code', 'Category:text', 'Total:number',
  ]);
  assert.equal(info.formulaCells, 5);
  assert.deepEqual(info.defaults, { dateOrder: 'MDY', decimalSeparator: '.', timeZone: NY, locale: 'en_US' });
  assert.equal(info.undo.available, false);
});

test('empty, header-only and headerless sheets are handled with clear messages', () => {
  const empty = sheetWith([]);
  assert.throws(() => empty.callFromClient('getSheetInfo'), /"Data" is empty\. Add some data/);
  assert.throws(() => empty.callFromClient('applyCleaningRules', [rule('trimWhitespace')]), /is empty/);

  const headerOnly = sheetWith([['Name', 'Email']]);
  const info = headerOnly.callFromClient('getSheetInfo');
  assert.equal(info.dataRows, 0);
  assert.equal(info.hasHeaders, true);
  assert.ok(Object.values(info.issues).every(count => count === 0));
  assert.match(headerOnly.callFromClient('applyCleaningRules', [rule('removeDuplicates')]).message, /Nothing to change/);

  const numbers = sheetWith([[3, 4], [3, 4], [5, 6]]);
  const numberInfo = numbers.callFromClient('getSheetInfo');
  assert.equal(numberInfo.hasHeaders, false, 'a first row of numbers is data');
  assert.equal(numberInfo.issues.duplicates, 1);
  assert.deepEqual(numberInfo.columns.map(c => c.key), ['A', 'B'], 'columns without headers are named by letter');

  const frozen = createAddonRuntime(SRC, { spreadsheet: { name: 'T', sheets: { Data: { values: [[2023, 2024], [10, 12]], frozenRows: 1 } } } });
  assert.equal(frozen.callFromClient('getSheetInfo').hasHeaders, true, 'a frozen first row is a header');

  const offset = sheetWith([[], ['', 'City'], ['', ' paris'], ['', ''], ['', 'Paris ']]);
  const result = offset.callFromClient('applyCleaningRules', [rule('trimWhitespace'), rule('removeEmptyRowsColumns')]);
  assert.match(result.message, /Changed 2 cells and removed 1 row/);
  assert.deepEqual(offset.values('Data'), [['', ''], ['', 'City'], ['', 'paris'], ['', 'Paris']], 'blank rows and columns above and left of the table stay');
});

test('trim whitespace cleans text but never touches formulas, headers, numbers or leading zeros', () => {
  const rt = sheetWith([
    ['  Name  ', 'Note', 'Zip', 'Length'],
    ['  ann   lee ', 'line one \n line two', "' 02134 ", '=LEN(A2)'],
    [' bob​', '   ', 42, '=LEN(A3)'],
    ["'=not a formula ", ' +44 20 7946 0958', "' 12 ", ''],
  ]);
  const result = rt.callFromClient('trimWhitespace', {});
  assert.equal(result.totals.changedCells, 8);
  assert.deepEqual(rt.values('Data'), [
    ['  Name  ', 'Note', 'Zip', 'Length'],
    ['ann lee', 'line one\nline two', '02134', 7],
    ['bob', '', 42, 3],
    ['=not a formula', '+44 20 7946 0958', '12', ''],
  ]);
  assert.deepEqual(rt.formulas('Data').map(f => f.formula), ['=LEN(A2)', '=LEN(A3)'], 'formulas are kept and nothing became a formula');
  assert.equal(typeof rt.values('Data')[3][2], 'string', '"12" stays text (converting is a separate, explicit rule)');

  const only = sheetWith([['A', 'B'], [' x ', ' y ']]);
  only.callFromClient('trimWhitespace', { columns: ['B'], trimEnds: true, collapseSpaces: false, removeInvisible: false });
  assert.deepEqual(only.values('Data')[1], [' x ', 'y']);
});

test('case conversion handles names, accents and apostrophes, and skips emails and links', () => {
  const rows = () => [
    ['Name', 'Contact', 'Note'],
    ["mary-jane o'NEIL", 'Mary@Example.com', 'hello WORLD. how are you?'],
    ['éLODIE dupont', 'https://Example.com/Page', 'first name'],
    ["don't STOP me now", 'call ME', 'ACME llc'],
  ];
  const rt = sheetWith(rows());
  const result = rt.callFromClient('convertCase', { caseType: 'title', columns: ['Name', 'Contact'] });
  assert.deepEqual(column(rt, 'Data', 0), ['Name', "Mary-Jane O'Neil", 'Élodie Dupont', "Don't Stop Me Now"]);
  assert.deepEqual(column(rt, 'Data', 1), ['Contact', 'Mary@Example.com', 'https://Example.com/Page', 'Call Me']);
  assert.deepEqual(column(rt, 'Data', 2), rows().map(row => row[2]), 'columns that were not picked are untouched');
  assert.match(result.results[0].summary, /2 emails or links left unchanged/);

  const convert = (caseType, text) => {
    const one = sheetWith([['Value'], [text]]);
    one.callFromClient('convertCase', { caseType });
    return one.values('Data')[1][0];
  };
  assert.equal(convert('sentence', 'hello WORLD. how are you?'), 'Hello world. How are you?');
  assert.equal(convert('upper', 'acme llc'), 'ACME LLC');
  assert.equal(convert('lower', 'Mary@Example.COM'), 'mary@example.com', 'lowercase may change emails');
  assert.equal(convert('camel', 'First name'), 'firstName');
  assert.equal(convert('pascal', 'first-name field'), 'FirstNameField');
});

test('numbers stored as text become real numbers that look the same; codes with leading zeros stay text', () => {
  const rt = contacts();
  const result = rt.callFromClient('standardizeData', { standardizeNumbers: true });
  assert.deepEqual(column(rt, 'Contacts', 4), ['Amount', 1250.5, 980, '', 450, 980, 1100]);
  assert.deepEqual(numberFormats(rt, 'Contacts!E2:E7').map(row => row[0]), ['#,##0.00', 'General', 'General', 'General', 'General', '$#,##0.00']);
  assert.deepEqual(column(rt, 'Contacts', 5), ['Zip', '02134', '10001', '', '94105', '10001', '60601'], 'ZIP codes keep their zeros');
  assert.match(result.results[0].notes.join(' '), /Kept "Zip" as text: it holds codes with leading zeros/);
  assert.equal(rt.values('Contacts')[1][7], 2501, 'the Total formula now adds up');

  const formats = sheetWith([['Rate', 'Change', 'Price'], ["'12.5%", "'(45.10)", 19.999], ["'3%", "'-2", 5]]);
  formats.callFromClient('standardizeData', { standardizeNumbers: true, decimalPlaces: 2 });
  assert.deepEqual(formats.values('Data').slice(1), [[0.125, -45.1, 19.999], [0.03, -2, 5]]);
  assert.deepEqual(numberFormats(formats, 'Data!A2:C3'), [['0.00%', '#,##0.00', '#,##0.00'], ['0.00%', '#,##0.00', '#,##0.00']]);

  const german = sheetWith([['Betrag'], ["'1.234,56"], ["'12,5"], ["'-7,00 €"]]);
  german.eval("SpreadsheetApp.getActive().setSpreadsheetLocale('de_DE')");
  german.callFromClient('standardizeData', { standardizeNumbers: true });
  assert.deepEqual(column(german, 'Data', 0), ['Betrag', 1234.56, 12.5, -7], 'decimal commas follow the spreadsheet locale');
});

test('dates stored as text become real dates at midnight in the spreadsheet time zone', () => {
  for (const timeZone of ['Asia/Tokyo', 'America/Los_Angeles']) {
    const rt = sheetWith([
      ['Order date', 'Qty'],
      ["'2024-02-03", 1],
      ['March 8, 2024', 2],
      ["'15/06/2024", 3],
      ["'06/07/2024", 4],
      ["'2024-11-03 14:30", 5],
      ["'2024-02-30", 6],
      [5, 7],
    ], { timeZone });
    const result = rt.callFromClient('standardizeData', { standardizeDates: true, dateFormat: 'YYYY-MM-DD' });
    const dates = column(rt, 'Data', 0).slice(1);
    assert.deepEqual(dates.slice(0, 5).map(value => isDate(value) && localTime(value, timeZone)), [
      '2024-02-03, 00:00', '2024-03-08, 00:00', '2024-06-15, 00:00', '2024-06-07, 00:00', '2024-11-03, 14:30',
    ], timeZone);
    assert.equal(dates[5], '2024-02-30', 'an impossible date is left as text');
    assert.equal(dates[6], 5, 'numbers in a date column are not turned into dates');
    assert.match(result.results[0].summary, /1 value not recognized and left as is/);
    assert.deepEqual(numberFormats(rt, 'Data!A2:A6').map(row => row[0]), ['yyyy-mm-dd', 'yyyy-mm-dd', 'yyyy-mm-dd', 'yyyy-mm-dd', 'yyyy-mm-dd hh:mm']);
  }

  const dayFirst = sheetWith([['Date'], ["'06/07/2024"], ["'01/02/2024"]]);
  dayFirst.callFromClient('standardizeData', { standardizeDates: true, dateOrder: 'DMY', columns: ['Date'] });
  assert.deepEqual(column(dayFirst, 'Data', 0).slice(1).map(value => localTime(value, NY).slice(0, 10)), ['2024-07-06', '2024-02-01']);

  const keep = contacts();
  keep.eval("SpreadsheetApp.getActive().getRange('Contacts!D2').setNumberFormat('mmm d, yyyy')");
  keep.callFromClient('standardizeData', { standardizeDates: true });
  const joined = column(keep, 'Contacts', 3);
  assert.equal(joined[1].getTime(), midnightNY(2024, 1, 15).getTime(), 'a real date keeps its value');
  assert.deepEqual(numberFormats(keep, 'Contacts!D2:D3').map(row => row[0]), ['mmm d, yyyy', 'mmm d, yyyy'], 'converted dates take the column\'s format');
  assert.equal(joined[6], 'Version 2');
});

test('phone numbers and emails are standardized only where they belong', () => {
  const rt = contacts();
  rt.callFromClient('standardizeData', { standardizePhones: true, standardizeEmails: true });
  assert.deepEqual(column(rt, 'Contacts', 2), ['Phone', '(555) 123-4567', '(555) 987-6543', '', '(555) 111-2222', '(555) 987-6543', 'Order 1234567890']);
  assert.deepEqual(column(rt, 'Contacts', 1), ['Email', 'alice@example.com', 'bob@example.com', '', 'carol@example.com', 'bob@example.com', 'dan@example.com']);
  assert.equal(rt.values('Contacts')[6][6], 'Room 101', 'other text is not touched');

  const mixed = sheetWith([['Phone'], ['1 555 222 3333'], ['+44 20 7946 0958'], ['555-0100'], ['(555) 333-4444']]);
  const result = mixed.callFromClient('standardizeData', { standardizePhones: true });
  assert.deepEqual(column(mixed, 'Data', 0), ['Phone', '+1 (555) 222-3333', '+44 20 7946 0958', '555-0100', '(555) 333-4444']);
  assert.deepEqual(mixed.formulas('Data'), [], '"+1 (...)" is stored as text, not as a formula');
  assert.match(result.results[0].summary, /^1 cell changed; 2 values not recognized and left as is$/, 'international and 7-digit numbers stay as typed');
});

test('duplicate rows are removed loosely by default, by chosen columns, and the header is kept', () => {
  const rt = contacts();
  const preview = rt.callFromClient('previewCleaning', [rule('removeDuplicates')]);
  assert.deepEqual(preview.results[0].examples, [{ cell: 'Row 6', before: 'bob smith | BOB@example.com | (555) 987 6543', after: 'Removed: duplicate of row 3' }]);
  rt.callFromClient('removeDuplicates', {});
  assert.deepEqual(column(rt, 'Contacts', 0), ['Name', '  alice JOHNSON ', 'Bob Smith', '', 'Carol  White', 'Dan Ray']);

  const exact = contacts();
  assert.match(exact.callFromClient('removeDuplicates', { ignoreCase: false, ignoreSpaces: false }).message, /Nothing to change/);

  const byEmail = sheetWith([['Name', 'Email'], ['Ann', 'ann@example.com'], ['Ann Lee', ' ANN@example.com'], ['No email', ''], ['Also none', '']]);
  const result = byEmail.callFromClient('removeDuplicates', { columns: ['Email'] });
  assert.equal(result.totals.removedRows, 1);
  assert.deepEqual(column(byEmail, 'Data', 0), ['Name', 'Ann', 'No email', 'Also none'], 'rows with a blank key are never duplicates');
});

test('empty rows and columns are removed; rows with formulas are kept', () => {
  const rt = sheetWith([
    ['Item', '', 'Price'],
    ['Pen', '', 2],
    ['', '', ''],
    ['   ', '', ''],
    ['', '', '=""'],
    ['Ink', '', 9],
  ]);
  const result = rt.callFromClient('removeEmptyRowsColumns', {});
  assert.equal(result.totals.removedRows, 2);
  assert.equal(result.totals.removedColumns, 1);
  assert.deepEqual(rt.values('Data'), [['Item', 'Price'], ['Pen', 2], ['', ''], ['Ink', 9]]);
  assert.equal(rt.formulas('Data').length, 1, 'the formula row stays');

  const rowsOnly = contacts();
  rowsOnly.call('quickRemoveEmptyRows');
  assert.equal(rowsOnly.values('Contacts').length, 6);
});

test('preview changes nothing, returns plain data, and matches what apply does', () => {
  const rt = contacts();
  const before = JSON.stringify(rt.values('Contacts'));
  const rules = [rule('trimWhitespace'), rule('removeDuplicates'), rule('standardizeData', { standardizeNumbers: true, standardizeDates: true, standardizePhones: true }), rule('removeEmptyRowsColumns')];
  const preview = rt.callFromClient('previewCleaning', rules, 2);
  assert.notEqual(preview, null);
  assert.deepEqual(rt.state.clientProblems, []);
  assert.equal(JSON.stringify(rt.values('Contacts')), before, 'nothing changed');
  assert.deepEqual(backupSheets(rt), []);
  assert.deepEqual(rt.callFromClient('getCleaningLogs'), []);
  assert.ok(preview.results.every(result => result.examples.length <= 2));
  assert.deepEqual(preview.results[2].examples[0], { cell: 'C2', before: '555-123-4567', after: '(555) 123-4567' });
  assert.match(preview.message, /^This will change 11 cells and remove 2 rows in "Contacts"\.$/);

  const applied = rt.callFromClient('applyCleaningRules', rules);
  assert.deepEqual(applied.totals, preview.totals);
  assert.equal(applied.changed, true);
});

test('apply saves a hidden backup and undo restores values, formulas, formats and removed rows', () => {
  const rt = contacts();
  const snapshot = () => JSON.stringify([rt.values('Contacts'), rt.formulas('Contacts'), numberFormats(rt, 'Contacts!A1:H7')]);
  const before = snapshot();
  const result = rt.callFromClient('applyCleaningRules', [rule('trimWhitespace'), rule('removeDuplicates'), rule('standardizeData', { standardizeNumbers: true, standardizeDates: true, dateFormat: 'MM/DD/YYYY' }), rule('removeEmptyRowsColumns')]);
  assert.match(result.message, /A backup was saved, so you can undo this\.$/);
  assert.equal(backupSheets(rt).length, 1);
  assert.equal(rt.eval(`SpreadsheetApp.getActive().getSheetByName(${JSON.stringify(backupSheets(rt)[0])}).isSheetHidden()`), true);
  assert.equal(rt.eval('SpreadsheetApp.getActiveSheet().getName()'), 'Contacts', 'the cleaned sheet stays active');
  assert.notEqual(snapshot(), before);
  assert.equal(result.undo.operation, 'trimWhitespace, removeDuplicates, standardizeData, removeEmptyRowsColumns');

  const undone = rt.callFromClient('undoLastCleaning');
  assert.match(undone.message, /Restored "Contacts" to how it was before/);
  assert.equal(snapshot(), before);
  assert.deepEqual(backupSheets(rt), []);
  assert.equal(undone.undo.available, false);
  assert.throws(() => rt.callFromClient('undoLastCleaning'), /There is nothing to undo/);

  rt.callFromClient('saveSettings', { backupsToKeep: 2 });
  for (const text of [' a ', ' b ', ' c ']) {
    rt.setValues('Contacts', [[], [text]]);
    rt.callFromClient('trimWhitespace', {});
  }
  assert.equal(backupSheets(rt).length, 2, 'only the newest backups are kept');

  const gone = contacts();
  gone.callFromClient('trimWhitespace', {});
  gone.eval("SpreadsheetApp.getActive().insertSheet('Other'); SpreadsheetApp.getActive().deleteSheet(SpreadsheetApp.getActive().getSheetByName('Contacts'))");
  assert.match(gone.callFromClient('undoLastCleaning').message, /backup was restored as "Contacts \(restored\)"/);
});

test('settings are validated, and backups, confirmations and history follow them', () => {
  const rt = contacts();
  assert.deepEqual(rt.callFromClient('getSettings'), { autoBackup: true, backupsToKeep: 3, confirmActions: true, logOperations: true, defaultSampleSize: 10 });
  assert.throws(() => rt.callFromClient('saveSettings', { backupsToKeep: 0 }), /Backups to keep must be a whole number from 1 to 10/);
  assert.throws(() => rt.callFromClient('saveSettings', { defaultSampleSize: 'lots' }), /Examples shown in previews must be a whole number from 1 to 50/);

  const saved = rt.callFromClient('saveSettings', { autoBackup: false, backupsToKeep: 5, confirmActions: false, logOperations: false, defaultSampleSize: 4 });
  assert.deepEqual(saved.settings, { autoBackup: false, backupsToKeep: 5, confirmActions: false, logOperations: false, defaultSampleSize: 4 });
  const result = rt.callFromClient('trimWhitespace', {});
  assert.doesNotMatch(result.message, /backup/);
  assert.deepEqual(backupSheets(rt), []);
  assert.deepEqual(rt.callFromClient('getCleaningLogs'), [], 'no history when it is turned off');
  assert.ok(rt.callFromClient('previewCleaning', [rule('convertCase')]).results[0].examples.length <= 4);

  rt.call('quickFixCase');
  assert.deepEqual(rt.state.alerts, [], 'no confirmation when "ask before changing data" is off');
  assert.match(rt.state.toasts.at(-1).message, /^Changed \d+ cells in "Contacts"\.$/);

  const noBackups = contacts();
  noBackups.callFromClient('saveSettings', { autoBackup: false });
  noBackups.call('quickTrimWhitespace');
  assert.match(noBackups.state.alerts[0].prompt, /Backups are turned off in Settings, so this can only be reverted with File > Version history/);
});

test('menu quick actions show what will change, respect "No" and work on the selection', () => {
  const declined = contacts({ uiResponses: { alert: 'NO' } });
  const before = JSON.stringify(declined.values('Contacts'));
  declined.call('quickTrimWhitespace');
  assert.match(declined.state.alerts[0].prompt, /^This will change 4 cells in "Contacts"\.\n\nFor example:\nA2: "  alice JOHNSON " → "alice JOHNSON"/);
  assert.equal(JSON.stringify(declined.values('Contacts')), before, '"No" changes nothing');

  const selected = contacts({ uiResponses: { alert: ['YES', 'YES', 'OK'] } });
  selected.select('Contacts!A2:B7');
  selected.call('quickFixCase');
  assert.deepEqual(column(selected, 'Contacts', 0), ['Name', '  Alice Johnson ', 'Bob Smith', '', 'Carol  White', 'Bob Smith', 'Dan Ray']);
  assert.deepEqual(column(selected, 'Contacts', 1), column(contacts(), 'Contacts', 1), 'emails in the selection are left as they are');
  assert.equal(selected.values('Contacts')[1][6], 'sales', 'cells outside the selection are untouched');

  selected.call('undoLastCleanFromMenu');
  assert.match(selected.state.alerts.at(-1).prompt, /^Restore "Contacts" to how it was before "Fix Case"/);
  assert.equal(selected.values('Contacts')[1][0], '  alice JOHNSON ');
  selected.call('undoLastCleanFromMenu');
  assert.match(selected.state.alerts.at(-1).prompt, /There is nothing to undo/);

  const clean = sheetWith([['Name'], ['Ann'], ['Bob']]);
  clean.call('quickRemoveDuplicates');
  assert.deepEqual(clean.state.alerts.map(alert => alert.prompt), ['Nothing to change in "Data".']);

  const empty = sheetWith([]);
  empty.call('quickTrimWhitespace');
  assert.match(empty.state.alerts[0].prompt, /"Data" is empty/);
});

test('templates are saved, listed, loaded and deleted, and every built-in template runs', () => {
  for (const template of contacts().callFromClient('getPredefinedTemplates')) {
    const rt = contacts();
    const result = rt.callFromClient('applyCleaningRules', template.rules);
    assert.equal(result.success, true, template.name);
    assert.deepEqual(rt.formulas('Contacts').map(f => f.formula).slice(0, 2), ['=E2*2', '=E3*2'], `${template.name} keeps formulas`);
  }

  const rt = contacts();
  const rules = [rule('trimWhitespace'), rule('convertCase', { caseType: 'upper', columns: ['Category'] })];
  const saved = rt.callFromClient('saveCleaningTemplate', { name: 'Monthly <b>export</b>', description: 'Tidy the CRM export', rules });
  assert.equal(saved.message, 'Template "Monthly <b>export</b>" saved.');
  rt.callFromClient('saveCleaningTemplate', { name: 'monthly <B>EXPORT</b>', rules: rules.slice(0, 1) });
  const list = rt.callFromClient('getCleaningTemplates');
  assert.equal(list.length, 1, 'saving under the same name replaces the template');
  assert.equal(list[0].rules.length, 1);
  assert.match(list[0].createdLabel, /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/);

  assert.throws(() => rt.callFromClient('saveCleaningTemplate', { name: ' ', rules }), /Enter a template name/);
  assert.throws(() => rt.callFromClient('saveCleaningTemplate', { name: 'X', rules: [{ type: 'magic' }] }), /Rule 1 has an unknown type \("magic"\)/);

  rt.state.properties.document.set('CLEANSHEET_TEMPLATES', JSON.stringify([{ id: '1700000000000', name: 'From version 1.0', description: '', rules: [{ type: 'trimWhitespace', enabled: true, config: { trimAll: true } }], created: '2024-01-01T00:00:00.000Z' }]));
  assert.deepEqual(rt.callFromClient('getCleaningTemplates').map(t => t.name), ['From version 1.0', 'monthly <B>EXPORT</b>']);
  rt.callFromClient('deleteCleaningTemplate', '1700000000000');
  rt.callFromClient('deleteCleaningTemplate', saved.templateId);
  assert.deepEqual(rt.callFromClient('getCleaningTemplates'), []);
  assert.throws(() => rt.callFromClient('deleteCleaningTemplate', 'missing'), /no longer exists/);
});

test('formula cells and cells filled by array formulas are never overwritten', () => {
  const rt = sheetWith([
    ['Name', 'Shout'],
    ['  ann ', '=ARRAYFORMULA(UPPER(A2:A4))'],
    [' bob', ' BOB'],
    ['cy  ', 'CY  '],
  ]);
  const info = rt.callFromClient('getSheetInfo');
  assert.equal(info.formulaCells, 1);
  assert.equal(info.arrayCells, 2);
  assert.equal(info.issues.whitespaceIssues, 3, 'array output is not counted as fixable');
  const result = rt.callFromClient('trimWhitespace', {});
  assert.deepEqual(column(rt, 'Data', 0), ['Name', 'ann', 'bob', 'cy']);
  assert.deepEqual(column(rt, 'Data', 1).slice(2), [' BOB', 'CY  '], 'array formula output is left alone');
  assert.match(result.results[0].summary, /3 cells changed; 2 formula cells left unchanged/);
});

test('rules are validated with friendly errors', () => {
  const rt = contacts();
  assert.throws(() => rt.callFromClient('previewCleaning', []), /Add at least one cleaning rule/);
  assert.throws(() => rt.callFromClient('previewCleaning', [{ type: 'trimWhitespace', enabled: false }]), /Turn on at least one rule/);
  assert.throws(() => rt.callFromClient('previewCleaning', [rule('convertCase', { caseType: 'shouting' })]), /Unknown case type "shouting"/);
  assert.throws(() => rt.callFromClient('previewCleaning', [rule('standardizeData', { standardizeNumbers: true, decimalPlaces: 9 })]), /Decimal places must be a whole number from 0 to 6/);
  assert.throws(() => rt.callFromClient('applyCleaningRules', [rule('trimWhitespace', { columns: ['Fax'] })]), /column "Fax" was not found on "Contacts"/);
  assert.throws(() => rt.callFromClient('applyCleaningRules', [rule('trimWhitespace')], { requireSheet: 'Leads' }), /The active sheet changed from "Leads" to "Contacts"\. Nothing was changed/);
  assert.equal(rt.values('Contacts')[1][0], '  alice JOHNSON ', 'refused changes leave the sheet as it was');
  assert.throws(() => rt.callFromClient('previewCleaning', Array.from({ length: 21 }, () => rule('trimWhitespace'))), /at most 20 rules/);
  assert.match(rt.callFromClient('previewCleaning', [rule('standardizeData', {})]).message, /Choose at least one thing to standardize/);
  assert.match(rt.callFromClient('previewCleaning', [rule('removeEmptyRowsColumns', { removeEmptyRows: false, removeEmptyColumns: false })]).message, /Choose empty rows, empty columns or both/);
});

test('history uses the spreadsheet time zone and stays within the property size limit', () => {
  const rt = createAddonRuntime(SRC, { timeZone: 'Asia/Tokyo', spreadsheet: { name: 'T', sheets: { 'Données été 2024 – très longue feuille de calcul': [['Nom'], [' x ']] } } });
  rt.callFromClient('saveSettings', { autoBackup: false });
  for (let i = 0; i < 60; i++) {
    rt.setValues('Données été 2024 – très longue feuille de calcul', [[], [` x${i} `]]);
    rt.callFromClient('trimWhitespace', {});
  }
  const logs = rt.callFromClient('getCleaningLogs');
  assert.ok(logs.length <= 40 && logs.length >= 20, `kept ${logs.length} entries`);
  assert.ok(Buffer.byteLength(rt.state.properties.document.get('CLEANSHEET_LOGS')) <= 9000);
  assert.equal(logs[0].operation, 'Trim whitespace');
  const tokyo = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tokyo', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date());
  assert.equal(logs[0].timeLabel.slice(0, tokyo.length), tokyo);
  assert.equal(rt.callFromClient('clearCleaningLogs').message, 'History cleared.');
  assert.deepEqual(rt.callFromClient('getCleaningLogs'), []);
});
