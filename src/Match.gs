/**
 * Match.gs — the same four similarity metrics FuzzyMerge uses, shared here so
 * near-duplicate detection is one implementation rather than two.
 *
 * Exact deduplication only ever catches rows that are byte-identical, so
 * "Ada Lovelace" and "ada  lovelace ", or "Acme Ltd" and "Acme Limited",
 * survive a dedupe and go on being counted as two customers.
 *
 */
var FUZZY_DEFAULT_ALGORITHM = 'levenshtein';
// Jaro-Winkler weights the first characters; 0.1 over at most 4 is the standard.
var FUZZY_WINKLER_SCALE = 0.1;
var FUZZY_WINKLER_MAX_PREFIX = 4;

/**
 * The algorithms the sidebar offers. Zero-argument and never throws.
 */
function getMatchAlgorithms() {
  return {
    success: true,
    defaultAlgorithm: FUZZY_DEFAULT_ALGORITHM,
    algorithms: [
      {
        id: 'levenshtein',
        name: 'Levenshtein (edit distance)',
        bestFor: 'SKUs, reference codes, short fields with typos'
      },
      {
        id: 'jaroWinkler',
        name: 'Jaro-Winkler',
        bestFor: 'People and business names, where the start matters most'
      },
      {
        id: 'tokenSet',
        name: 'Token set',
        bestFor: 'Addresses and long names, where word order varies'
      },
      {
        id: 'tokenSort',
        name: 'Token sort',
        bestFor: 'Reordered words where extra words should still cost something'
      }
    ]
  };
}

/**
 * Case-folded, punctuation-stripped, single-spaced. Applied before every
 * metric so they are compared on the same footing.
 */
