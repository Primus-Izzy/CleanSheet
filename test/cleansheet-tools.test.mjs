// Unit tests for the Tools tab (CleanOps.gs, DataOps.gs, Match.gs): scope, preview, apply and undo
// for case, dates, numbers, find and replace, split and merge, the near-duplicate and data-quality
// reports, and how all of them follow the Settings. Run against the gas-mock Apps Script runtime.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createAddonRuntime } from '../tools/gas-mock/index.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const plain = value => JSON.parse(JSON.stringify(value));
const isDate = value => Object.prototype.toString.call(value) === '[object Date]';
const isoOf = value => (isDate(value) ? value.toISOString() : value);

const sheetWith = (rows, options = {}) =>
  createAddonRuntime(SRC, { spreadsheet: { name: 'Test', sheets: { Data: rows } }, ...options });
const column = (rt, sheet, index) => rt.values(sheet).map(row => row[index]);
const range = (rt, sheet, a1) => `SpreadsheetApp.getActive().getSheetByName(${JSON.stringify(sheet)}).getRange(${JSON.stringify(a1)})`;
const formatsOf = (rt, sheet, a1) => plain(rt.eval(`${range(rt, sheet, a1)}.getNumberFormats()`));
const sheet = (mode = 'sheet', extra = {}) => ({ mode, sheetName: 'Data', ...extra });
const hiddenSheets = rt => rt.sheetNames().filter(name => name.startsWith('__') || name.startsWith('CleanSheet backup'));

test('scope: selection, whole sheet and every sheet, never CleanSheet\'s own hidden sheets', () => {
  const rt = createAddonRuntime(SRC, {
    spreadsheet: { name: 'T', sheets: { Data: [['a', 'b'], ['c', 'd']], More: [['x'], ['y'], ['z']], Empty: [] } },
  });
  rt.select('Data!A1:B2');
  const options = rt.callFromClient('getScopeOptions');
  assert.deepEqual(options.sheets.map(s => [s.name, s.rows, s.columns]), [['Data', 2, 2], ['More', 3, 1], ['Empty', 0, 0]]);
  assert.equal(options.selection.a1, 'A1:B2');

  assert.equal(rt.callFromClient('describeScope', { mode: 'selection' }).cellCount, 4);
  const all = rt.callFromClient('describeScope', { mode: 'allSheets' });
  assert.deepEqual(all.targets.map(t => t.sheetName), ['Data', 'More'], 'empty sheets are skipped');
  assert.equal(all.cellCount, 7);

  // Nothing here is undoable yet, so make a change that creates the hidden undo sheet.
  assert.equal(rt.callFromClient('applyCaseChange', { scope: { mode: 'allSheets' }, caseTarget: 'upper' }).success, true);
  assert.ok(rt.sheetNames().includes('__CleanSheet_Undo'));
  assert.deepEqual(rt.callFromClient('describeScope', { mode: 'allSheets' }).targets.map(t => t.sheetName), ['Data', 'More']);
  assert.deepEqual(rt.callFromClient('getScopeOptions').sheets.map(s => s.name), ['Data', 'More', 'Empty']);
  assert.equal(rt.spreadsheet._activeSheet._name, 'Data', 'creating the undo sheet does not move the user off their sheet');

  assert.match(rt.callFromClient('describeScope', { mode: 'range', a1: 'A1', sheetName: '__CleanSheet_Undo' }).error, /sheet CleanSheet keeps for undo/);
  assert.match(rt.callFromClient('describeScope', { mode: 'sheet', sheetName: 'Nope' }).error, /Sheet not found: Nope/);
  assert.match(rt.callFromClient('describeScope', { mode: 'sheet', sheetName: 'Empty' }).error, /"Empty" is empty/);
});

test('case: email and link rules, names, header row; only changed cells are written', () => {
  const rt = sheetWith([
    ['name', 'email', 'zip', 'site', 'shout'],
    ["  mary-jane o'neil ", 'ADA@Example.COM', "'02134", 'https://Example.COM/Path', '=UPPER(A2)'],
    ['BOB SMITH', 'bob@example.com', "'10001", 'www.Example.com', '=UPPER(A3)'],
    ['éLODIE', '', "'007", 'plain text', ''],
  ]);
  const preview = rt.callFromClient('previewCaseChange', { scope: sheet(), caseTarget: 'title', skipHeaderRow: true });
  assert.equal(preview.success, true);
  const byCell = Object.fromEntries(preview.changes.map(c => [c.cell, c.after]));
  assert.equal(byCell.A2, "  Mary-Jane O'Neil ");
  assert.equal(byCell.A3, 'Bob Smith');
  assert.equal(byCell.A4, 'Élodie');
  assert.equal(byCell.B2, 'ada@example.com', 'an email is lower-cased, not Title Cased');
  assert.equal(byCell.D4, 'Plain Text');
  assert.equal(byCell.D2, undefined, 'a web address is left alone');
  assert.equal(byCell.C2, undefined, 'the ZIP code is not touched');
  assert.equal(byCell.A1, undefined, 'the header row is left alone');
  assert.deepEqual(preview.notes.map(n => n.note), [
    'Left alone: the cell holds a formula', 'Lower-cased instead: the cell holds an email address', 'Left alone: the cell holds a web address',
  ].sort((a, b) => preview.notes.findIndex(n => n.note === a) - preview.notes.findIndex(n => n.note === b)));
  assert.equal(JSON.stringify(rt.values('Data')).includes('Élodie'), false, 'a preview writes nothing');
  assert.deepEqual(hiddenSheets(rt), [], 'a preview stores no undo point');

  const result = rt.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'title', skipHeaderRow: true });
  assert.equal(result.success, true, result.error);
  assert.equal(result.changedCells, preview.changedCells);
  assert.deepEqual(column(rt, 'Data', 2), ['zip', '02134', '10001', '007'], 'text codes stay text: unchanged cells are never rewritten');
  assert.deepEqual(rt.formulas('Data').map(f => f.formula), ['=UPPER(A2)', '=UPPER(A3)']);
  assert.equal(rt.values('Data')[1][3], 'https://Example.COM/Path');
  assert.equal(rt.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'title', skipHeaderRow: true }).message, 'Nothing matched, so nothing was changed.');

  assert.equal(rt.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'sentence', skipHeaderRow: true }).success, true);
  assert.equal(rt.values('Data')[2][0], 'Bob smith');
});

