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

function cleanOpsBuildDate_(year, month, day) {
  if (!year || !month || !day) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  var date = new Date(year, month - 1, day, 12, 0, 0);
  // Midday avoids a daylight-saving shift moving the date across midnight.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return null;
  }
  return date;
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
 * Returns { number } or { skipped: true }.
 */
function cleanOpsParseNumber_(value, decimalSeparator, groupSeparator) {
  if (typeof value === 'number') {
    return isNaN(value) ? { skipped: true } : { number: value };
  }
  if (value === '' || value === null || value === undefined || dataOpsIsDate_(value)) {
    return { skipped: true };
  }

  var text = String(value).trim();
  if (!text) return { skipped: true };

  var negative = false;
  var percent = false;

  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.substring(1, text.length - 1).trim();
  }
  if (/%$/.test(text)) {
    percent = true;
    text = text.substring(0, text.length - 1).trim();
  }

  // Strip anything that is not a digit, separator or sign: currency symbols and
  // codes vary by country and are never part of the number itself.
  var decimal = decimalSeparator === ',' ? ',' : '.';
  var group = cleanOpsGroupCharacter_(groupSeparator);
  var kept = '';
  for (var i = 0; i < text.length; i++) {
    var character = text.charAt(i);
    if (character >= '0' && character <= '9') { kept += character; continue; }
    if (character === decimal) { kept += '.'; continue; }
    if (group && character === group) { continue; }
    if ((character === '-' || character === '+') && kept.length === 0) { kept += character; continue; }
    if (character === " " || character === "\u00a0" || character === "\u202f") { continue; }
    // A stray character that is neither digit nor separator: not a number.
    if (/[A-Za-z]/.test(character)) return { skipped: true };
  }

  if (kept === '' || kept === '-' || kept === '+') return { skipped: true };
  if (!/^[-+]?\d*\.?\d*$/.test(kept)) return { skipped: true };

  var parsed = parseFloat(kept);
  if (isNaN(parsed)) return { skipped: true };
  if (negative) parsed = -Math.abs(parsed);
  if (percent) parsed = parsed / 100;

  return { number: parsed };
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

