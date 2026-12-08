/**
 * CleanOps — the column and value operations shared by CleanSheet and
 * DataCleanse: split, merge, find-and-replace across sheets, date and number
 * standardisation, and case conversion.
 *
 * Every one of them:
 *   • runs over a selection, a sheet, or every sheet (see DataOps.gs);
 *   • has a preview that reports what WOULD change and touches nothing;
 *   • asks for confirmation naming the sheets and row counts before writing;
 *   • stores an undo point of the values it is about to overwrite;
 *   • reads and writes whole blocks, never a cell at a time.
 *
 * Nothing here assumes a country. Date order (DMY / MDY / YMD), the decimal
 * separator and the digit-grouping separator are all chosen by the user, and an
 * ambiguous value is reported as ambiguous rather than guessed.
 */

// A preview never returns more than this many example changes.
var CLEANOPS_PREVIEW_LIMIT = 40;
// Two-digit years: 00-68 read as 2000-2068, 69-99 as 1969-1999 (the POSIX rule).
var CLEANOPS_YEAR_PIVOT = 69;
// Shown in the preview when a cell was skipped because it holds a formula.
var CLEANOPS_FORMULA_NOTE = 'Left alone: the cell holds a formula';
// Shown when a cell was skipped because an array formula (FILTER, QUERY, SPLIT...) fills it.
var CLEANOPS_ARRAY_NOTE = 'Left alone: the cell is filled by an array formula';

var CLEANOPS_MONTH_NAMES = [
  ['january', 'jan'], ['february', 'feb'], ['march', 'mar'], ['april', 'apr'],
  ['may', 'may'], ['june', 'jun'], ['july', 'jul'], ['august', 'aug'],
  ['september', 'sep'], ['october', 'oct'], ['november', 'nov'], ['december', 'dec']
];

/**
 * Everything the sidebar needs to build its locale pickers. Zero-argument and
 * never throws.
 */
function getLocaleOptions() {
  return {
    success: true,
    dateOrders: [
      { id: 'auto', label: 'Detect (only where unambiguous)', help: 'ISO dates and any date where one part is above 12. Anything still ambiguous is left alone and reported.' },
      { id: 'DMY', label: 'Day / Month / Year — 31/12/2026', help: 'Most of Europe, Africa, South America, South Asia, Oceania' },
      { id: 'MDY', label: 'Month / Day / Year — 12/31/2026', help: 'United States' },
      { id: 'YMD', label: 'Year / Month / Day — 2026/12/31', help: 'China, Japan, Korea, ISO 8601' }
    ],
    dateOutputs: [
      { id: 'yyyy-MM-dd', label: '2026-12-31 (ISO 8601)' },
      { id: 'dd/MM/yyyy', label: '31/12/2026' },
      { id: 'MM/dd/yyyy', label: '12/31/2026' },
      { id: 'dd.MM.yyyy', label: '31.12.2026' },
      { id: 'dd-MM-yyyy', label: '31-12-2026' },
      { id: 'yyyy/MM/dd', label: '2026/12/31' }
    ],
    decimalSeparators: [
      { id: '.', label: 'Point — 1234.56' },
      { id: ',', label: 'Comma — 1234,56' }
    ],
    groupSeparators: [
      { id: 'none', label: 'None — 1234567' },
      { id: ',', label: 'Comma — 1,234,567' },
      { id: '.', label: 'Point — 1.234.567' },
      { id: 'space', label: 'Space — 1 234 567' },
      { id: "'", label: "Apostrophe — 1'234'567" }
    ],
    caseTargets: [
      { id: 'upper', label: 'UPPER CASE' },
      { id: 'lower', label: 'lower case' },
      { id: 'title', label: 'Title Case' },
      { id: 'sentence', label: 'Sentence case' }
    ]
  };
}

/* ------------------------------------------------------------------ dates */

function cleanOpsMonthFromName_(text) {
  var lowered = String(text || '').toLowerCase().replace(/\.$/, '');
  for (var i = 0; i < CLEANOPS_MONTH_NAMES.length; i++) {
    if (lowered === CLEANOPS_MONTH_NAMES[i][0] || lowered === CLEANOPS_MONTH_NAMES[i][1]) {
      return i + 1;
    }
  }
  return 0;
}

function cleanOpsExpandYear_(year) {
  if (year >= 100) return year;
  return year < CLEANOPS_YEAR_PIVOT ? 2000 + year : 1900 + year;
}

/**
 * A calendar day as midnight in the spreadsheet's own time zone, or null when the day does not
 * exist. Building it with new Date(y, m, d) would use the script's time zone (the manifest pins
 * UTC), which puts the date on the wrong day for spreadsheets 12 or more hours ahead of UTC.
 */
function cleanOpsBuildDate_(year, month, day) {
  if (!year || !month || !day) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  var check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  var text = ('0000' + year).slice(-4) + '-' + ('0' + month).slice(-2) + '-' + ('0' + day).slice(-2);
  return Utilities.parseDate(text, cleanOpsTimeZone_(), 'yyyy-MM-dd');
}

/**
 * Parses a cell into a Date using the day/month order the USER chose.
 *
 * Returns { date } on success, { ambiguous: true } when the value looks like a
 * date but the order cannot be settled, or { skipped: true } when it is not a
 * date at all. It never picks an order on the user's behalf.
 */