test('case: text in a text-formatted column stays plain text, and cells an array formula fills are left alone', () => {
  const rt = sheetWith([
    ['code', 'copy'],
    ['ab-1', '=ARRAYFORMULA(A2:A3)'],
    ['cd-2', 'cd-2'],
  ]);
  rt.eval(`${range(rt, 'Data', 'A2:A3')}.setNumberFormat('@')`);
  const result = rt.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'upper', skipHeaderRow: true });
  assert.equal(result.success, true, result.error);
  assert.deepEqual(column(rt, 'Data', 0), ['code', 'AB-1', 'CD-2']);
  assert.equal(rt.values('Data')[2][1], 'cd-2', 'the spilled result of the array formula is not overwritten');
  assert.equal(rt.formulas('Data')[0].formula, '=ARRAYFORMULA(A2:A3)');
  const preview = rt.callFromClient('previewCaseChange', { scope: sheet(), caseTarget: 'lower', skipHeaderRow: true });
  assert.ok(preview.notes.some(n => /filled by an array formula/.test(n.note)));
});

test('dates: the order is the user\'s choice, ambiguous dates are left alone, results are midnight in the spreadsheet time zone', () => {
  const rows = () => [['When'], ["'03/04/2026"], ["'25/12/2026"], ["'2026-04-03"], ["'31 Dec 2026"], ['Version 2'], ["'1.5"], [''], ['=TODAY()']];
  const midnight = (tz, y, m, d) => {
    const guess = Date.UTC(y, m - 1, d);
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(guess));
    const g = Object.fromEntries(parts.map(p => [p.type, +p.value]));
    return new Date(guess - (Date.UTC(g.year, g.month - 1, g.day, g.hour, g.minute, g.second) - guess)).toISOString();
  };

  for (const tz of ['Pacific/Kiritimati', 'America/Los_Angeles', 'Asia/Kolkata', 'Etc/UTC']) {
    const rt = sheetWith(rows(), { timeZone: tz });
    const auto = rt.callFromClient('previewStandardizeDates', { scope: sheet(), inputOrder: 'auto', skipHeaderRow: true });
    assert.ok(auto.notes.some(n => /Ambiguous/.test(n.note)), '03/04/2026 cannot be settled by "auto"');
    const result = rt.callFromClient('applyStandardizeDates', { scope: sheet(), inputOrder: 'DMY', outputFormat: 'yyyy-MM-dd', skipHeaderRow: true });
    assert.equal(result.success, true, result.error);
    const values = column(rt, 'Data', 0).map(isoOf);
    assert.equal(values[1], midnight(tz, 2026, 4, 3), `${tz}: 03/04/2026 read day first`);
    assert.equal(values[2], midnight(tz, 2026, 12, 25));
    assert.equal(values[3], midnight(tz, 2026, 4, 3));
    assert.equal(values[4], midnight(tz, 2026, 12, 31));
    assert.equal(values[5], 'Version 2', 'text that is not a date is left alone');
    assert.equal(values[6], '1.5');
    assert.equal(rt.formulas('Data')[0].formula, '=TODAY()');
    assert.deepEqual(formatsOf(rt, 'Data', 'A2:A5').flat(), ['yyyy-MM-dd', 'yyyy-MM-dd', 'yyyy-MM-dd', 'yyyy-MM-dd'], 'only the converted cells get the date format');
    assert.equal(formatsOf(rt, 'Data', 'A6')[0][0], formatsOf(rt, 'Data', 'A8')[0][0], 'the other cells keep their format');
  }

  const mdy = sheetWith(rows());
  mdy.callFromClient('applyStandardizeDates', { scope: sheet(), inputOrder: 'MDY', outputFormat: 'yyyy-MM-dd', skipHeaderRow: true });
  assert.equal(isoOf(mdy.values('Data')[1][0]).slice(0, 10), '2026-03-04');
  assert.equal(typeof mdy.values('Data')[2][0], 'string', '25/12/2026 is no month-first date and stays text');

  const text = sheetWith(rows());
  text.callFromClient('applyStandardizeDates', { scope: sheet(), inputOrder: 'DMY', outputFormat: 'dd.MM.yyyy', outputAsText: true, skipHeaderRow: true });
  assert.deepEqual(column(text, 'Data', 0).slice(1, 5), ['03.04.2026', '25.12.2026', '03.04.2026', '31.12.2026']);

  // A real date that is already there is left as it is.
  const already = sheetWith([['When'], [new Date(Date.UTC(2026, 3, 3))]]);
  assert.equal(already.callFromClient('previewStandardizeDates', { scope: sheet(), inputOrder: 'DMY', skipHeaderRow: true }).changedCells, 0);
});