function cleanOpsChangeCase_(text, target) {
  if (target === 'upper') return text.toUpperCase();
  if (target === 'lower') return text.toLowerCase();
  if (target === 'title') {
    // Word starts: string start, whitespace, hyphen, dash, slash, or an opening
    // bracket. Apostrophes are deliberately not word starts, so OConnor-style
    // names keep their shape.
    return text.toLowerCase().replace(/(^|[\s\-–—\/([{])(\S)/g, function (whole, lead, letter) {
      return lead + letter.toUpperCase();
    });
  }
  if (target === 'sentence') {
    var lowered = text.toLowerCase();
    return lowered.replace(/(^\s*|[.!?]\s+)(\S)/g, function (whole, lead, letter) {
      return lead + letter.toUpperCase();
    });
  }
  return text;
}

/* --------------------------------------------------- the transform harness */

/**
 * Runs a cell transform over a scope and reports what would change.
 *
 * transform(value, context) returns:
 *   { value: newValue }          the cell changes
 *   { skip: true }               the cell is left alone
 *   { note: 'text', skip: true } left alone, and counted under that note
 *
 * Nothing is written here. Callers hand the result to cleanOpsCommit_.
 */
function cleanOpsPlan_(scope, transform) {
  var targets = dataOpsTargets_(scope);
  var reads = dataOpsReadTargets_(targets);
  var plan = { blocks: [], changes: [], changedCells: 0, scannedCells: 0, notes: {}, targets: [] };

  for (var t = 0; t < reads.length; t++) {
    var target = reads[t].target;
    var values = reads[t].values;
    var formulas = reads[t].formulas || [];
    var startRow = target.range.getRow();
    var startColumn = target.range.getColumn();
    var before = [];
    var after = [];
    var blockChanged = false;

    for (var r = 0; r < values.length; r++) {
      var beforeRow = [];
      var afterRow = [];
      for (var c = 0; c < values[r].length; c++) {
        var original = values[r][c];
        plan.scannedCells++;

        // A formula cell is left exactly as it is. getValues gave us the
        // formula's current result, and a block is written back with one
        // setValues call, so putting that result in either row would turn a
        // live formula into a frozen value — including for cells this
        // transform never wanted to touch. Carrying the formula text through
        // both rows keeps the formula on commit and on undo alike.
        var formula = formulas[r] ? formulas[r][c] : '';
        if (formula) {
          beforeRow.push(formula);
          afterRow.push(formula);
          plan.notes[CLEANOPS_FORMULA_NOTE] = (plan.notes[CLEANOPS_FORMULA_NOTE] || 0) + 1;
          continue;
        }

        var outcome = transform(original, {
          sheetName: target.sheetName,
          row: startRow + r,
          column: startColumn + c
        });

        beforeRow.push(original);

        if (outcome && outcome.note) {
          plan.notes[outcome.note] = (plan.notes[outcome.note] || 0) + 1;
        }

        if (!outcome || outcome.skip || outcome.value === undefined || outcome.value === original) {
          afterRow.push(original);
          continue;
        }

        afterRow.push(outcome.value);
        blockChanged = true;
        plan.changedCells++;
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
      after.push(afterRow);
    }

    plan.targets.push({
      sheetName: target.sheetName,
      a1: target.a1,
      rows: target.rows,
      columns: target.columns
    });

    if (blockChanged) {
      plan.blocks.push({
        sheet: target.sheet,
        sheetName: target.sheetName,
        row: startRow,
        column: startColumn,
        before: before,
        after: after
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
 * Confirms, snapshots, then writes a plan — one setValues call per block.
 */
function cleanOpsCommit_(plan, label) {
  if (plan.changedCells === 0) {
    return { success: true, changedCells: 0, message: 'Nothing matched, so nothing was changed.' };
  }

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

  var snapshot = dataOpsSaveSnapshot_(label, snapshotBlocks);

  for (i = 0; i < plan.blocks.length; i++) {
    var block = plan.blocks[i];
    block.sheet
      .getRange(block.row, block.column, block.after.length, block.after[0].length)
      .setValues(block.after);
  }

  return {
    success: true,
    changedCells: plan.changedCells,
    scannedCells: plan.scannedCells,
    sheets: confirmTargets.length,
    undoId: snapshot.saved ? snapshot.id : '',
    undoAvailable: snapshot.saved === true,
    undoUnavailableReason: snapshot.saved ? '' : snapshot.reason,
    message: 'Changed ' + plan.changedCells + ' cell(s) across ' + confirmTargets.length + ' sheet(s).'
  };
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
      return { value: parsed.date };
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
    var plan = cleanOpsDatePlan_(config);
    var result = cleanOpsCommit_(plan, 'Date standardisation');

    // Real Date values need a display format, or Sheets shows the serial number.
    // One call per affected column, never one per cell.
    if (result.success && !result.cancelled && !(config && config.outputAsText) && plan.changedCells > 0) {
      var pattern = (config && config.outputFormat) || 'yyyy-MM-dd';
      var formatted = 0;
      for (var b = 0; b < plan.blocks.length; b++) {
        var block = plan.blocks[b];
        var columnCount = block.after[0].length;
        for (var c = 0; c < columnCount; c++) {
          var columnHasDate = false;
          for (var r = 0; r < block.after.length; r++) {
            if (dataOpsIsDate_(block.after[r][c]) && !(dataOpsIsDate_(block.before[r][c]))) {
              columnHasDate = true;
              break;
            }
          }
          if (!columnHasDate) continue;
          block.sheet
            .getRange(block.row, block.column + c, block.after.length, 1)
            .setNumberFormat(pattern);
          formatted++;
        }
      }
      result.columnsFormatted = formatted;
      result.message += ' Display format "' + pattern + '" was applied to ' + formatted +
        ' column(s); undo restores values, not number formats.';
    }

    return result;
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
  var decimalOut = (config && config.outputDecimal) || '.';
  var groupOut = config && config.outputGroup !== undefined ? config.outputGroup : 'none';
  var headerRows = config && config.skipHeaderRow ? 1 : 0;

  return cleanOpsPlan_(config.scope, function (value, context) {
    if (headerRows && context.row === 1) return { skip: true };
    var parsed = cleanOpsParseNumber_(value, decimalIn, groupIn);
    if (parsed.skipped || parsed.number === undefined) return { skip: true };

    if (writeRealNumbers) {
      var rounded = decimals >= 0
        ? Number(parsed.number.toFixed(decimals))
        : parsed.number;
      return rounded === value ? { skip: true } : { value: rounded };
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
  return text.split(delimiter);
}

function cleanOpsSplitPlan_(config) {
  var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = config && config.sheetName
    ? spreadsheet.getSheetByName(config.sheetName)
    : SpreadsheetApp.getActiveSheet();
  if (!sheet) throw new Error('Sheet not found: ' + (config ? config.sheetName : ''));

  var column = Number(config && config.column) || 0;
  if (column < 1) throw new Error('Choose the column to split.');

  var lastRow = sheet.getLastRow();
  if (lastRow < 1) throw new Error('Sheet "' + sheet.getName() + '" is empty.');

  var hasHeaders = !(config && config.hasHeaders === false);
  var firstDataRow = hasHeaders ? 2 : 1;
  if (lastRow < firstDataRow) throw new Error('There are no data rows below the header.');

  var values = sheet.getRange(firstDataRow, column, lastRow - firstDataRow + 1, 1).getValues();
  var maxParts = Number(config && config.maxParts) || 10;
  var rows = [];
  var widest = 0;
  var nonEmpty = 0;

  for (var i = 0; i < values.length; i++) {
    var parts = cleanOpsSplitParts_(values[i][0], config);
    if (config && config.trimParts !== false) {
      for (var p = 0; p < parts.length; p++) parts[p] = String(parts[p]).trim();
    }
    if (parts.length > maxParts) parts = parts.slice(0, maxParts);
    if (String(values[i][0] || '').length > 0) nonEmpty++;
    if (parts.length > widest) widest = parts.length;
    rows.push(parts);
  }

  widest = Math.max(1, widest);

  var headerName = hasHeaders
    ? String(sheet.getRange(1, column).getValue() || 'Column')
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
    nonEmpty: nonEmpty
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
      sample: sample
    };
  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

function applySplitColumn(config) {
  try {
    var plan = cleanOpsSplitPlan_(config);

    var confirmation = dataOpsConfirmDestructive_(
      'Split column',
      'This inserts ' + plan.partCount + ' new column(s) after column ' +
        dataOpsColumnLetter_(plan.column) +
        (config && config.clearOriginal ? ' and clears the original column' : '') + ' in:',
      [{ name: plan.sheetName, rows: plan.rowCount }]
    );
    if (!confirmation.proceed) {
      return { success: false, cancelled: true, error: confirmation.message };
    }

    var snapshotBlocks = [{
      kind: 'insertedColumns',
      sheetName: plan.sheetName,
      at: plan.column + 1,
      count: plan.partCount
    }];

    if (config && config.clearOriginal) {
      snapshotBlocks.push({
        kind: 'values',
        sheetName: plan.sheetName,
        row: plan.firstDataRow,
        column: plan.column,
        values: plan.valuesRead
      });
    }

    var snapshot = dataOpsSaveSnapshot_('Split column', snapshotBlocks);

    plan.sheet.insertColumnsAfter(plan.column, plan.partCount);

    if (plan.hasHeaders) {
      plan.sheet.getRange(1, plan.column + 1, 1, plan.partCount).setValues([plan.headers]);
    }
    plan.sheet
      .getRange(plan.firstDataRow, plan.column + 1, plan.grid.length, plan.partCount)
      .setValues(plan.grid);

    if (config && config.clearOriginal) {
      var blanks = [];
      for (var i = 0; i < plan.valuesRead.length; i++) blanks.push(['']);
      plan.sheet.getRange(plan.firstDataRow, plan.column, blanks.length, 1).setValues(blanks);
    }

    return {
      success: true,
      sheetName: plan.sheetName,
      newColumns: plan.partCount,
      rows: plan.grid.length,
      undoId: snapshot.saved ? snapshot.id : '',
      undoAvailable: snapshot.saved === true,
      undoUnavailableReason: snapshot.saved ? '' : snapshot.reason,
      message: 'Split ' + plan.grid.length + ' row(s) of column ' +
        dataOpsColumnLetter_(plan.column) + ' into ' + plan.partCount + ' new column(s).'
    };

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

  var columns = (config && config.columns) || [];
  if (columns.length < 2) throw new Error('Choose at least two columns to merge.');

  var lastRow = sheet.getLastRow();
  var hasHeaders = !(config && config.hasHeaders === false);
  var firstDataRow = hasHeaders ? 2 : 1;
  if (lastRow < firstDataRow) throw new Error('There are no data rows to merge.');

  var lowest = columns[0];
  var highest = columns[0];
  var i;
  for (i = 1; i < columns.length; i++) {
    if (columns[i] < lowest) lowest = columns[i];
    if (columns[i] > highest) highest = columns[i];
  }

  // One read covering every chosen column, rather than one read per column.
  var width = highest - lowest + 1;
  var block = sheet.getRange(firstDataRow, lowest, lastRow - firstDataRow + 1, width).getValues();
  var headerBlock = hasHeaders ? sheet.getRange(1, lowest, 1, width).getValues()[0] : [];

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

    var confirmation = dataOpsConfirmDestructive_(
      'Merge columns',
      'This inserts one new column after column ' + dataOpsColumnLetter_(plan.highest) +
        (config && config.clearSources ? ' and clears the source columns' : '') + ' in:',
      [{ name: plan.sheetName, rows: plan.merged.length }]
    );
    if (!confirmation.proceed) {
      return { success: false, cancelled: true, error: confirmation.message };
    }

    var snapshotBlocks = [{
      kind: 'insertedColumns',
      sheetName: plan.sheetName,
      at: plan.highest + 1,
      count: 1
    }];

    if (config && config.clearSources) {
      snapshotBlocks.push({
        kind: 'values',
        sheetName: plan.sheetName,
        row: plan.firstDataRow,
        column: plan.lowest,
        values: plan.sourceBlock
      });
    }

    var snapshot = dataOpsSaveSnapshot_('Merge columns', snapshotBlocks);

    plan.sheet.insertColumnsAfter(plan.highest, 1);
    var newColumn = plan.highest + 1;

    if (plan.hasHeaders) {
      plan.sheet.getRange(1, newColumn, 1, 1).setValues([[plan.header]]);
    }
    plan.sheet.getRange(plan.firstDataRow, newColumn, plan.merged.length, 1).setValues(plan.merged);

    if (config && config.clearSources) {
      var cleared = [];
      for (var r = 0; r < plan.sourceBlock.length; r++) {
        var row = [];
        for (var c = 0; c < plan.width; c++) {
          var isSource = false;
          for (var i = 0; i < plan.columns.length; i++) {
            if (plan.columns[i] - plan.lowest === c) isSource = true;
          }
          row.push(isSource ? '' : plan.sourceBlock[r][c]);
        }
        cleared.push(row);
      }
      plan.sheet.getRange(plan.firstDataRow, plan.lowest, cleared.length, plan.width).setValues(cleared);
    }

    return {
      success: true,
      sheetName: plan.sheetName,
      newColumn: dataOpsColumnLetter_(newColumn),
      rows: plan.merged.length,
      undoId: snapshot.saved ? snapshot.id : '',
      undoAvailable: snapshot.saved === true,
      undoUnavailableReason: snapshot.saved ? '' : snapshot.reason,
      message: 'Merged ' + plan.columns.length + ' columns into column ' +
        dataOpsColumnLetter_(newColumn) + ' for ' + plan.merged.length + ' row(s).'
    };

  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}