function cleanOpsParseDate_(value, order) {
  if (dataOpsIsDate_(value)) {
    return isNaN(value.getTime()) ? { skipped: true } : { date: value };
  }
  if (value === '' || value === null || value === undefined) return { skipped: true };
  if (typeof value === 'number') return { skipped: true };

  var text = String(value).trim();
  if (!text) return { skipped: true };

  // ISO 8601 first: unambiguous everywhere.
  var iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ][\d:.]+.*)?$/.exec(text);
  if (iso) {
    var isoDate = cleanOpsBuildDate_(Number(iso[1]), Number(iso[2]), Number(iso[3]));
    return isoDate ? { date: isoDate } : { skipped: true };
  }

  // "31 Dec 2026" / "31 December 2026"
  var dayFirstName = /^(\d{1,2})[\s\-.]+([A-Za-z]{3,12})\.?[\s\-.,]+(\d{2,4})$/.exec(text);
  if (dayFirstName) {
    var monthA = cleanOpsMonthFromName_(dayFirstName[2]);
    var builtA = cleanOpsBuildDate_(cleanOpsExpandYear_(Number(dayFirstName[3])), monthA, Number(dayFirstName[1]));
    return builtA ? { date: builtA } : { skipped: true };
  }

  // "Dec 31, 2026" / "December 31 2026"
  var monthFirstName = /^([A-Za-z]{3,12})\.?[\s\-.]+(\d{1,2})(?:st|nd|rd|th)?[\s\-.,]+(\d{2,4})$/.exec(text);
  if (monthFirstName) {
    var monthB = cleanOpsMonthFromName_(monthFirstName[1]);
    var builtB = cleanOpsBuildDate_(cleanOpsExpandYear_(Number(monthFirstName[3])), monthB, Number(monthFirstName[2]));
    return builtB ? { date: builtB } : { skipped: true };
  }

  // Three numbers separated by / - . or space.
  var numeric = /^(\d{1,4})[\/\-. ](\d{1,2})[\/\-. ](\d{1,4})$/.exec(text);
  if (!numeric) return { skipped: true };

  var first = Number(numeric[1]);
  var middle = Number(numeric[2]);
  var last = Number(numeric[3]);
  var built;

  // A four-digit leading part can only be a year.
  if (numeric[1].length === 4) {
    built = cleanOpsBuildDate_(first, middle, last);
    return built ? { date: built } : { skipped: true };
  }
  // A four-digit trailing part is the year; the order decides the other two.
  var trailingYear = numeric[3].length === 4;

  if (order === 'YMD') {
    built = cleanOpsBuildDate_(cleanOpsExpandYear_(first), middle, last);
    return built ? { date: built } : { skipped: true };
  }
  if (order === 'DMY') {
    built = cleanOpsBuildDate_(cleanOpsExpandYear_(last), middle, first);
    return built ? { date: built } : { skipped: true };
  }
  if (order === 'MDY') {
    built = cleanOpsBuildDate_(cleanOpsExpandYear_(last), first, middle);
    return built ? { date: built } : { skipped: true };
  }

  // 'auto': settle it only when the numbers themselves settle it.
  if (first > 12 && middle <= 12) {
    built = cleanOpsBuildDate_(cleanOpsExpandYear_(last), middle, first);
    return built ? { date: built } : { skipped: true };
  }
  if (middle > 12 && first <= 12) {
    built = cleanOpsBuildDate_(cleanOpsExpandYear_(last), first, middle);
    return built ? { date: built } : { skipped: true };
  }
  if (!trailingYear && first > 31) {
    built = cleanOpsBuildDate_(cleanOpsExpandYear_(first), middle, last);
    return built ? { date: built } : { skipped: true };
  }
  return { ambiguous: true };
}

function cleanOpsFormatDate_(date, pattern, timeZone) {
  return Utilities.formatDate(date, timeZone, pattern || 'yyyy-MM-dd');
}

/* ---------------------------------------------------------------- numbers */

function cleanOpsGroupCharacter_(id) {
  if (id === 'space') return ' ';
  if (id === 'none' || id === undefined || id === null) return '';
  return String(id);
}

/**
 * Parses a cell into a number using the separators the USER chose.
 *
 * Only text that is clearly a number is read: digits, the chosen decimal separator, the chosen
 * digit grouping in groups of three, a sign, a currency symbol, parentheses for a negative and a
 * trailing percent sign. "555-123-4567", "2024-06-15" and "12-34" are not numbers and are left
 * alone, and so are codes with leading zeros ("02134", "007"), which would lose their zeros.
 *
 * Returns { number, percent, symbol, decimals } or { skipped: true } (with a note when it
 * matters).
 */
function cleanOpsParseNumber_(value, decimalSeparator, groupSeparator) {
  if (typeof value === 'number') {
    return isNaN(value) ? { skipped: true } : { number: value, decimals: 0, fromNumber: true };
  }
  if (value === '' || value === null || value === undefined || dataOpsIsDate_(value)) {
    return { skipped: true };
  }

  var text = String(value).replace(/[\u00a0\u202f\u2009]/g, ' ').trim();
  if (!text || text.length > 40) return { skipped: true };

  var negative = false;
  var percent = false;
  var symbol = '';

  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.substring(1, text.length - 1).trim();
  }
  var currency = /[$\u20ac\u00a3\u00a5\u20b9\u20a6]/.exec(text);
  if (currency) {
    symbol = currency[0];
    text = text.replace(/[$\u20ac\u00a3\u00a5\u20b9\u20a6]/g, '').trim();
  }
  if (/%$/.test(text)) {
    percent = true;
    text = text.substring(0, text.length - 1).trim();
  }
  if (/^[+-]/.test(text)) {
    if (text.charAt(0) === '-') negative = !negative;
    text = text.substring(1).trim();
  }

  var decimal = decimalSeparator === ',' ? ',' : '.';
  var group = cleanOpsGroupCharacter_(groupSeparator);
  var escapeCharacter = function (character) { return character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); };
  var integerPart = group ? '\\d{1,3}(?:' + escapeCharacter(group) + '\\d{3})+|\\d+' : '\\d+';
  var pattern = new RegExp('^(' + integerPart + ')?(?:' + escapeCharacter(decimal) + '(\\d+))?$');
  var match = pattern.exec(text);
  if (!text || !match || (!match[1] && !match[2])) return { skipped: true };

  var whole = (match[1] || '0').split(group || '\u0000').join('');
  var fraction = match[2] || '';
  if (whole.length > 1 && whole.charAt(0) === '0') {
    return { skipped: true, note: 'Left alone: looks like a code with leading zeros' };
  }
  if (whole.length + fraction.length > 15) return { skipped: true };

  var parsed = Number(whole + (fraction ? '.' + fraction : ''));
  if (isNaN(parsed)) return { skipped: true };
  if (negative) parsed = -Math.abs(parsed);
  if (percent) parsed = Number((parsed / 100).toPrecision(15));

  return { number: parsed, percent: percent, symbol: symbol, decimals: fraction.length };
}