test('numbers: only clearly numeric text is converted; phone numbers, ISO dates and codes are not', () => {
  const rt = sheetWith([
    ['Value'],
    ["'1,250.50"], ["'(45.10)"], ["'$980"], ["'12.5%"], ["'-7"], ["'555-123-4567"], ["'2024-06-15"], ["'02134"], ["'007"], ["'12-34"],
    ["'1.2.3"], ['Room 101'], [4.12345], ['=A2*2'],
  ]);
  const result = rt.callFromClient('applyStandardizeNumbers', { scope: sheet(), inputDecimal: '.', inputGroup: ',', decimalPlaces: 2, skipHeaderRow: true });
  assert.equal(result.success, true, result.error);
  assert.deepEqual(column(rt, 'Data', 0).slice(1, 6), [1250.5, -45.1, 980, 0.125, -7]);
  assert.deepEqual(column(rt, 'Data', 0).slice(6, 13), ['555-123-4567', '2024-06-15', '02134', '007', '12-34', '1.2.3', 'Room 101']);
  assert.equal(rt.values('Data')[13][0], 4.12, 'a real number is rounded to the chosen decimals');
  assert.equal(rt.formulas('Data')[0].formula, '=A2*2');
  assert.deepEqual(formatsOf(rt, 'Data', 'A2:A5').flat(), ['0.00', '0.00', '0.00', '0.00%'], 'converted text gets a number format; 12.5% stays 12.50%');
  const note = rt.callFromClient('previewStandardizeNumbers', { scope: sheet(), inputDecimal: '.', inputGroup: ',', skipHeaderRow: true }).notes;
  assert.ok(note.some(n => /leading zeros/.test(n.note) && n.count === 2));

  const german = sheetWith([['Betrag'], ["'1.234,56"], ["'1,5"], ["'1.234"], ["'1,234.56"]]);
  german.callFromClient('applyStandardizeNumbers', { scope: sheet(), inputDecimal: ',', inputGroup: '.', decimalPlaces: 2, skipHeaderRow: true });
  assert.deepEqual(column(german, 'Data', 0).slice(1), [1234.56, 1.5, 1234, '1,234.56']);

  const asText = sheetWith([['Betrag'], [1234.5], ["'1234,5"]]);
  asText.callFromClient('applyStandardizeNumbers', { scope: sheet(), inputDecimal: ',', inputGroup: 'none', outputAsText: true, outputDecimal: '.', outputGroup: ',', decimalPlaces: 2, skipHeaderRow: true });
  assert.deepEqual(column(asText, 'Data', 0).slice(1), ['1,234.50', '1,234.50'], 'formatted text stays text instead of being read as a number again');
  assert.equal(typeof asText.values('Data')[2][0], 'string');
});

test('find and replace: scopes, options, text stays text and bad patterns get a message', () => {
  const rt = createAddonRuntime(SRC, {
    spreadsheet: { name: 'T', sheets: { A: [['Item', 'Qty'], ['Blue Pen', 10], ['red pen', 12], ['=B2', '']], B: [['Note'], ['PEN holder'], ['pencil']] } },
  });
  const all = rt.callFromClient('previewFindReplace', { scope: { mode: 'allSheets' }, find: 'pen', replaceWith: 'marker', skipHeaderRow: true });
  assert.equal(all.changedCells, 4, 'every sheet, any case; pencil contains "pen" too');
  const whole = rt.callFromClient('previewFindReplace', { scope: { mode: 'allSheets' }, find: 'pen', replaceWith: 'x', wholeWord: true, matchCase: true, skipHeaderRow: true });
  assert.equal(whole.changedCells, 1, 'whole word, matching case: only "red pen"');

  const result = rt.callFromClient('applyFindReplace', { scope: { mode: 'allSheets' }, find: 'pen', replaceWith: '=1+1', skipHeaderRow: true });
  assert.equal(result.success, true, result.error);
  assert.equal(rt.values('A')[1][0], 'Blue =1+1', 'the replacement is stored as text, not run as a formula');
  assert.deepEqual(rt.formulas('A').map(f => f.formula), ['=B2']);
  assert.equal(rt.values('A')[1][1], 10);
  assert.equal(rt.values('B')[2][0], '=1+1cil');

  const numbers = sheetWith([['Qty'], [10], [20]]);
  numbers.callFromClient('applyFindReplace', { scope: sheet(), find: '0', replaceWith: '5', skipHeaderRow: true });
  assert.deepEqual(column(numbers, 'Data', 0).slice(1), [15, 25], 'a number stays a number when the result still reads as one');

  const regex = sheetWith([['Phone'], ['555 123'], ['555  456']]);
  regex.callFromClient('applyFindReplace', { scope: sheet(), find: '\\s+', replaceWith: '-', useRegex: true, skipHeaderRow: true });
  assert.deepEqual(column(regex, 'Data', 0).slice(1), ['555-123', '555-456']);
  assert.match(regex.callFromClient('previewFindReplace', { scope: sheet(), find: '(', useRegex: true }).error, /That pattern is not valid/);
  assert.match(regex.callFromClient('previewFindReplace', { scope: sheet(), find: 'a'.repeat(201), useRegex: true }).error, /at most 200 characters/);
  assert.match(regex.callFromClient('previewFindReplace', { scope: sheet(), find: '' }).error, /Enter the text or pattern to find/);
});