function fuzzyNormalise_(value) {
  return String(value === null || value === undefined ? '' : value)
    .toLowerCase()
    .replace(/[‘’“”]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Levenshtein similarity as a percentage of the longer string.
 * Uses two rows rather than a full matrix: an n x m matrix on long addresses is
 * what makes a large match run out of memory.
 */
function fuzzyLevenshtein_(a, b) {
  if (a === b) return 100;
  if (!a.length || !b.length) return 0;

  var previous = [];
  var current = [];
  var i;
  var j;

  for (j = 0; j <= b.length; j++) previous[j] = j;

  for (i = 1; i <= a.length; i++) {
    current[0] = i;
    for (j = 1; j <= b.length; j++) {
      var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
    }
    for (j = 0; j <= b.length; j++) previous[j] = current[j];
  }

  var distance = previous[b.length];
  var longest = Math.max(a.length, b.length);
  return ((longest - distance) / longest) * 100;
}

/**
 * Jaro similarity, then Winkler's bonus for a shared prefix.
 */
function fuzzyJaroWinkler_(a, b) {
  if (a === b) return 100;
  if (!a.length || !b.length) return 0;

  var window = Math.floor(Math.max(a.length, b.length) / 2) - 1;
  if (window < 0) window = 0;

  var aFlags = [];
  var bFlags = [];
  var matches = 0;
  var i;
  var j;

  for (i = 0; i < a.length; i++) {
    var start = Math.max(0, i - window);
    var end = Math.min(i + window + 1, b.length);
    for (j = start; j < end; j++) {
      if (bFlags[j]) continue;
      if (a.charAt(i) !== b.charAt(j)) continue;
      aFlags[i] = true;
      bFlags[j] = true;
      matches++;
      break;
    }
  }

  if (matches === 0) return 0;

  var transpositions = 0;
  var k = 0;
  for (i = 0; i < a.length; i++) {
    if (!aFlags[i]) continue;
    while (!bFlags[k]) k++;
    if (a.charAt(i) !== b.charAt(k)) transpositions++;
    k++;
  }
  transpositions = transpositions / 2;

  var jaro = (matches / a.length + matches / b.length + (matches - transpositions) / matches) / 3;

  var prefix = 0;
  var limit = Math.min(FUZZY_WINKLER_MAX_PREFIX, Math.min(a.length, b.length));
  for (i = 0; i < limit; i++) {
    if (a.charAt(i) !== b.charAt(i)) break;
    prefix++;
  }

  return (jaro + prefix * FUZZY_WINKLER_SCALE * (1 - jaro)) * 100;
}

/**
 * Token set: the shared words as a proportion of all distinct words.
 * Word order and repeats do not count.
 */
function fuzzyTokenSet_(aTokens, bTokens) {
  if (!aTokens.length && !bTokens.length) return 100;
  if (!aTokens.length || !bTokens.length) return 0;

  var inA = {};
  var inB = {};
  var i;

  for (i = 0; i < aTokens.length; i++) inA[aTokens[i]] = true;
  for (i = 0; i < bTokens.length; i++) inB[bTokens[i]] = true;

  var shared = 0;
  var total = 0;
  var key;

  for (key in inA) {
    if (!Object.prototype.hasOwnProperty.call(inA, key)) continue;
    total++;
    if (inB[key]) shared++;
  }
  for (key in inB) {
    if (!Object.prototype.hasOwnProperty.call(inB, key)) continue;
    if (!inA[key]) total++;
  }

  return total === 0 ? 0 : (shared / total) * 100;
}

/**
 * Token sort: words sorted, rejoined, then compared by edit distance.
 */
function fuzzyTokenSort_(aTokens, bTokens) {
  var a = aTokens.slice().sort().join(' ');
  var b = bTokens.slice().sort().join(' ');
  return fuzzyLevenshtein_(a, b);
}

/**
 * Scores one pair with the chosen algorithm. Returns 0-100.
 */
function fuzzyScore_(value1, value2, algorithm) {
  var a = fuzzyNormalise_(value1);
  var b = fuzzyNormalise_(value2);

  if (!a && !b) return 0;
  if (a === b) return 100;
  if (!a || !b) return 0;

  if (algorithm === 'jaroWinkler') return fuzzyJaroWinkler_(a, b);
  if (algorithm === 'tokenSet') return fuzzyTokenSet_(a.split(' '), b.split(' '));
  if (algorithm === 'tokenSort') return fuzzyTokenSort_(a.split(' '), b.split(' '));
  return fuzzyLevenshtein_(a, b);
}

/**
 * Scores one pair against every algorithm — used by the sidebar's comparison
 * box so the user can see which metric suits their data before committing.
 */
function compareAlgorithms(request) {
  try {
    var left = request && request.left !== undefined ? request.left : '';
    var right = request && request.right !== undefined ? request.right : '';

    if (!String(left).trim() || !String(right).trim()) {
      return { success: false, error: 'Enter two values to compare.' };
    }

    var options = getMatchAlgorithms().algorithms;
    var scores = [];
    for (var i = 0; i < options.length; i++) {
      scores.push({
        id: options[i].id,
        name: options[i].name,
        score: Math.round(fuzzyScore_(left, right, options[i].id))
      });
    }

    return {
      success: true,
      left: String(left),
      right: String(right),
      normalisedLeft: fuzzyNormalise_(left),
      normalisedRight: fuzzyNormalise_(right),
      scores: scores
    };

  } catch (error) {
    return { success: false, error: error.toString() };
  }
}

/* ------------------------------------------------- near-duplicate finding */

// Comparing every row against every other is quadratic, and a sheet of 5,000
// rows is 12.5 million comparisons — well past the six-minute limit. This caps
// the work at something that finishes.
var NEARDUP_MAX_ROWS = 2000;
// Only pairs at or above this similarity are worth a human looking at.
var NEARDUP_DEFAULT_THRESHOLD = 85;
var NEARDUP_MAX_PAIRS = 500;

/**
 * Finds rows that are nearly, but not exactly, the same.
 *
 * Exact dedupe compares whole rows byte for byte, so it never sees that
 * "Acme Ltd" and "Acme Limited" are one customer. This compares ONE column —
 * the one that identifies the record — and reports pairs for review. It
 * reports only: deciding which of two near-identical rows to keep is a
 * judgement about the data that this add-on has no basis to make.
 *
 * config: { scope, column (1-based), algorithm, threshold, skipHeaderRow }
 */
function findNearDuplicates(config) {
  try {
    var settings = config || {};
    var targets = dataOpsTargets_(settings.scope);
    if (!targets.length) {
      return { success: false, error: 'Choose the range to look in first.' };
    }

    if (targets.length > 1) {
      return { success: false, error: 'Near duplicates are found in one range at a time. Choose "The cells I have selected" or "The whole active sheet".' };
    }
    var target = targets[0];
    var values = target.range.getValues();
    var headerRows = settings.skipHeaderRow ? 1 : 0;
    var columnIndex = Math.max(1, Number(settings.column) || 1) - 1;
    var algorithm = settings.algorithm || FUZZY_DEFAULT_ALGORITHM;
    var threshold = settings.threshold === undefined || settings.threshold === ''
      ? NEARDUP_DEFAULT_THRESHOLD
      : Number(settings.threshold);

    if (!isFinite(threshold) || threshold <= 0 || threshold > 100) {
      return { success: false, error: 'The similarity threshold must be between 1 and 100.' };
    }

    var startRow = target.range.getRow();
    var rows = [];

    for (var r = headerRows; r < values.length; r++) {
      if (columnIndex >= values[r].length) continue;
      var raw = values[r][columnIndex];
      var normalised = fuzzyNormalise_(raw);
      if (!normalised) continue;
      rows.push({ row: startRow + r, raw: raw, normalised: normalised });
    }

    if (rows.length > NEARDUP_MAX_ROWS) {
      return {
        success: false,
        error: 'That range holds ' + rows.length.toLocaleString() + ' filled rows. ' +
          'Compare at most ' + NEARDUP_MAX_ROWS.toLocaleString() + ' at a time — every row is ' +
          'compared against every other, so the work grows with the square of the count.'
      };
    }

    var pairs = [];
    var exact = 0;
    var truncated = false;

    for (var i = 0; i < rows.length && !truncated; i++) {
      for (var j = i + 1; j < rows.length; j++) {
        var score = fuzzyScore_(rows[i].normalised, rows[j].normalised, algorithm);
        if (score < threshold) continue;

        // A pair that is identical once normalised is an exact duplicate in all
        // but whitespace and punctuation; ordinary dedupe handles those.
        if (rows[i].normalised === rows[j].normalised) {
          exact++;
          continue;
        }

        pairs.push({
          score: Math.round(score * 10) / 10,
          rowA: rows[i].row, valueA: matchDisplay_(rows[i].raw),
          rowB: rows[j].row, valueB: matchDisplay_(rows[j].raw)
        });

        if (pairs.length >= NEARDUP_MAX_PAIRS) { truncated = true; break; }
      }
    }

    pairs.sort(function (a, b) { return b.score - a.score; });

    return {
      success: true,
      algorithm: algorithm,
      threshold: threshold,
      rowsCompared: rows.length,
      comparisons: (rows.length * (rows.length - 1)) / 2,
      exactAfterNormalising: exact,
      pairs: pairs,
      truncated: truncated,
      message: pairs.length === 0
        ? 'No pairs reached ' + threshold + '% similarity.'
        : pairs.length + ' pair(s) at or above ' + threshold + '% similarity' +
          (truncated ? ', showing the first ' + NEARDUP_MAX_PAIRS : '') + '.'
    };

  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

/**
 * Writes the pairs to a sheet so they can be worked through and kept.
 * Nothing is deleted: which row to keep is the user's decision.
 */
function writeNearDuplicateReport(config) {
  var found = findNearDuplicates(config);
  if (!found.success) return found;

  var rows = [['Similarity %', 'Row A', 'Value A', 'Row B', 'Value B']];
  found.pairs.forEach(function (p) {
    rows.push([p.score, p.rowA, p.valueA, p.rowB, p.valueB]);
  });

  if (rows.length === 1) rows.push(['', '', 'No pairs reached the threshold.', '', '']);

  found.sheetName = matchWriteReport_('Near Duplicates', rows);
  found.message += ' Written to the "' + found.sheetName + '" sheet.';
  return found;
}

/**
 * Writes a report to a sheet of its own. A report CleanSheet wrote earlier (same title row) is
 * refreshed; a sheet that happens to have the same name but holds something else is left alone
 * and the report goes to a new sheet with a number after the name. Everything is written as
 * text, so a copied value such as "=IMPORTXML(...)" or "1/2" stays exactly as it was.
 * Returns the name of the sheet written.
 */
function matchWriteReport_(name, rows) {
  var spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  var header = rows[0];
  var sheet = null;
  var candidate = name;
  var number = 2;

  while (!sheet) {
    var existing = spreadsheet.getSheetByName(candidate);
    if (!existing) {
      sheet = spreadsheet.insertSheet(candidate);
    } else if (matchIsReportSheet_(existing, header)) {
      existing.clear();
      sheet = existing;
    } else {
      candidate = name + ' (' + number++ + ')';
    }
  }

  var input = rows.map(function (row) {
    return row.map(function (cell) { return typeof cell === 'string' ? toCellInput_(cell, false) : cell; });
  });
  sheet.getRange(1, 1, input.length, header.length).setValues(input);
  sheet.getRange(1, 1, 1, header.length).setFontWeight('bold');
  sheet.setFrozenRows(1);
  sheet.autoResizeColumns(1, header.length);
  return sheet.getName();
}

function matchIsReportSheet_(sheet, header) {
  if (sheet.getLastRow() < 1 || sheet.getLastColumn() !== header.length) return false;
  var first = sheet.getRange(1, 1, 1, header.length).getValues()[0];
  for (var i = 0; i < header.length; i++) {
    if (String(first[i]) !== header[i]) return false;
  }
  return true;
}

function matchDisplay_(value) {
  return dataOpsIsDate_(value) ? cleanOpsDisplay_(value) : String(value);
}

/* --------------------------------------------------- validation reporting */

// Reported per cell, so a 5,000-row sheet cannot produce a report longer than
// the data it describes.
var VALIDATE_MAX_ISSUES = 1000;

/**
 * Finds what cleaning cannot fix.
 *
 * Trimming, casing and reformatting all assume the value is basically right and
 * only badly presented. Some values are not: an address with no @, a date that
 * never existed, a negative quantity. Cleaning passes straight over those and
 * reports success, so the sheet looks tidy and is still wrong.
 *
 * This changes nothing. It says where to look.
 *
 * config: { scope, skipHeaderRow }
 */
function findDataIssues(config) {
  try {
    var settings = config || {};
    var targets = dataOpsTargets_(settings.scope);
    if (!targets.length) return { success: false, error: 'Choose the range to check first.' };

    var issues = [];
    var scanned = 0;
    var truncated = false;

    for (var t = 0; t < targets.length && !truncated; t++) {
      var target = targets[t];
      var values = target.range.getValues();
      var formulas = target.range.getFormulas();
      var startRow = target.range.getRow();
      var startColumn = target.range.getColumn();
      var headerRows = settings.skipHeaderRow ? 1 : 0;
      var headers = headerRows && values.length ? values[0] : [];

      for (var r = headerRows; r < values.length && !truncated; r++) {
        for (var c = 0; c < values[r].length; c++) {
          // A formula's result is not the user's data to judge.
          if (formulas[r] && formulas[r][c]) continue;

          var value = values[r][c];
          if (value === '' || value === null || value === undefined) continue;
          scanned++;

          var column = String(headers[c] === undefined ? '' : headers[c]).trim();
          var problem = validateCellValue_(value, column);
          if (!problem) continue;

          issues.push({
            sheetName: target.sheetName,
            cell: dataOpsCellAddress_(startRow + r, startColumn + c),
            column: column,
            value: (dataOpsIsDate_(value) ? cleanOpsDisplay_(value) : String(value)).slice(0, 120),
            problem: problem
          });

          if (issues.length >= VALIDATE_MAX_ISSUES) { truncated = true; break; }
        }
      }
    }

    return {
      success: true,
      scanned: scanned,
      issues: issues,
      truncated: truncated,
      message: issues.length === 0
        ? 'Nothing failed validation across ' + scanned + ' filled cell(s).'
        : issues.length + ' value(s) need a human decision' +
          (truncated ? ' (stopped at ' + VALIDATE_MAX_ISSUES + ')' : '') + '.'
    };

  } catch (error) {
    return { success: false, error: error.message || error.toString() };
  }
}

/**
 * What is wrong with one value, or '' when nothing is.
 *
 * The column heading decides what a value is SUPPOSED to be, because the value
 * alone cannot say. Only headings that are unmistakable are acted on: guessing
 * that "Ref" holds emails and flagging the whole column would be worse than
 * saying nothing.
 */
function validateCellValue_(value, column) {
  var heading = String(column || '').toLowerCase();
  var text = String(value).trim();

  if (dataOpsIsDate_(value)) {
    if (isNaN(value.getTime())) return 'Not a real date';
    var year = value.getFullYear();
    if (year < 1900 || year > 2200) return 'Date is outside 1900-2200, which is usually a typo or a bad import';
    return '';
  }

  if (/e-?mail/.test(heading)) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(text)) return 'Not a usable email address';
    return '';
  }

  if (/^(amount|price|total|cost|salary|qty|quantity|units|shares|balance)$/.test(heading) ||
      /\b(amount|price|total|cost)\b/.test(heading)) {
    // "ten" is not a number. (Stripping everything that is not a digit would leave '', which
    // Number() reads as 0, so words were never reported.) Currency symbols, grouping, percent
    // signs and parentheses around a negative are fine.
    var looksNumeric = typeof value === 'number' ||
      /^[\s(]*[-+]?\s*[$\u20ac\u00a3\u00a5\u20b9\u20a6]?\s*[\d.,\s]*\d[\d.,\s]*%?\s*\)?\s*[$\u20ac\u00a3\u00a5\u20b9\u20a6]?$/.test(text);
    if (!looksNumeric) return 'Should be a number but is not';
    var asNumber = typeof value === 'number' ? value : Number(text.replace(/[^0-9.\-]/g, ''));
    if (typeof value === 'string' && /^\s*\(.*\)\s*$/.test(text)) asNumber = -Math.abs(asNumber);
    if (!isNaN(asNumber) && asNumber < 0 && /qty|quantity|units|shares/.test(heading)) {
      return 'Negative count';
    }
    return '';
  }

  if (/url|website|link/.test(heading)) {
    if (!/^(https?:\/\/|www\.)\S+$/i.test(text)) return 'Not a usable web address';
    return '';
  }

  // Applies to any column: characters that survive a clean and still break
  // lookups, because they are invisible in the cell.
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) return 'Contains a control character';
  if (/[\u00A0\u200B\u200C\u200D\uFEFF]/.test(text)) return 'Contains an invisible space, so lookups on it will fail';

  return '';
}

/**
 * Writes the issues to a sheet, so they can be worked through and kept.
 */
function writeDataIssuesReport(config) {
  var found = findDataIssues(config);
  if (!found.success) return found;

  var rows = [['Sheet', 'Cell', 'Column', 'Value', 'Needs attention because']];
  found.issues.forEach(function (i) {
    rows.push([i.sheetName, i.cell, i.column, i.value, i.problem]);
  });
  if (rows.length === 1) rows.push(['', '', '', '', 'Nothing failed validation.']);

  found.sheetName = matchWriteReport_('Data Issues', rows);
  found.message += ' Written to the "' + found.sheetName + '" sheet.';
  return found;
}

/**
 * Menu entry for validation.
 */
function findDataIssuesFromMenu() {
  var ui = SpreadsheetApp.getUi();
  var sheet = SpreadsheetApp.getActiveSheet();
  var selection = sheet.getActiveRange();
  var useSelection = selection && selection.getNumRows() * selection.getNumColumns() > 1;

  var result = writeDataIssuesReport({
    scope: useSelection
      ? { mode: 'range', a1: selection.getA1Notation(), sheetName: sheet.getName() }
      : { mode: 'sheet', sheetName: sheet.getName() },
    skipHeaderRow: true
  });

  if (!result.success) {
    ui.alert('Check Data Quality', String(result.error || 'That did not complete.'), ui.ButtonSet.OK);
    return;
  }
  ui.alert('Check Data Quality', result.message, ui.ButtonSet.OK);
}