function cleanOpsFormatNumber_(number, decimals, decimalSeparator, groupSeparator) {
  var places = decimals === undefined || decimals === null ? 2 : Number(decimals);
  if (isNaN(places) || places < 0) places = 0;
  if (places > 10) places = 10;
  var fixed = Math.abs(number).toFixed(places);
  var parts = fixed.split('.');
  var whole = parts[0];
  var fraction = parts.length > 1 ? parts[1] : '';

  var group = cleanOpsGroupCharacter_(groupSeparator);
  if (group) {
    var grouped = '';
    var count = 0;
    for (var i = whole.length - 1; i >= 0; i--) {
      grouped = whole.charAt(i) + grouped;
      count++;
      if (count % 3 === 0 && i > 0) grouped = group + grouped;
    }
    whole = grouped;
  }

  var decimal = decimalSeparator === ',' ? ',' : '.';
  var text = fraction ? whole + decimal + fraction : whole;
  return number < 0 ? '-' + text : text;
}

/* ------------------------------------------------------------------- case */

/**
 * Changes the case of a text. The same rules as the Convert case rule on the Clean tab, so a
 * name is written the same way whichever way it was cleaned ("mary-jane o'neil" becomes
 * "Mary-Jane O'Neil").
 */
function cleanOpsChangeCase_(text, target) {
  return convertCaseText_(String(text), target);
}

/* --------------------------------------------------- the transform harness */

/**
 * Runs a cell transform over a scope and reports what would change.
 *
 * transform(value, context) returns:
 *   { value: newValue }                 the cell changes
 *   { value: newValue, format: 'x' }    ... and gets this number format
 *   { skip: true }                      the cell is left alone
 *   { note: 'text', skip: true }        left alone, and counted under that note
 *
 * Nothing is written here. Callers hand the result to cleanOpsCommit_, which writes only the
 * cells that changed, so everything else in the range keeps its exact content and formatting.
 *
 * Two kinds of cell are never offered to the transform:
 *   - formula cells (getValues gives a formula's RESULT, so writing it back would freeze it);
 *   - cells an array formula fills (writing into them replaces the spilled result and breaks the
 *     formula with #REF!).
 * Both are recorded in the undo information in a form that restores them exactly (or not at all).
 */
function cleanOpsPlan_(scope, transform) {
  var targets = dataOpsTargets_(scope);
  var reads = dataOpsReadTargets_(targets);
  var plan = { blocks: [], changes: [], changedCells: 0, formattedCells: 0, scannedCells: 0, notes: {}, targets: [] };

  for (var t = 0; t < reads.length; t++) {
    var target = reads[t].target;
    var values = reads[t].values;
    var formulas = reads[t].formulas || [];
    var formats = reads[t].formats || [];
    var spill = dataOpsSpillCells_(formulas);
    var startRow = target.range.getRow();
    var startColumn = target.range.getColumn();
    var before = [];
    var changed = [];

    for (var r = 0; r < values.length; r++) {
      var beforeRow = [];
      for (var c = 0; c < values[r].length; c++) {
        var original = values[r][c];
        plan.scannedCells++;

        var formula = formulas[r] ? formulas[r][c] : '';
        if (formula) {
          beforeRow.push({ f: formula });
          plan.notes[CLEANOPS_FORMULA_NOTE] = (plan.notes[CLEANOPS_FORMULA_NOTE] || 0) + 1;
          continue;
        }
        if (spill[r + ':' + c]) {
          beforeRow.push({ s: 1 });
          plan.notes[CLEANOPS_ARRAY_NOTE] = (plan.notes[CLEANOPS_ARRAY_NOTE] || 0) + 1;
          continue;
        }

        var outcome = transform(original, {
          sheetName: target.sheetName,
          row: startRow + r,
          column: startColumn + c,
          format: formats[r] ? formats[r][c] : ''
        });

        beforeRow.push(original);

        if (outcome && outcome.note) {
          plan.notes[outcome.note] = (plan.notes[outcome.note] || 0) + 1;
        }

        if (!outcome || outcome.skip || outcome.value === undefined || outcome.value === original) continue;

        var format = outcome.format && outcome.format !== (formats[r] ? formats[r][c] : '') ? outcome.format : '';
        changed.push({
          row: startRow + r,
          col: startColumn + c,
          value: outcome.value,
          format: format,
          plainText: !format && formats[r] && formats[r][c] === '@'
        });
        plan.changedCells++;
        if (format) plan.formattedCells++;
        if (plan.changes.length < CLEANOPS_PREVIEW_LIMIT) {
          plan.changes.push({
            sheetName: target.sheetName,
            cell: dataOpsCellAddress_(startRow + r, startColumn + c),
            before: cleanOpsDisplay_(original),
            after: cleanOpsDisplay_(outcome.value)
          });
        }
      }
      before.push(beforeRow);
    }

    plan.targets.push({
      sheetName: target.sheetName,
      a1: target.a1,
      rows: target.rows,
      columns: target.columns
    });

    if (changed.length) {
      plan.blocks.push({
        sheet: target.sheet,
        sheetName: target.sheetName,
        row: startRow,
        column: startColumn,
        before: before,
        changed: changed
      });
    }
  }

  return plan;
}

function cleanOpsDisplay_(value) {
  if (dataOpsIsDate_(value)) {
    return Utilities.formatDate(value, cleanOpsTimeZone_(), 'yyyy-MM-dd');
  }
  if (value === null || value === undefined) return '';
  return String(value);
}