test('split: separators, regex, widths; pieces stay text; nothing is lost silently; undo takes the columns away', () => {
  const rows = () => [
    ['Name', 'City'],
    ['  Ann  Lee ', 'Oslo, NO'],
    ['Bob', 'Rome, IT, EU'],
  ];
  const rt = sheetWith(rows());
  const preview = rt.callFromClient('previewSplitColumn', { sheetName: 'Data', column: 1, delimiter: ' ', hasHeaders: true });
  assert.equal(preview.newColumns, 2);
  assert.deepEqual(preview.headers, ['Name 1', 'Name 2']);
  assert.deepEqual(preview.sample.map(s => s.parts), [['Ann', 'Lee'], ['Bob', '']], 'splitting on a space means words: no empty pieces');
  assert.deepEqual(rt.values('Data'), rows(), 'a preview changes nothing');

  const result = rt.callFromClient('applySplitColumn', { sheetName: 'Data', column: 1, delimiter: ' ', hasHeaders: true });
  assert.equal(result.success, true, result.error);
  assert.deepEqual(rt.values('Data')[0], ['Name', 'Name 1', 'Name 2', 'City']);
  assert.deepEqual(rt.values('Data')[1], ['  Ann  Lee ', 'Ann', 'Lee', 'Oslo, NO']);
  assert.equal(result.undoAvailable, true);
  assert.equal(rt.callFromClient('undoLastOperation').success, true);
  assert.deepEqual(rt.values('Data'), rows(), 'undo removes exactly the inserted columns');

  // Pieces are text: "007" keeps its zeros, "=1+1" is not a formula, "1/2" is not a date.
  const codes = sheetWith([['Code'], ["'007-1/2-=1+1"]]);
  codes.callFromClient('applySplitColumn', { sheetName: 'Data', column: 1, delimiter: '-', hasHeaders: true });
  assert.deepEqual(codes.values('Data')[1].slice(1), ['007', '1/2', '=1+1']);
  assert.deepEqual(codes.formulas('Data'), []);

  const regex = sheetWith([['Tags'], ['a;b , c']]);
  regex.callFromClient('applySplitColumn', { sheetName: 'Data', column: 1, method: 'regex', pattern: '\\s*[,;]\\s*', hasHeaders: true });
  assert.deepEqual(regex.values('Data')[1].slice(1), ['a', 'b', 'c']);
  const fixed = sheetWith([['Id'], ['ABC1234']]);
  fixed.callFromClient('applySplitColumn', { sheetName: 'Data', column: 1, method: 'fixed', widths: [3, 2], hasHeaders: true });
  assert.deepEqual(fixed.values('Data')[1].slice(1), ['ABC', '12', '34']);

  // More pieces than allowed: the preview warns, and clearing the original is refused.
  const limited = sheetWith(rows());
  const warn = limited.callFromClient('previewSplitColumn', { sheetName: 'Data', column: 2, delimiter: ',', maxParts: 2, hasHeaders: true, clearOriginal: true });
  assert.match(warn.warnings[0], /1 row\(s\) have more parts/);
  assert.match(limited.callFromClient('applySplitColumn', { sheetName: 'Data', column: 2, delimiter: ',', maxParts: 2, hasHeaders: true, clearOriginal: true }).error, /clearing the original would lose text/);
  assert.deepEqual(limited.values('Data'), rows());

  // Clearing: allowed for plain values (and undone), refused for formulas.
  const clear = sheetWith(rows());
  assert.equal(clear.callFromClient('applySplitColumn', { sheetName: 'Data', column: 2, delimiter: ',', maxParts: 3, hasHeaders: true, clearOriginal: true }).success, true);
  assert.deepEqual(column(clear, 'Data', 1).slice(1, 3), ['', '']);
  clear.callFromClient('undoLastOperation');
  assert.deepEqual(clear.values('Data'), rows());
  const formulas = sheetWith([['Name', 'Full'], ['Ann', '=A2&" Lee"']]);
  assert.match(formulas.callFromClient('applySplitColumn', { sheetName: 'Data', column: 2, delimiter: ' ', hasHeaders: true, clearOriginal: true }).error, /holds formulas/);

  assert.match(rt.callFromClient('previewSplitColumn', { sheetName: 'Data', column: 9 }).error, /past the last column/);
  assert.match(rt.callFromClient('previewSplitColumn', { sheetName: 'Data', column: 1, maxParts: 80 }).error, /1 to 50/);
  assert.match(rt.callFromClient('previewSplitColumn', { sheetName: 'Data', column: 1, method: 'regex' }).error, /Enter the pattern/);
});

test('merge: order, separators, blanks, headers; clearing only touches the source columns and undo restores only those', () => {
  const rows = () => [
    ['First', 'Mid', 'Last', 'Note', 'Calc'],
    ['Ann', '', 'Lee', 'keep', '=D2&"!"'],
    ['Bob', 'J', 'Ray', 'me', '=D3&"!"'],
    [new Date(Date.UTC(2026, 0, 5)), 'x', "'007", '', ''],
  ];
  const rt = sheetWith(rows(), { timeZone: 'Etc/UTC' });
  const preview = rt.callFromClient('previewMergeColumns', { sheetName: 'Data', columns: [3, 1], separator: ', ', hasHeaders: true });
  assert.deepEqual(preview.sample.map(s => s.value), ['Lee, Ann', 'Ray, Bob', '007, 2026-01-05']);
  assert.equal(preview.header, 'Last, First');
  assert.equal(preview.newColumn, 'D');

  const result = rt.callFromClient('applyMergeColumns', { sheetName: 'Data', columns: [1, 2, 3], separator: ' ', hasHeaders: true, header: 'Full name' });
  assert.equal(result.success, true, result.error);
  assert.deepEqual(rt.values('Data')[0].slice(0, 5), ['First', 'Mid', 'Last', 'Full name', 'Note']);
  assert.deepEqual(column(rt, 'Data', 3).slice(1), ['Ann Lee', 'Bob J Ray', '2026-01-05 x 007'], 'blanks are skipped, dates read as dates');
  assert.equal(rt.formulas('Data').length, 2, 'the formula cells next to the new column are kept (Sheets re-points their references)');
  rt.callFromClient('undoLastOperation');
  assert.deepEqual(rt.values('Data')[0], ['First', 'Mid', 'Last', 'Note', 'Calc'], 'undo removes the new column again');
  assert.deepEqual([isoOf(rt.values('Data')[3][0]), rt.values('Data')[3][2], rt.values('Data')[1][3]], ['2026-01-05T00:00:00.000Z', '007', 'keep']);
  assert.deepEqual(rt.formulas('Data').map(f => f.formula), ['=D2&"!"', '=D3&"!"']);

  const keepBlanks = sheetWith(rows(), { timeZone: 'Etc/UTC' });
  keepBlanks.callFromClient('applyMergeColumns', { sheetName: 'Data', columns: [1, 2, 3], separator: '-', skipEmpty: false, hasHeaders: true });
  assert.equal(keepBlanks.values('Data')[1][3], 'Ann--Lee');

  // The merged text is text: "007 1" stays text and nothing becomes a formula.
  const text = sheetWith([['A', 'B'], ["'=1", "'+2"], ["'007", "'1"]]);
  text.callFromClient('applyMergeColumns', { sheetName: 'Data', columns: [1, 2], separator: ' ', hasHeaders: true });
  assert.deepEqual(column(text, 'Data', 2).slice(1), ['=1 +2', '007 1']);
  assert.deepEqual(text.formulas('Data'), []);

  // Clearing the sources: only those columns, and undo puts only those back.
  const clear = sheetWith([['First', 'Keep', 'Last'], ['Ann', 'k1', 'Lee'], ['Bob', 'k2', 'Ray']]);
  clear.callFromClient('applyMergeColumns', { sheetName: 'Data', columns: [1, 3], hasHeaders: true, clearSources: true });
  assert.deepEqual(clear.values('Data').slice(1), [['', 'k1', '', 'Ann Lee'], ['', 'k2', '', 'Bob Ray']]);
  clear.eval(`${range(clear, 'Data', 'B2')}.setValue('edited since')`);
  clear.callFromClient('undoLastOperation');
  assert.deepEqual(clear.values('Data').slice(1), [['Ann', 'edited since', 'Lee'], ['Bob', 'k2', 'Ray']], 'the column between the sources is not rewritten by undo');

  const formulas = sheetWith(rows(), { timeZone: 'Etc/UTC' });
  assert.match(formulas.callFromClient('applyMergeColumns', { sheetName: 'Data', columns: [4, 5], hasHeaders: true, clearSources: true }).error, /holds formulas/);

  assert.match(rt.callFromClient('previewMergeColumns', { sheetName: 'Data', columns: [1] }).error, /at least two different columns/);
  assert.match(rt.callFromClient('previewMergeColumns', { sheetName: 'Data', columns: [1, 1] }).error, /at least two different columns/);
  assert.match(rt.callFromClient('previewMergeColumns', { sheetName: 'Data', columns: [1, 9] }).error, /past the last column/);
  assert.match(rt.callFromClient('previewMergeColumns', { sheetName: 'Data', columns: [1, 0] }).error, /not a column number/);
});