function cleanOpsTimeZone_() {
  try {
    return SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  } catch (error) {
    return Session.getScriptTimeZone(); // no active spreadsheet: nothing better exists
  }
}

/**
 * Turns a plan into a preview payload for the sidebar.
 */
function cleanOpsPreviewResult_(plan, label) {
  var noteList = [];
  for (var key in plan.notes) {
    if (Object.prototype.hasOwnProperty.call(plan.notes, key)) {
      noteList.push({ note: key, count: plan.notes[key] });
    }
  }
  return {
    success: true,
    operation: label,
    changedCells: plan.changedCells,
    scannedCells: plan.scannedCells,
    targets: plan.targets,
    sheetCount: plan.targets.length,
    shown: plan.changes.length,
    truncated: plan.changedCells > plan.changes.length,
    changes: plan.changes,
    notes: noteList
  };
}

/**
 * Confirms, stores an undo point, then writes only the cells that changed (number formats first,
 * so a text-formatted cell can receive a number or a date). Text is written as text, so a ZIP code
 * stays "02134" and nothing becomes a formula.
 *
 * Follows two settings: "Ask before changing data" (the confirmation) and "Save a backup copy
 * before changing data" (the undo point; when it is on and the point cannot be stored, nothing
 * is changed).
 */
function cleanOpsCommit_(plan, label) {
  if (plan.changedCells === 0) {
    return { success: true, changedCells: 0, message: 'Nothing matched, so nothing was changed.' };
  }

  var settings = getSettings();
  var confirmTargets = [];
  var snapshotBlocks = [];
  var i;

  for (i = 0; i < plan.blocks.length; i++) {
    confirmTargets.push({ name: plan.blocks[i].sheetName, rows: plan.blocks[i].before.length });
    snapshotBlocks.push({
      kind: 'values',
      sheetName: plan.blocks[i].sheetName,
      row: plan.blocks[i].row,
      column: plan.blocks[i].column,
      values: plan.blocks[i].before
    });
  }

  var confirmation = dataOpsConfirmDestructive_(
    label,
    'This overwrites ' + plan.changedCells + ' cell value(s) in these sheets:',
    confirmTargets
  );
  if (!confirmation.proceed) {
    return { success: false, cancelled: true, error: confirmation.message };
  }

  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(10000)) {
    return { success: false, error: 'Another CleanSheet change is running in this spreadsheet. Try again in a moment.' };
  }
  try {
    var snapshot = { saved: false, reason: 'Backups are turned off in Settings.' };
    if (settings.autoBackup) {
      snapshot = dataOpsSaveSnapshot_(label, snapshotBlocks);
      if (!snapshot.saved) {
        return {
          success: false,
          error: 'Nothing was changed. ' + snapshot.reason +
            ' Turn off "Save a backup copy before changing data" in Settings to go ahead without an undo point.'
        };
      }
    }

    for (i = 0; i < plan.blocks.length; i++) {
      var block = plan.blocks[i];
      var withFormat = block.changed.filter(function (cell) { return cell.format; });
      writeCells_(block.sheet, withFormat, function (range, grid) {
        range.setNumberFormats(grid.map(function (line) { return line.map(function (cell) { return cell.format; }); }));
      });
      writeCells_(block.sheet, block.changed, function (range, grid) {
        range.setValues(grid.map(function (line) {
          return line.map(function (cell) { return toCellInput_(cell.value, cell.plainText); });
        }));
      });
    }
    SpreadsheetApp.flush();

    var message = 'Changed ' + plan.changedCells + ' cell(s) across ' + confirmTargets.length + ' sheet(s).';
    if (plan.formattedCells) {
      message += ' A number format was set on ' + plan.formattedCells + ' of them; undo restores values, not number formats.';
    }
    logOperation_(label, message, confirmTargets.map(function (target) { return target.name; }).join(', '), settings);

    return {
      success: true,
      changedCells: plan.changedCells,
      scannedCells: plan.scannedCells,
      sheets: confirmTargets.length,
      undoId: snapshot.saved ? snapshot.id : '',
      undoAvailable: snapshot.saved === true,
      undoUnavailableReason: snapshot.saved ? '' : snapshot.reason,
      message: message
    };
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------- case conversion */

/**
 * What a value looks like, judged from the value itself.
 *
 * Case conversion treated every cell as prose, so title-casing a column of
 * addresses produced Ada@Example.Com — a mangled address that still looks
 * plausible. An email is not prose: its local part can be case-sensitive and
 * the domain is conventionally lower case. A URL is not prose either.
 *
 * Only shapes that are unambiguous are named. Anything else is 'text' and is
 * cased exactly as the user asked.
 */
function cleanOpsValueKind_(value) {
  var text = String(value == null ? '' : value).trim();
  if (!text) return 'text';
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return 'email';
  if (/^(https?:\/\/|www\.)\S+$/i.test(text)) return 'url';
  return 'text';
}

var CLEANOPS_EMAIL_NOTE = 'Lower-cased instead: the cell holds an email address';
var CLEANOPS_URL_NOTE = 'Left alone: the cell holds a web address';

function cleanOpsCasePlan_(config) {
  var target = (config && config.caseTarget) || 'lower';
  var headerRows = config && config.skipHeaderRow ? 1 : 0;
  // On by default: mangling an address is a worse outcome than ignoring the
  // requested case for one cell. The sidebar can turn it off explicitly.
  var respectKinds = !(config && config.ignoreColumnTypes === true);

  return cleanOpsPlan_(config.scope, function (value, context) {
    if (typeof value !== 'string') return { skip: true };
    if (!value.trim()) return { skip: true };
    if (headerRows && context.row === 1) return { skip: true };

    if (respectKinds) {
      var kind = cleanOpsValueKind_(value);
      if (kind === 'url') {
        return { skip: true, note: CLEANOPS_URL_NOTE };
      }
      if (kind === 'email') {
        var lowered = value.toLowerCase();
        if (lowered === value) return { skip: true, note: CLEANOPS_EMAIL_NOTE };
        return { value: lowered, note: CLEANOPS_EMAIL_NOTE };
      }
    }

    var converted = cleanOpsChangeCase_(value, target);
    return converted === value ? { skip: true } : { value: converted };
  });
}

function previewCaseChange(config) {
  try {
    return cleanOpsPreviewResult_(cleanOpsCasePlan_(config), 'Case conversion');
  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

function applyCaseChange(config) {
  try {
    return cleanOpsCommit_(cleanOpsCasePlan_(config), 'Case conversion');
  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

/* ------------------------------------------------------ date standardising */

function cleanOpsDatePlan_(config) {
  var order = (config && config.inputOrder) || 'auto';
  var pattern = (config && config.outputFormat) || 'yyyy-MM-dd';
  var writeRealDates = !(config && config.outputAsText);
  var timeZone = cleanOpsTimeZone_();
  var headerRows = config && config.skipHeaderRow ? 1 : 0;

  return cleanOpsPlan_(config.scope, function (value, context) {
    if (headerRows && context.row === 1) return { skip: true };
    var parsed = cleanOpsParseDate_(value, order);

    if (parsed.ambiguous) {
      return { skip: true, note: 'Ambiguous — could be day/month or month/day; choose an order above' };
    }
    if (parsed.skipped || !parsed.date) return { skip: true };

    if (writeRealDates) {
      if (dataOpsIsDate_(value)) return { skip: true };
      // Real dates need a display format, or Sheets shows the serial number.
      return { value: parsed.date, format: pattern };
    }

    var formatted = cleanOpsFormatDate_(parsed.date, pattern, timeZone);
    return formatted === value ? { skip: true } : { value: formatted };
  });
}

function previewStandardizeDates(config) {
  try {
    return cleanOpsPreviewResult_(cleanOpsDatePlan_(config), 'Date standardisation');
  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

function applyStandardizeDates(config) {
  try {
    return cleanOpsCommit_(cleanOpsDatePlan_(config), 'Date standardisation');
  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

/* ---------------------------------------------------- number standardising */

function cleanOpsNumberPlan_(config) {
  var decimalIn = (config && config.inputDecimal) || '.';
  var groupIn = config && config.inputGroup !== undefined ? config.inputGroup : 'none';
  var writeRealNumbers = !(config && config.outputAsText);
  var decimals = config && config.decimalPlaces !== undefined && config.decimalPlaces !== ''
    ? Number(config.decimalPlaces) : 2;
  if (isNaN(decimals) || decimals < 0) decimals = 0;
  if (decimals > 10) decimals = 10;
  var decimalOut = (config && config.outputDecimal) || '.';
  var groupOut = config && config.outputGroup !== undefined ? config.outputGroup : 'none';
  var headerRows = config && config.skipHeaderRow ? 1 : 0;
  var zeros = decimals > 0 ? '.' + new Array(decimals + 1).join('0') : '';

  return cleanOpsPlan_(config.scope, function (value, context) {
    if (headerRows && context.row === 1) return { skip: true };
    var parsed = cleanOpsParseNumber_(value, decimalIn, groupIn);
    if (parsed.skipped || parsed.number === undefined) return parsed.note ? { skip: true, note: parsed.note } : { skip: true };

    if (writeRealNumbers) {
      // A percentage keeps its two extra decimals: 12.5% is 0.125, not 0.13.
      var places = decimals + (parsed.percent ? 2 : 0);
      var rounded = Number(parsed.number.toFixed(places));
      if (rounded === value) return { skip: true };
      // Text turned into a number gets a number format that shows it the way the text did.
      if (parsed.fromNumber) return { value: rounded };
      return { value: rounded, format: parsed.percent ? '0' + zeros + '%' : '0' + zeros };
    }

    var text = cleanOpsFormatNumber_(parsed.number, decimals, decimalOut, groupOut);
    return text === value ? { skip: true } : { value: text };
  });
}

function previewStandardizeNumbers(config) {
  try {
    return cleanOpsPreviewResult_(cleanOpsNumberPlan_(config), 'Number standardisation');
  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

function applyStandardizeNumbers(config) {
  try {
    return cleanOpsCommit_(cleanOpsNumberPlan_(config), 'Number standardisation');
  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

/* --------------------------------------------------- find and replace */

function cleanOpsEscapeRegex_(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanOpsFindRegex_(config) {
  var find = config && config.find !== undefined ? String(config.find) : '';
  if (!find) {
    throw new Error('Enter the text or pattern to find.');
  }

  if (config.useRegex && find.length > 200) {
    throw new Error('A regular expression can be at most 200 characters long.');
  }
  var source = config.useRegex ? find : cleanOpsEscapeRegex_(find);
  if (config.wholeWord) source = '\\b(?:' + source + ')\\b';

  var flags = 'g';
  if (!config.matchCase) flags += 'i';

  try {
    return new RegExp(source, flags);
  } catch (error) {
    throw new Error('That pattern is not valid: ' + error.message);
  }
}

function cleanOpsFindReplacePlan_(config) {
  var regex = cleanOpsFindRegex_(config);
  var replacement = config && config.replaceWith !== undefined ? String(config.replaceWith) : '';
  var headerRows = config && config.skipHeaderRow ? 1 : 0;

  return cleanOpsPlan_(config.scope, function (value, context) {
    if (value === '' || value === null || value === undefined) return { skip: true };
    if (dataOpsIsDate_(value)) return { skip: true };
    if (headerRows && context.row === 1) return { skip: true };

    var text = String(value);
    regex.lastIndex = 0;
    if (!regex.test(text)) return { skip: true };

    regex.lastIndex = 0;
    var replaced = text.replace(regex, replacement);
    if (replaced === text) return { skip: true };

    // Keep a number a number when the replacement still reads as one.
    if (typeof value === 'number') {
      var asNumber = parseFloat(replaced);
      if (!isNaN(asNumber) && String(asNumber) === replaced) return { value: asNumber };
    }
    return { value: replaced };
  });
}

function previewFindReplace(config) {
  try {
    return cleanOpsPreviewResult_(cleanOpsFindReplacePlan_(config), 'Find and replace');
  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

function applyFindReplace(config) {
  try {
    return cleanOpsCommit_(cleanOpsFindReplacePlan_(config), 'Find and replace');
  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

/* ------------------------------------------------------------ split column */

function cleanOpsSplitParts_(value, config) {
  var text = value === null || value === undefined ? '' : String(value);
  var method = (config && config.method) || 'delimiter';

  if (method === 'regex') {
    var pattern = config.pattern;
    if (!pattern) throw new Error('Enter the pattern to split on.');
    var regex;
    try {
      regex = new RegExp(pattern);
    } catch (error) {
      throw new Error('That split pattern is not valid: ' + error.message);
    }
    return text.split(regex);
  }

  if (method === 'fixed') {
    var widths = config.widths || [];
    var parts = [];
    var cursor = 0;
    for (var i = 0; i < widths.length; i++) {
      var width = Number(widths[i]) || 0;
      if (width <= 0) continue;
      parts.push(text.substring(cursor, cursor + width));
      cursor += width;
    }
    if (cursor < text.length) parts.push(text.substring(cursor));
    return parts;
  }

  var delimiter = config && config.delimiter !== undefined && config.delimiter !== ''
    ? String(config.delimiter) : ',';
  // Splitting on a space means "into words": leading, trailing and repeated spaces make no
  // empty pieces.
  if (delimiter === ' ') return text.trim() === '' ? [''] : text.trim().split(/\s+/);
  return text.split(delimiter);
}

function cleanOpsSplitPlan_(config) {
  var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = config && config.sheetName
    ? spreadsheet.getSheetByName(config.sheetName)
    : SpreadsheetApp.getActiveSheet();
  if (!sheet) throw new Error('Sheet not found: ' + (config ? config.sheetName : ''));
  if (dataOpsIsInternalSheet_(sheet.getName())) {
    throw new Error('"' + sheet.getName() + '" is a CleanSheet backup. Choose one of your own sheets.');
  }

  var column = Number(config && config.column) || 0;
  if (column < 1 || Math.floor(column) !== column) throw new Error('Choose the column to split.');
  if (column > sheet.getLastColumn()) {
    throw new Error('Column ' + column + ' is past the last column of "' + sheet.getName() + '" (' + sheet.getLastColumn() + ').');
  }

  var lastRow = sheet.getLastRow();
  if (lastRow < 1) throw new Error('Sheet "' + sheet.getName() + '" is empty.');

  var hasHeaders = !(config && config.hasHeaders === false);
  var firstDataRow = hasHeaders ? 2 : 1;
  if (lastRow < firstDataRow) throw new Error('There are no data rows below the header.');

  var sourceRange = sheet.getRange(firstDataRow, column, lastRow - firstDataRow + 1, 1);
  var values = sourceRange.getValues();
  var formulas = sourceRange.getFormulas();
  var maxParts = Number(config && config.maxParts) || 10;
  if (maxParts < 1 || maxParts > 50) throw new Error('"Most columns to create" must be from 1 to 50.');
  var rows = [];
  var widest = 0;
  var nonEmpty = 0;
  var truncatedRows = 0;
  var hasFormulas = false;

  for (var i = 0; i < values.length; i++) {
    if (formulas[i][0]) hasFormulas = true;
    var parts = cleanOpsSplitParts_(dataOpsIsDate_(values[i][0]) ? cleanOpsDisplay_(values[i][0]) : values[i][0], config);
    if (config && config.trimParts !== false) {
      for (var p = 0; p < parts.length; p++) parts[p] = String(parts[p]).trim();
    }
    if (parts.length > maxParts) {
      truncatedRows++;
      parts = parts.slice(0, maxParts);
    }
    if (String(values[i][0] === null || values[i][0] === undefined ? '' : values[i][0]).length > 0) nonEmpty++;
    if (parts.length > widest) widest = parts.length;
    rows.push(parts);
  }

  widest = Math.max(1, widest);

  var headerName = hasHeaders
    ? String(sheet.getRange(1, column).getDisplayValue() || 'Column')
    : 'Column ' + dataOpsColumnLetter_(column);
  var headers = [];
  for (var h = 0; h < widest; h++) {
    var supplied = config && config.headerNames && config.headerNames[h];
    headers.push(supplied ? String(supplied) : headerName + ' ' + (h + 1));
  }

  var grid = [];
  for (var r = 0; r < rows.length; r++) {
    var padded = [];
    for (var c = 0; c < widest; c++) padded.push(rows[r][c] === undefined ? '' : rows[r][c]);
    grid.push(padded);
  }

  return {
    sheet: sheet,
    sheetName: sheet.getName(),
    column: column,
    firstDataRow: firstDataRow,
    hasHeaders: hasHeaders,
    headers: headers,
    grid: grid,
    partCount: widest,
    rowCount: grid.length,
    valuesRead: values,
    nonEmpty: nonEmpty,
    truncatedRows: truncatedRows,
    hasFormulas: hasFormulas
  };
}

function previewSplitColumn(config) {
  try {
    var plan = cleanOpsSplitPlan_(config);
    var sample = [];
    for (var i = 0; i < plan.grid.length && i < CLEANOPS_PREVIEW_LIMIT; i++) {
      sample.push({
        source: cleanOpsDisplay_(plan.valuesRead[i][0]),
        parts: plan.grid[i]
      });
    }
    var warnings = [];
    if (plan.truncatedRows) {
      warnings.push(plan.truncatedRows + ' row(s) have more parts than "Most columns to create"; the extra text is not written to the new columns.');
    }
    if (config && config.clearOriginal && plan.hasFormulas) {
      warnings.push('The column holds formulas, so it cannot be cleared afterwards.');
    }
    return {
      success: true,
      operation: 'Split column',
      sheetName: plan.sheetName,
      column: dataOpsColumnLetter_(plan.column),
      newColumns: plan.partCount,
      headers: plan.headers,
      rows: plan.rowCount,
      nonEmptyRows: plan.nonEmpty,
      shown: sample.length,
      truncated: plan.rowCount > sample.length,
      warnings: warnings,
      sample: sample
    };
  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

function applySplitColumn(config) {
  try {
    var plan = cleanOpsSplitPlan_(config);
    var clear = !!(config && config.clearOriginal);

    // Clearing would throw away what could not be rebuilt: a formula cannot be restored by undo,
    // and text beyond the new columns would be lost.
    if (clear && plan.hasFormulas) {
      throw new Error('Column ' + dataOpsColumnLetter_(plan.column) + ' holds formulas, and clearing it would delete them. Untick "Clear the original column" and run again.');
    }
    if (clear && plan.truncatedRows) {
      throw new Error(plan.truncatedRows + ' row(s) have more parts than "Most columns to create", so clearing the original would lose text. Raise the limit or untick "Clear the original column".');
    }

    var confirmation = dataOpsConfirmDestructive_(
      'Split column',
      'This inserts ' + plan.partCount + ' new column(s) after column ' +
        dataOpsColumnLetter_(plan.column) +
        (clear ? ' and clears the original column' : '') + ' in:',
      [{ name: plan.sheetName, rows: plan.rowCount }]
    );
    if (!confirmation.proceed) {
      return { success: false, cancelled: true, error: confirmation.message };
    }

    var lock = LockService.getDocumentLock();
    if (!lock.tryLock(10000)) {
      return { success: false, error: 'Another CleanSheet change is running in this spreadsheet. Try again in a moment.' };
    }
    try {
      var settings = getSettings();
      var snapshot = { saved: false, reason: 'Backups are turned off in Settings.' };
      if (settings.autoBackup) {
        var snapshotBlocks = [{
          kind: 'insertedColumns',
          sheetName: plan.sheetName,
          at: plan.column + 1,
          count: plan.partCount
        }];
        if (clear) {
          snapshotBlocks.push({
            kind: 'values',
            sheetName: plan.sheetName,
            row: plan.firstDataRow,
            column: plan.column,
            values: plan.valuesRead
          });
        }
        snapshot = dataOpsSaveSnapshot_('Split column', snapshotBlocks);
        if (!snapshot.saved) {
          return {
            success: false,
            error: 'Nothing was changed. ' + snapshot.reason +
              ' Turn off "Save a backup copy before changing data" in Settings to go ahead without an undo point.'
          };
        }
      }

      plan.sheet.insertColumnsAfter(plan.column, plan.partCount);

      // The pieces are text: "007" stays "007" and "=1+1" is not run as a formula.
      var asInput = function (value) { return toCellInput_(value, false); };
      if (plan.hasHeaders) {
        plan.sheet.getRange(1, plan.column + 1, 1, plan.partCount).setValues([plan.headers.map(asInput)]);
      }
      plan.sheet
        .getRange(plan.firstDataRow, plan.column + 1, plan.grid.length, plan.partCount)
        .setValues(plan.grid.map(function (row) { return row.map(asInput); }));

      if (clear) {
        plan.sheet.getRange(plan.firstDataRow, plan.column, plan.valuesRead.length, 1).clearContent();
      }
      SpreadsheetApp.flush();

      var message = 'Split ' + plan.grid.length + ' row(s) of column ' +
        dataOpsColumnLetter_(plan.column) + ' into ' + plan.partCount + ' new column(s).';
      logOperation_('Split column', message, plan.sheetName, settings);

      return {
        success: true,
        sheetName: plan.sheetName,
        newColumns: plan.partCount,
        rows: plan.grid.length,
        undoId: snapshot.saved ? snapshot.id : '',
        undoAvailable: snapshot.saved === true,
        undoUnavailableReason: snapshot.saved ? '' : snapshot.reason,
        message: message
      };
    } finally {
      lock.releaseLock();
    }

  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

/* ----------------------------------------------------------- merge columns */

function cleanOpsMergePlan_(config) {
  var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = config && config.sheetName
    ? spreadsheet.getSheetByName(config.sheetName)
    : SpreadsheetApp.getActiveSheet();
  if (!sheet) throw new Error('Sheet not found: ' + (config ? config.sheetName : ''));
  if (dataOpsIsInternalSheet_(sheet.getName())) {
    throw new Error('"' + sheet.getName() + '" is a CleanSheet backup. Choose one of your own sheets.');
  }

  var columns = [];
  var requested = (config && config.columns) || [];
  var i;
  for (i = 0; i < requested.length; i++) {
    var number = Number(requested[i]);
    if (number < 1 || Math.floor(number) !== number || isNaN(number)) throw new Error('"' + requested[i] + '" is not a column number.');
    if (number > sheet.getLastColumn()) {
      throw new Error('Column ' + number + ' is past the last column of "' + sheet.getName() + '" (' + sheet.getLastColumn() + ').');
    }
    if (columns.indexOf(number) === -1) columns.push(number);
  }
  if (columns.length < 2) throw new Error('Choose at least two different columns to merge.');

  var lastRow = sheet.getLastRow();
  var hasHeaders = !(config && config.hasHeaders === false);
  var firstDataRow = hasHeaders ? 2 : 1;
  if (lastRow < firstDataRow) throw new Error('There are no data rows to merge.');

  var lowest = Math.min.apply(null, columns);
  var highest = Math.max.apply(null, columns);

  // One read covering every chosen column, rather than one read per column.
  var width = highest - lowest + 1;
  var sourceRange = sheet.getRange(firstDataRow, lowest, lastRow - firstDataRow + 1, width);
  var block = sourceRange.getValues();
  var formulaBlock = sourceRange.getFormulas();
  var headerBlock = hasHeaders ? sheet.getRange(1, lowest, 1, width).getDisplayValues()[0] : [];

  var hasFormulas = false;
  for (var f = 0; f < formulaBlock.length; f++) {
    for (i = 0; i < columns.length; i++) {
      if (formulaBlock[f][columns[i] - lowest]) hasFormulas = true;
    }
  }

  var separator = config && config.separator !== undefined ? String(config.separator) : ' ';
  var skipEmpty = !(config && config.skipEmpty === false);
  var merged = [];

  for (var r = 0; r < block.length; r++) {
    var pieces = [];
    for (i = 0; i < columns.length; i++) {
      var cell = block[r][columns[i] - lowest];
      var text = dataOpsIsDate_(cell) ? cleanOpsDisplay_(cell) : (cell === null || cell === undefined ? '' : String(cell));
      if (skipEmpty && text.trim() === '') continue;
      pieces.push(text);
    }
    merged.push([pieces.join(separator)]);
  }

  var headerParts = [];
  for (i = 0; i < columns.length; i++) {
    headerParts.push(hasHeaders ? String(headerBlock[columns[i] - lowest] || '') : dataOpsColumnLetter_(columns[i]));
  }
  var header = config && config.header ? String(config.header) : headerParts.join(separator || ' ');

  return {
    sheet: sheet,
    sheetName: sheet.getName(),
    columns: columns,
    lowest: lowest,
    highest: highest,
    width: width,
    sourceBlock: block,
    firstDataRow: firstDataRow,
    hasHeaders: hasHeaders,
    hasFormulas: hasFormulas,
    merged: merged,
    header: header
  };
}

function previewMergeColumns(config) {
  try {
    var plan = cleanOpsMergePlan_(config);
    var sample = [];
    for (var i = 0; i < plan.merged.length && i < CLEANOPS_PREVIEW_LIMIT; i++) {
      sample.push({ row: plan.firstDataRow + i, value: plan.merged[i][0] });
    }
    var letters = [];
    for (var c = 0; c < plan.columns.length; c++) letters.push(dataOpsColumnLetter_(plan.columns[c]));
    return {
      success: true,
      operation: 'Merge columns',
      sheetName: plan.sheetName,
      sourceColumns: letters,
      newColumn: dataOpsColumnLetter_(plan.highest + 1),
      header: plan.header,
      rows: plan.merged.length,
      shown: sample.length,
      truncated: plan.merged.length > sample.length,
      sample: sample
    };
  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

function applyMergeColumns(config) {
  try {
    var plan = cleanOpsMergePlan_(config);
    var clear = !!(config && config.clearSources);

    if (clear && plan.hasFormulas) {
      throw new Error('A source column holds formulas, and clearing it would delete them. Untick "Clear the source columns" and run again.');
    }

    var confirmation = dataOpsConfirmDestructive_(
      'Merge columns',
      'This inserts one new column after column ' + dataOpsColumnLetter_(plan.highest) +
        (clear ? ' and clears the source columns' : '') + ' in:',
      [{ name: plan.sheetName, rows: plan.merged.length }]
    );
    if (!confirmation.proceed) {
      return { success: false, cancelled: true, error: confirmation.message };
    }

    var lock = LockService.getDocumentLock();
    if (!lock.tryLock(10000)) {
      return { success: false, error: 'Another CleanSheet change is running in this spreadsheet. Try again in a moment.' };
    }
    try {
      var settings = getSettings();
      var snapshot = { saved: false, reason: 'Backups are turned off in Settings.' };
      if (settings.autoBackup) {
        var snapshotBlocks = [{
          kind: 'insertedColumns',
          sheetName: plan.sheetName,
          at: plan.highest + 1,
          count: 1
        }];
        if (clear) {
          // One block per source column, so columns between them are never rewritten on undo.
          plan.columns.forEach(function (column) {
            snapshotBlocks.push({
              kind: 'values',
              sheetName: plan.sheetName,
              row: plan.firstDataRow,
              column: column,
              values: plan.sourceBlock.map(function (row) { return [row[column - plan.lowest]]; })
            });
          });
        }
        snapshot = dataOpsSaveSnapshot_('Merge columns', snapshotBlocks);
        if (!snapshot.saved) {
          return {
            success: false,
            error: 'Nothing was changed. ' + snapshot.reason +
              ' Turn off "Save a backup copy before changing data" in Settings to go ahead without an undo point.'
          };
        }
      }

      plan.sheet.insertColumnsAfter(plan.highest, 1);
      var newColumn = plan.highest + 1;

      // The merged text is written as text: "123 456" stays text and "=1+1" is not run as a formula.
      if (plan.hasHeaders) {
        plan.sheet.getRange(1, newColumn, 1, 1).setValues([[toCellInput_(plan.header, false)]]);
      }
      plan.sheet.getRange(plan.firstDataRow, newColumn, plan.merged.length, 1)
        .setValues(plan.merged.map(function (row) { return [toCellInput_(row[0], false)]; }));

      if (clear) {
        plan.columns.forEach(function (column) {
          plan.sheet.getRange(plan.firstDataRow, column, plan.merged.length, 1).clearContent();
        });
      }
      SpreadsheetApp.flush();

      var message = 'Merged ' + plan.columns.length + ' columns into column ' +
        dataOpsColumnLetter_(newColumn) + ' for ' + plan.merged.length + ' row(s).';
      logOperation_('Merge columns', message, plan.sheetName, settings);

      return {
        success: true,
        sheetName: plan.sheetName,
        newColumn: dataOpsColumnLetter_(newColumn),
        rows: plan.merged.length,
        undoId: snapshot.saved ? snapshot.id : '',
        undoAvailable: snapshot.saved === true,
        undoUnavailableReason: snapshot.saved ? '' : snapshot.reason,
        message: message
      };
    } finally {
      lock.releaseLock();
    }

  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}