test('undo: text, formulas and spilled cells come back exactly; the list is pruned; clearing asks first', () => {
  const rt = sheetWith([
    ['Code', 'Mirror', 'Typed'],
    ['abc', '=ARRAYFORMULA(A2:A3)', "'=1+1"],
    ['def', 'def', "'02134"],
    ['ghi', '=A4', 'x'],
  ]);
  const before = plain(rt.values('Data'));
  rt.callFromClient('applyFindReplace', { scope: sheet(), find: '[a-z]', replaceWith: 'Z', useRegex: true, skipHeaderRow: true });
  assert.equal(rt.values('Data')[1][0], 'ZZZ');
  assert.equal(rt.values('Data')[2][1], 'def', 'the array formula\'s spill is not touched by the change');
  assert.equal(rt.values('Data')[1][2], '=1+1', 'text that looks like a formula stays text');
  const undone = rt.callFromClient('undoLastOperation');
  assert.equal(undone.success, true, undone.error);
  assert.deepEqual(plain(rt.values('Data')), before);
  assert.deepEqual(rt.formulas('Data').map(f => f.formula), ['=ARRAYFORMULA(A2:A3)', '=A4'], 'formulas are restored as formulas');
  assert.equal(rt.values('Data')[2][2], '02134', 'a text code is restored as text');
  assert.equal(rt.values('Data')[1][2], '=1+1', 'and so is text that looks like a formula');
  assert.equal(rt.callFromClient('undoLastOperation').error, 'There is nothing left to undo.');

  const history = rt.callFromClient('getUndoHistory');
  assert.equal(history.snapshots.length, 1);
  assert.equal(history.snapshots[0].restored, true);
  assert.equal(history.snapshots[0].label, 'Find and replace');
  assert.match(history.snapshots[0].created, /^\d{4}-\d{2}-\d{2}T/);

  const many = sheetWith([['v'], ['a']]);
  for (let i = 0; i < 12; i++) many.callFromClient('applyFindReplace', { scope: sheet(), find: i % 2 ? 'b' : 'a', replaceWith: i % 2 ? 'a' : 'b', skipHeaderRow: true });
  assert.equal(many.callFromClient('getUndoHistory').snapshots.length, 10, 'only the newest ten undo points are kept');
  assert.equal(many.callFromClient('getUndoHistory').snapshots[0].id, 'UNDO-12', 'ids are never reissued');

  many.state.alerts.length = 0;
  const cleared = many.callFromClient('clearUndoHistory');
  assert.equal(cleared.success, true);
  assert.match(many.state.alerts[0].prompt, /throws away every stored undo point, including 10 that have not been used/);
  assert.equal(many.callFromClient('undoLastOperation').success, false);
  const declined = sheetWith([['v'], ['a']], { uiResponses: { alert: ['YES', 'NO'] } });
  declined.callFromClient('applyFindReplace', { scope: sheet(), find: 'a', replaceWith: 'b', skipHeaderRow: true });
  assert.equal(declined.callFromClient('clearUndoHistory').success, false);
  assert.equal(declined.callFromClient('getUndoHistory').snapshots.length, 1);
});

test('undo: the newest change wins whichever way it was made, in the sidebar and in the menu', () => {
  const rt = sheetWith([['Name', 'Note'], ['  ann ', 'x'], ['bob', 'y']], { uiResponses: { alert: 'YES' } });
  rt.callFromClient('applyCleaningRules', [{ type: 'trimWhitespace', name: 'Trim whitespace', enabled: true, config: {} }]);
  rt.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'upper', skipHeaderRow: true });
  assert.deepEqual(column(rt, 'Data', 0), ['Name', 'ANN', 'BOB']);
  const info = rt.callFromClient('getUndoInfo');
  assert.equal(info.kind, 'snapshot');
  assert.equal(info.operation, 'Case conversion');
  assert.equal(info.count, 2);

  rt.call('undoLastCleanFromMenu');
  assert.match(rt.state.alerts.at(-1).prompt, /^Put back the values that "Case conversion" replaced \(Data, /);
  assert.deepEqual(column(rt, 'Data', 0), ['Name', 'ann', 'bob']);
  assert.equal(rt.callFromClient('getUndoInfo').kind, 'backup');

  const result = rt.callFromClient('undoLastCleaning');
  assert.match(result.message, /^Restored "Data" to how it was before "Trim whitespace"/);
  assert.deepEqual(column(rt, 'Data', 0), ['Name', '  ann ', 'bob']);
  assert.equal(rt.callFromClient('getUndoInfo').available, false);
  assert.throws(() => rt.callFromClient('undoLastCleaning'), /There is nothing to undo/);

  rt.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'upper', skipHeaderRow: true });
  assert.equal(rt.callFromClient('undoLastCleaning').success, true, 'the sidebar button undoes a Tools change too');
  assert.deepEqual(column(rt, 'Data', 0), ['Name', '  ann ', 'bob']);
  assert.ok(rt.callFromClient('getCleaningLogs').some(entry => entry.operation === 'Undo'));
});

test('Tools follow the Settings: no question when turned off, no undo point when backups are off, fail closed when it cannot be stored', () => {
  const rows = () => [['v'], ['a'], ['b']];
  const asked = sheetWith(rows());
  asked.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'upper', skipHeaderRow: true });
  assert.match(asked.state.alerts[0].prompt, /This overwrites 2 cell value\(s\) in these sheets:\n\n• Data — 3 rows\n\nContinue\?/);

  const declined = sheetWith(rows(), { uiResponses: { alert: 'NO' } });
  const cancelled = declined.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'upper', skipHeaderRow: true });
  assert.deepEqual([cancelled.success, cancelled.cancelled], [false, true]);
  assert.deepEqual(declined.values('Data'), rows());
  assert.deepEqual(hiddenSheets(declined), [], 'no undo point for a change that was not made');

  const quiet = sheetWith(rows(), { uiResponses: { alert: 'NO' } });
  quiet.callFromClient('saveSettings', { confirmActions: false });
  assert.equal(quiet.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'upper', skipHeaderRow: true }).success, true);
  assert.equal(quiet.state.alerts.length, 0, 'asking is switched off');
  assert.deepEqual(column(quiet, 'Data', 0), ['v', 'A', 'B']);

  const noBackups = sheetWith(rows());
  noBackups.callFromClient('saveSettings', { autoBackup: false, confirmActions: false });
  const result = noBackups.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'upper', skipHeaderRow: true });
  assert.equal(result.success, true);
  assert.equal(result.undoAvailable, false);
  assert.equal(result.undoUnavailableReason, 'Backups are turned off in Settings.');
  assert.deepEqual(hiddenSheets(noBackups), []);
  assert.equal(noBackups.callFromClient('getUndoInfo').available, false);

  // An undo point that cannot be stored: nothing is changed, and the message says how to proceed.
  const big = 'x'.repeat(120);
  const bigRows = [['v'], ...Array.from({ length: 12000 }, () => [big])];
  const refused = sheetWith(bigRows, { uiResponses: { alert: 'YES' } });
  const outcome = refused.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'upper', skipHeaderRow: true });
  assert.equal(outcome.success, false);
  assert.match(outcome.error, /^Nothing was changed\. The selected data is larger than/);
  assert.match(outcome.error, /Turn off "Save a backup copy before changing data"/);
  assert.equal(refused.values('Data')[1][0], big);

  // Every change is listed in the History tab.
  const logged = sheetWith(rows(), { uiResponses: { alert: 'YES' } });
  logged.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'upper', skipHeaderRow: true });
  logged.callFromClient('applySplitColumn', { sheetName: 'Data', column: 1, delimiter: ',', hasHeaders: true });
  assert.deepEqual(logged.callFromClient('getCleaningLogs').map(entry => entry.operation), ['Split column', 'Case conversion']);
  const off = sheetWith(rows(), { uiResponses: { alert: 'YES' } });
  off.callFromClient('saveSettings', { logOperations: false });
  off.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'upper', skipHeaderRow: true });
  assert.deepEqual(off.callFromClient('getCleaningLogs'), []);
});

test('another editor holding the lock gets a message and nothing is changed', () => {
  const rt = sheetWith([['v'], ['a']], { uiResponses: { alert: 'YES' } });
  rt.eval(`(() => {
    const real = LockService.getDocumentLock;
    LockService.getDocumentLock = () => {
      const lock = real.call(LockService);
      lock.tryLock = () => false;
      return lock;
    };
  })()`);
  const result = rt.callFromClient('applyCaseChange', { scope: sheet(), caseTarget: 'upper', skipHeaderRow: true });
  assert.equal(result.success, false);
  assert.match(result.error, /Another CleanSheet change is running/);
  assert.deepEqual(column(rt, 'Data', 0), ['v', 'a']);
  assert.equal(rt.callFromClient('applySplitColumn', { sheetName: 'Data', column: 1, delimiter: ',', hasHeaders: true }).success, false);
  assert.equal(rt.callFromClient('applyMergeColumns', { sheetName: 'Data', columns: [1, 1] }).success, false);
});

test('near duplicates: the menu finds "Acme Ltd" and "Acme Limited"; the report never replaces a sheet that is not its own', () => {
  const rows = [['Customer', 'Amount'], ['Acme Ltd', 1], ['Beta Corp', 2], ['Acme Limited', 3], ['acme  ltd.', 4], ['=IMPORTXML("x")', 5], ['1/2', 6]];
  const rt = sheetWith(rows, { spreadsheet: { name: 'T', sheets: { Data: rows, 'Near Duplicates': [['My own notes'], ['do not erase']] } }, uiResponses: { alert: 'OK' } });
  rt.select('Data!A1:B7');
  rt.call('findNearDuplicatesFromMenu');
  const alert = rt.state.alerts.at(-1).prompt;
  assert.match(alert, /pair\(s\) at or above 85% similarity\. Written to the "Near Duplicates \(2\)" sheet\./);
  assert.match(alert, /Only the first selected column \(A\) was compared/);
  assert.match(alert, /1 pair\(s\) were identical apart from spacing or punctuation/);
  assert.deepEqual(rt.values('Near Duplicates'), [['My own notes'], ['do not erase']], 'a sheet that is not the report is left alone');

  const report = rt.values('Near Duplicates (2)');
  assert.deepEqual(report[0], ['Similarity %', 'Row A', 'Value A', 'Row B', 'Value B']);
  const pair = report.find(row => row[2] === 'Acme Ltd' && row[4] === 'Acme Limited');
  assert.ok(pair, 'the pair is listed');
  assert.ok(pair[0] >= 85);
  assert.deepEqual([pair[1], pair[3]], [2, 4], 'with the sheet rows of both values');
  assert.equal(rt.values('Data')[1][0], 'Acme Ltd', 'nothing is deleted');

  rt.call('findNearDuplicatesFromMenu');
  assert.deepEqual(rt.sheetNames().filter(n => n.startsWith('Near Duplicates')), ['Near Duplicates', 'Near Duplicates (2)'], 'running again refreshes the report instead of adding sheets');

  // Report cells are text: nothing copied from the data becomes a formula or a date.
  const texty = sheetWith([['Name'], ['=IMPORTXML("https://x")'], ['=IMPORTXML("https://y")']]);
  const found = texty.callFromClient('writeNearDuplicateReport', { scope: sheet(), column: 1, skipHeaderRow: true, threshold: 50 });
  assert.equal(found.success, true);
  assert.deepEqual(texty.formulas('Near Duplicates'), []);

  const algorithms = rt.callFromClient('getMatchAlgorithms');
  assert.deepEqual(algorithms.algorithms.map(a => a.id), ['levenshtein', 'jaroWinkler', 'tokenSet', 'tokenSort']);
  const scores = rt.callFromClient('compareAlgorithms', { left: 'Acme Ltd', right: 'Acme Limited' }).scores;
  assert.equal(scores.find(s => s.id === 'jaroWinkler').score, 93);
  assert.equal(scores.find(s => s.id === 'levenshtein').score, 67);
  assert.match(rt.callFromClient('compareAlgorithms', { left: '', right: 'x' }).error, /Enter two values/);

  const tooFew = sheetWith([['Name'], ['Ann']]);
  tooFew.select('Data!A1:A1');
  tooFew.call('findNearDuplicatesFromMenu');
  assert.match(tooFew.state.alerts.at(-1).prompt, /Highlight the column to compare first/);
  assert.match(rt.callFromClient('findNearDuplicates', { scope: { mode: 'allSheets' } }).error, /one range at a time/);
  assert.match(rt.callFromClient('findNearDuplicates', { scope: sheet(), threshold: 500 }).error, /between 1 and 100/);
  const many = sheetWith([['Name'], ...Array.from({ length: 2001 }, (_, i) => [`name ${i}`])]);
  assert.match(many.callFromClient('findNearDuplicates', { scope: sheet(), skipHeaderRow: true }).error, /at most 2,000 at a time/);
});

test('data quality: reports what cleaning cannot fix, ignores formulas, and keeps its sheet separate from yours', () => {
  const rows = [
    ['Email', 'Amount', 'Qty', 'Website', 'Joined', 'Note'],
    ['ada@example.com', 10, 3, 'https://a.example', new Date(Date.UTC(2026, 0, 5)), 'fine'],
    ['not an email', 'ten', -2, 'a.example', new Date(Date.UTC(1850, 0, 5)), 'has nbsp'],
    ['=A2', 5, 1, 'www.b.example', '', 'zero​width'],
  ];
  const rt = sheetWith(rows, { spreadsheet: { name: 'T', sheets: { Data: rows, 'Data Issues': [['Sheet', 'Cell', 'Column', 'Value', 'Needs attention because'], ['old', 'A1', '', '', 'old report']] } }, uiResponses: { alert: 'OK' }, timeZone: 'Etc/UTC' });
  rt.call('findDataIssuesFromMenu');
  assert.match(rt.state.alerts.at(-1).prompt, /^\d+ value\(s\) need a human decision\. Written to the "Data Issues" sheet\.$/);
  const report = rt.values('Data Issues');
  const issues = report.slice(1).map(row => `${row[1]}: ${row[4]}`);
  assert.deepEqual(issues, [
    'A3: Not a usable email address',
    'B3: Should be a number but is not',
    'C3: Negative count',
    'D3: Not a usable web address',
    'E3: Date is outside 1900-2200, which is usually a typo or a bad import',
    'F3: Contains an invisible space, so lookups on it will fail',
    'F4: Contains an invisible space, so lookups on it will fail',
  ]);
  assert.ok(!issues.some(line => line.startsWith('A4')), 'a formula\'s result is not judged');

  assert.equal(rt.callFromClient('writeDataIssuesReport', { scope: sheet(), skipHeaderRow: true }).success, true);
  assert.equal(rt.sheetNames().filter(n => n.startsWith('Data Issues')).length, 1, 'the report is refreshed in place');

  const found = rt.callFromClient('findDataIssues', { scope: sheet(), skipHeaderRow: true });
  assert.ok(found.issues.some(issue => issue.cell === 'C3' && issue.problem === 'Negative count'));
  assert.equal(typeof found.issues[0].value, 'string');
  assert.ok(found.issues.some(issue => issue.cell === 'E3' && issue.value === '1850-01-05'), 'dates are shown as text');

  const clean = sheetWith([['Email'], ['a@b.co']]);
  clean.call('findDataIssuesFromMenu');
  assert.equal(clean.values('Data Issues')[1][4], 'Nothing failed validation.');
  const foreign = sheetWith([['Email'], ['bad']], { spreadsheet: { name: 'T', sheets: { Data: [['Email'], ['bad']], 'Data Issues': [['mine'], ['keep']] } } });
  foreign.call('findDataIssuesFromMenu');
  assert.deepEqual(foreign.values('Data Issues'), [['mine'], ['keep']]);
  assert.equal(foreign.values('Data Issues (2)')[1][1], 'A2');
});

test('the owner\'s helpers for the sidebar return plain data', () => {
  const rt = sheetWith([['a']]);
  const locale = rt.callFromClient('getLocaleOptions');
  assert.deepEqual(locale.dateOrders.map(o => o.id), ['auto', 'DMY', 'MDY', 'YMD']);
  assert.deepEqual(locale.caseTargets.map(o => o.id), ['upper', 'lower', 'title', 'sentence']);
  assert.ok(locale.groupSeparators.some(o => o.id === 'space'));
  assert.equal(rt.callFromClient('getScopeOptions').success, true);
  assert.deepEqual(rt.state.clientProblems, []);
});
