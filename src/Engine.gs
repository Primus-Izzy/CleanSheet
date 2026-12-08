/**
 * CleanSheet cleaning engine: reads the sheet into an in-memory model, runs the cleaning rules on
 * it (for previews and for real), and writes back only the cells that changed.
 */

/** Date formats offered by "Standardize data" (Sheets number formats). 'auto' keeps each column's format. */
const DATE_FORMATS = {
  auto: null,
  'MM/DD/YYYY': 'mm/dd/yyyy',
  'DD/MM/YYYY': 'dd/mm/yyyy',
  'YYYY-MM-DD': 'yyyy-mm-dd',
  'Month DD, YYYY': 'mmmm d, yyyy',
  'DD Mon YYYY': 'dd mmm yyyy'
};

/** Formulas that can fill neighbouring cells (array results). Those cells are never written. */
const SPILL_FORMULA_RE = /(^=\s*\{)|\b(ARRAYFORMULA|FILTER|QUERY|SORT|SORTN|UNIQUE|SPLIT|FLATTEN|SEQUENCE|TRANSPOSE|IMPORTRANGE|IMPORTDATA|IMPORTHTML|IMPORTXML|IMPORTFEED|MMULT|MAP|BYROW|BYCOL|MAKEARRAY|SCAN|HSTACK|VSTACK|TOCOL|TOROW|CHOOSECOLS|CHOOSEROWS|WRAPROWS|WRAPCOLS|GOOGLEFINANCE)\s*\(/i;

/** Text Google Sheets would turn into a number, date, boolean or formula when written back. */
const TEXT_MARKER_PATTERNS = [
  /^[=+\-@']/,
  /^[(\s]*[+-]?\s*[$€£¥₹₦]?\s*[\d.,\s]*\d[\d.,\s]*%?\s*\)?\s*[$€£¥₹₦]?$/,
  /^[+-]?\d+(?:\.\d+)?e[+-]?\d+$/i,
  /^\d{1,4}[\/.\-]\d{1,2}(?:[\/.\-]\d{1,4})?(?:[ T]+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?)?$/i,
  /^\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?$/i,
  /^(?:true|false)$/i
];
const MONTH_DATE_MARKER_RE = /^(?:[a-z]{3,9},?\s+)?(?:\d{1,2}(?:st|nd|rd|th)?[\s\-.]+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:[\s\-.]+\d{1,2}(?:st|nd|rd|th)?)?,?(?:[\s\-.]+\d{2,4})?$/i;

// ---------------------------------------------------------------------------
// Engine: target, model, rules
// ---------------------------------------------------------------------------

/** The active sheet's data range (and the selection, when requested and larger than one cell). */
function openTarget_(options, useSelection) {
  const opts = options && typeof options === 'object' ? options : {};
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getActiveSheet();
  const sheetName = sheet.getName();
  if (readBackups_(ss).some(backup => backup.id === sheet.getSheetId())) {
    throw new Error('"' + sheetName + '" is a CleanSheet backup. Switch to the sheet you want to clean.');
  }
  if (opts.requireSheet && opts.requireSheet !== sheetName) {
    throw new Error('The active sheet changed from "' + opts.requireSheet + '" to "' + sheetName + '". Nothing was changed; check the preview again.');
  }
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (!lastRow || !lastCol) {
    throw new Error('"' + sheetName + '" is empty. Add some data or switch to a sheet with data, then try again.');
  }
  let area = { r1: 1, c1: 1, r2: lastRow, c2: lastCol };
  if (useSelection) {
    const selection = sheet.getActiveRange();
    if (selection && (selection.getNumRows() > 1 || selection.getNumColumns() > 1)) {
      const r1 = selection.getRow();
      const c1 = selection.getColumn();
      const r2 = Math.min(lastRow, selection.getLastRow());
      const c2 = Math.min(lastCol, selection.getLastColumn());
      if (r1 > r2 || c1 > c2) {
        throw new Error('The selected cells are outside the data on "' + sheetName + '". Select cells that contain data, or select a single cell to clean the whole sheet.');
      }
      area = { r1: r1, c1: c1, r2: r2, c2: c2 };
    }
  }
  const sameSheet = !opts.forSheet || opts.forSheet === sheetName;
  return {
    ss: ss,
    sheet: sheet,
    sheetName: sheetName,
    lastRow: lastRow,
    lastCol: lastCol,
    area: area,
    hasHeadersOption: typeof opts.hasHeaders === 'boolean' && sameSheet ? opts.hasHeaders : null,
    timeZone: ss.getSpreadsheetTimeZone(),
    locale: ss.getSpreadsheetLocale() || 'en_US'
  };
}

/**
 * Reads the data range once (values, formulas, number formats) into an in-memory model. The table
 * starts at the first non-blank row and column; blank rows and columns above or left of it are
 * left alone.
 */
function loadModel_(target, opts) {
  const sheet = target.sheet;
  const range = sheet.getRange(1, 1, target.lastRow, target.lastCol);
  let values = range.getValues();
  let formulas = range.getFormulas();
  let formats = range.getNumberFormats();
  let display = opts.display ? range.getDisplayValues() : null;
  let top = 0;
  while (top < values.length - 1 && values[top].every((value, j) => isBlankCell_(value, formulas[top][j]))) top++;
  let left = 0;
  while (left < target.lastCol - 1 && values.every((row, i) => isBlankCell_(row[left], formulas[i][left]))) left++;
  if (top || left) {
    const trim = grid => grid.slice(top).map(row => row.slice(left));
    values = trim(values);
    formulas = trim(formulas);
    formats = trim(formats);
    display = display ? trim(display) : null;
  }
  const area = {
    r1: Math.max(target.area.r1, top + 1),
    c1: Math.max(target.area.c1, left + 1),
    r2: target.area.r2,
    c2: target.area.c2
  };
  if (area.r1 > area.r2 || area.c1 > area.c2) {
    throw new Error('The selected cells are outside the data on "' + target.sheetName + '". Select cells that contain data, or select a single cell to clean the whole sheet.');
  }
  const frozenRows = sheet.getFrozenRows();
  const hasHeaders = target.hasHeadersOption === null ? detectHeader_(values, frozenRows > top ? 1 : 0) : target.hasHeadersOption;
  const defaults = localeDefaults_(target.locale);
  const model = {
    target: target,
    sheet: sheet,
    rows: values.map((rowValues, i) => ({
      sheetRow: top + i + 1,
      header: hasHeaders && i === 0,
      values: rowValues,
      formulas: formulas[i],
      formats: formats[i],
      display: display ? display[i] : null
    })),
    cols: values[0].map((value, j) => left + j + 1),
    hasHeaders: hasHeaders,
    area: area,
    timeZone: target.timeZone,
    locale: target.locale,
    dateOrder: defaults.dateOrder,
    decimalSeparator: defaults.decimalSeparator,
    defaultDateFormat: defaults.dateFormat,
    sampleSize: opts.sampleSize || 0,
    valueChanges: new Map(),
    formatChanges: new Map(),
    deletedRows: [],
    deletedCols: [],
    protectedCells: new Set(),
    formulaCount: 0,
    arrayCount: 0
  };
  markProtectedCells_(model);
  return model;
}

/** Formula cells, and cells an array formula may fill, are never written. */
function markProtectedCells_(model) {
  const arrayCells = new Set();
  model.rows.forEach((row, i) => {
    row.formulas.forEach((formula, j) => {
      if (!formula) return;
      model.formulaCount++;
      model.protectedCells.add(cellKey_(row.sheetRow, model.cols[j]));
      if (!SPILL_FORMULA_RE.test(formula)) return;
      for (let k = i + 1; k < model.rows.length; k++) {
        if (!model.rows[k].formulas[j]) arrayCells.add(cellKey_(model.rows[k].sheetRow, model.cols[j]));
      }
      for (let m = j + 1; m < model.cols.length; m++) {
        if (!row.formulas[m]) arrayCells.add(cellKey_(row.sheetRow, model.cols[m]));
      }
    });
  });
  arrayCells.forEach(key => model.protectedCells.add(key));
  model.arrayCount = arrayCells.size;
}

/** First row is a header when the sheet has frozen rows, or when it only holds labels. */
function detectHeader_(values, frozenRows) {
  const first = values[0] || [];
  const filled = first.filter(value => !isBlankCell_(value, ''));
  if (!filled.length) return false;
  if (frozenRows >= 1) return true;
  return filled.every(value => {
    if (typeof value !== 'string') return false;
    const text = value.trim();
    return !parseNumberText_(text, '.') && !parseNumberText_(text, ',') && !parseDateText_(text, 'MDY') && !isEmail_(text) && !isUrl_(text);
  });
}

function localeDefaults_(locale) {
  const code = String(locale || 'en_US');
  const language = code.split(/[_-]/)[0].toLowerCase();
  const monthFirst = /^(en_US|en_PH|es_US|en_CA|fil)/.test(code) || code === 'en';
  const commaLanguages = ['de', 'fr', 'es', 'it', 'pt', 'nl', 'ru', 'pl', 'tr', 'sv', 'da', 'nb', 'no', 'nn', 'fi', 'cs', 'sk',
    'ro', 'hu', 'bg', 'el', 'uk', 'hr', 'sl', 'sr', 'lt', 'lv', 'et', 'id', 'vi', 'az', 'kk', 'ca', 'gl', 'eu', 'is'];
  const dotExceptions = /^(de_CH|fr_CH|it_CH|es_MX|es_US|es_419|es_PR)/.test(code);
  const dotted = ['de', 'ru', 'pl', 'cs', 'sk', 'fi', 'nb', 'no', 'nn', 'da', 'tr', 'uk', 'ro', 'hr', 'sl', 'sr', 'et', 'lv', 'bg', 'az', 'kk', 'is'];
  let dateFormat = 'dd/mm/yyyy';
  if (monthFirst) dateFormat = 'm/d/yyyy';
  else if (['sv', 'lt', 'ja', 'zh', 'ko', 'hu'].indexOf(language) >= 0) dateFormat = 'yyyy-mm-dd';
  else if (dotted.indexOf(language) >= 0) dateFormat = 'dd.mm.yyyy';
  else if (language === 'nl') dateFormat = 'dd-mm-yyyy';
  return {
    dateOrder: monthFirst ? 'MDY' : 'DMY',
    decimalSeparator: commaLanguages.indexOf(language) >= 0 && !dotExceptions ? ',' : '.',
    dateFormat: dateFormat
  };
}

function enabledRules_(rules) {
  const enabled = normalizeRules_(rules).filter(rule => rule.enabled);
  if (!enabled.length) throw new Error('Turn on at least one rule.');
  return enabled;
}

function normalizeRules_(rules) {
  if (!Array.isArray(rules) || !rules.length) throw new Error('Add at least one cleaning rule.');
  if (rules.length > MAX_RULES) throw new Error('Use at most ' + MAX_RULES + ' rules at a time.');
  return rules.map((rule, index) => normalizeRule_(rule, index));
}

function normalizeRule_(rule, index) {
  if (!rule || typeof rule !== 'object' || !Object.prototype.hasOwnProperty.call(RULE_LABELS, rule.type)) {
    const type = rule && rule.type ? ' ("' + truncate_(String(rule.type), 40) + '")' : '';
    throw new Error('Rule ' + (index + 1) + ' has an unknown type' + type + '.');
  }
  const config = rule.config && typeof rule.config === 'object' ? rule.config : {};
  const name = truncate_(String(rule.name || '').trim(), 60) || RULE_LABELS[rule.type];
  return { type: rule.type, name: name, enabled: rule.enabled !== false, config: normalizeConfig_(rule.type, config) };
}

function normalizeConfig_(type, config) {
  const columns = normalizeColumnKeys_(config.columns);
  if (type === 'trimWhitespace') {
    const legacy = ['trimAll', 'trimLeading', 'trimTrailing', 'trimInternal'].some(key => config[key] !== undefined);
    const modern = ['trimEnds', 'collapseSpaces', 'removeInvisible'].some(key => config[key] !== undefined);
    if (!legacy && !modern) return { columns: columns, trimLeading: true, trimTrailing: true, collapseSpaces: true, removeInvisible: true };
    const all = config.trimAll === true;
    const ends = config.trimEnds === true;
    return {
      columns: columns,
      trimLeading: all || ends || config.trimLeading === true,
      trimTrailing: all || ends || config.trimTrailing === true,
      collapseSpaces: all || config.collapseSpaces === true || config.trimInternal === true,
      removeInvisible: all || config.removeInvisible === true
    };
  }
  if (type === 'convertCase') {
    const caseType = config.caseType === undefined || config.caseType === '' ? 'title' : String(config.caseType);
    if (!Object.prototype.hasOwnProperty.call(CASE_LABELS, caseType)) throw new Error('Unknown case type "' + truncate_(caseType, 20) + '".');
    return { columns: columns, caseType: caseType };
  }
  if (type === 'standardizeData') {
    const dateFormat = config.dateFormat ? String(config.dateFormat) : 'auto';
    if (!Object.prototype.hasOwnProperty.call(DATE_FORMATS, dateFormat)) throw new Error('Unknown date format "' + truncate_(dateFormat, 20) + '".');
    let decimalPlaces = null;
    if (config.decimalPlaces !== undefined && config.decimalPlaces !== null && config.decimalPlaces !== '') {
      decimalPlaces = Number(config.decimalPlaces);
      if (!Number.isInteger(decimalPlaces) || decimalPlaces < 0 || decimalPlaces > 6) throw new Error('Decimal places must be a whole number from 0 to 6.');
    }
    return {
      columns: columns,
      standardizePhones: config.standardizePhones === true,
      standardizeEmails: config.standardizeEmails === true,
      standardizeNumbers: config.standardizeNumbers === true,
      standardizeDates: config.standardizeDates === true,
      dateFormat: dateFormat,
      dateOrder: config.dateOrder === 'MDY' || config.dateOrder === 'DMY' ? config.dateOrder : null,
      decimalSeparator: config.decimalSeparator === '.' || config.decimalSeparator === ',' ? config.decimalSeparator : null,
      decimalPlaces: decimalPlaces
    };
  }
  if (type === 'removeDuplicates') {
    return { columns: columns, ignoreCase: config.ignoreCase !== false, ignoreSpaces: config.ignoreSpaces !== false };
  }
  const neither = config.removeEmptyRows === undefined && config.removeEmptyColumns === undefined;
  return { columns: null, removeEmptyRows: neither || config.removeEmptyRows === true, removeEmptyColumns: neither || config.removeEmptyColumns === true };
}

function normalizeColumnKeys_(columns) {
  if (!Array.isArray(columns)) return null;
  const keys = [];
  columns.forEach(column => {
    const key = typeof column === 'number' ? column : String(column === null || column === undefined ? '' : column).trim();
    if (key === '' || keys.indexOf(key) >= 0 || keys.length >= 200) return;
    keys.push(key);
  });
  return keys.length ? keys : null;
}

/** Column keys (header names or letters; numbers are 0-based indexes) to model column indexes. */
function resolveColumns_(model, keys, ruleName) {
  if (!keys) return null;
  const indexes = [];
  const missing = [];
  const headerNames = model.hasHeaders ? model.rows[0].values.map((value, j) => displayOf_(model, value, model.rows[0].formats[j]).trim().toLowerCase()) : [];
  keys.forEach(key => {
    let found = [];
    if (typeof key === 'number') {
      if (Number.isInteger(key) && key >= 0 && key < model.cols.length) found = [key];
    } else {
      headerNames.forEach((name, j) => {
        if (name && name === key.toLowerCase()) found.push(j);
      });
      if (!found.length && /^[A-Za-z]{1,3}$/.test(key)) {
        const j = model.cols.indexOf(lettersToColumn_(key));
        if (j >= 0) found = [j];
      }
    }
    if (!found.length) missing.push(String(key));
    found.forEach(j => {
      if (indexes.indexOf(j) < 0) indexes.push(j);
    });
  });
  if (missing.length) {
    throw new Error('Rule "' + ruleName + '": column ' + missing.map(name => '"' + truncate_(name, 40) + '"').join(', ') +
      ' was not found on "' + model.target.sheetName + '".' + (model.hasHeaders ? ' Pick the columns again.' : ' If the first row holds column names, tick "First row is a header".'));
  }
  return indexes.sort((a, b) => a - b);
}

function runRules_(model, rules) {
  return rules.map(rule => {
    const result = {
      name: rule.name,
      type: rule.type,
      changedCells: 0,
      formattedCells: 0,
      removedRows: 0,
      removedColumns: 0,
      skipped: { formulas: 0, leadingZeros: 0, unrecognized: 0, emailsAndLinks: 0 },
      notes: [],
      examples: []
    };
    const columns = resolveColumns_(model, rule.config.columns, rule.name);
    if (rule.type === 'trimWhitespace') ruleTrimWhitespace_(model, rule.config, columns, result);
    else if (rule.type === 'convertCase') ruleConvertCase_(model, rule.config, columns, result);
    else if (rule.type === 'standardizeData') ruleStandardize_(model, rule.config, columns, result);
    else if (rule.type === 'removeDuplicates') ruleRemoveDuplicates_(model, rule.config, columns, result);
    else ruleRemoveEmpty_(model, rule.config, result);
    result.summary = describeRuleResult_(result);
    return result;
  });
}

/** Calls fn(row, columnIndex, writable) for the data cells of the target area (error values skipped). */
function forEachCell_(model, columns, fn) {
  const area = model.area;
  const indexes = columns || model.cols.map((col, j) => j);
  model.rows.forEach(row => {
    if (row.header || row.sheetRow < area.r1 || row.sheetRow > area.r2) return;
    indexes.forEach(j => {
      const col = model.cols[j];
      if (col < area.c1 || col > area.c2 || isErrorValue_(row.values[j])) return;
      fn(row, j, !model.protectedCells.has(cellKey_(row.sheetRow, col)));
    });
  });
}

/** Spreadsheet error results such as #VALUE! or #N/A (returned as text by getValues). */
function isErrorValue_(value) {
  return typeof value === 'string' && /^#(N\/A|VALUE!|REF!|DIV\/0!|NAME\?|NUM!|NULL!|ERROR!|SPILL!|CALC!)$/.test(value);
}

function ruleTrimWhitespace_(model, config, columns, result) {
  if (!config.trimLeading && !config.trimTrailing && !config.collapseSpaces && !config.removeInvisible) {
    result.notes.push('Choose at least one kind of whitespace to clean.');
    return;
  }
  forEachCell_(model, columns, (row, j, writable) => {
    const value = row.values[j];
    if (typeof value !== 'string' || value === '') return;
    const cleaned = cleanWhitespace_(value, config);
    if (cleaned === value) return;
    if (!writable) {
      result.skipped.formulas++;
      return;
    }
    setCell_(model, row, j, cleaned, result);
  });
}

function ruleConvertCase_(model, config, columns, result) {
  forEachCell_(model, columns, (row, j, writable) => {
    const value = row.values[j];
    if (typeof value !== 'string' || !/\p{L}/u.test(value)) return;
    const converted = convertCaseText_(value, config.caseType);
    if (converted === value) return;
    const text = value.trim();
    if (isUrl_(text) || (isEmail_(text) && config.caseType !== 'lower')) {
      result.skipped.emailsAndLinks++;
      return;
    }
    if (!writable) {
      result.skipped.formulas++;
      return;
    }
    setCell_(model, row, j, converted, result);
  });
}

function ruleStandardize_(model, config, columns, result) {
  if (!config.standardizePhones && !config.standardizeEmails && !config.standardizeNumbers && !config.standardizeDates) {
    result.notes.push('Choose at least one thing to standardize: phone numbers, email addresses, numbers or dates.');
    return;
  }
  const savedOrder = model.dateOrder;
  const savedSeparator = model.decimalSeparator;
  if (config.dateOrder) model.dateOrder = config.dateOrder;
  if (config.decimalSeparator) model.decimalSeparator = config.decimalSeparator;
  try {
    const profiles = columns ? null : profileColumns_(model);
    const pick = (type, label) => {
      if (columns) return columns;
      const picked = profiles.filter(profile => profile.type === type).map(profile => profile.index);
      if (!picked.length) result.notes.push('No ' + label + ' columns were found. Pick the columns in the rule to standardize them anyway.');
      return picked;
    };
    if (config.standardizeEmails) standardizeEmails_(model, columns, result);
    if (config.standardizePhones) standardizePhones_(model, pick('phone', 'phone number'), result);
    if (config.standardizeNumbers) {
      if (profiles) {
        profiles.filter(profile => profile.type === 'code').forEach(profile => {
          result.notes.push('Kept "' + (profile.name || 'Column ' + profile.letter) + '" as text: it holds codes with leading zeros.');
        });
      }
      standardizeNumbers_(model, pick('number', 'number'), config, result);
    }
    if (config.standardizeDates) standardizeDates_(model, pick('date', 'date'), config, result);
  } finally {
    model.dateOrder = savedOrder;
    model.decimalSeparator = savedSeparator;
  }
}

function standardizeEmails_(model, columns, result) {
  forEachCell_(model, columns, (row, j, writable) => {
    const value = row.values[j];
    if (typeof value !== 'string') return;
    const text = value.trim();
    if (!isEmail_(text)) return;
    const email = text.toLowerCase();
    if (email === value) return;
    if (!writable) {
      result.skipped.formulas++;
      return;
    }
    setCell_(model, row, j, email, result);
  });
}

function standardizePhones_(model, columns, result) {
  if (!columns.length) return;
  forEachCell_(model, columns, (row, j, writable) => {
    const value = row.values[j];
    let text;
    if (typeof value === 'number') {
      if (!Number.isInteger(value) || value <= 0) return;
      text = String(value);
    } else if (typeof value === 'string') {
      text = value.trim();
    } else {
      return;
    }
    if ((text.match(/\d/g) || []).length < 7) return;
    const formatted = formatPhone_(text);
    if (formatted === null) {
      result.skipped.unrecognized++;
      return;
    }
    if (formatted === value) return;
    if (!writable) {
      result.skipped.formulas++;
      return;
    }
    setCell_(model, row, j, formatted, result);
  });
}

function standardizeNumbers_(model, columns, config, result) {
  if (!columns.length) return;
  const decimals = config.decimalPlaces;
  forEachCell_(model, columns, (row, j, writable) => {
    const value = row.values[j];
    if (typeof value === 'number') {
      if (decimals !== null) setFormat_(model, row, j, numberFormatWithDecimals_(row.formats[j], decimals), result);
      return;
    }
    if (typeof value !== 'string' || !value.trim()) return;
    const parsed = parseNumberText_(value.trim(), model.decimalSeparator);
    if (!parsed || parsed.tooLong) {
      if (/\d/.test(value)) result.skipped.unrecognized++;
      return;
    }
    if (parsed.leadingZero) {
      result.skipped.leadingZeros++;
      return;
    }
    if (!writable) {
      result.skipped.formulas++;
      return;
    }
    setCell_(model, row, j, parsed.value, result, numberFormatFor_(row.formats[j], parsed, decimals));
  });
}

function standardizeDates_(model, columns, config, result) {
  if (!columns.length) return;
  const chosen = DATE_FORMATS[config.dateFormat];
  const columnFormats = {};
  if (!chosen) {
    columns.forEach(j => {
      columnFormats[j] = commonDateFormat_(model, j);
    });
  }
  forEachCell_(model, columns, (row, j, writable) => {
    const value = row.values[j];
    if (isDate_(value)) {
      if (chosen) setFormat_(model, row, j, chosen + (hasTimeOfDay_(value, model.timeZone) ? ' hh:mm' : ''), result);
      return;
    }
    if (typeof value !== 'string' || !value.trim()) return;
    const parts = parseDateText_(value.trim(), model.dateOrder);
    if (!parts) {
      if (/\d/.test(value)) result.skipped.unrecognized++;
      return;
    }
    if (!writable) {
      result.skipped.formulas++;
      return;
    }
    const base = chosen || columnFormats[j];
    const format = parts.hasTime && !/h/i.test(base) ? base + ' hh:mm' : base;
    setCell_(model, row, j, zonedDate_(parts, model.timeZone), result, format);
  });
}

/** The most common number format of the real dates in a column (or a locale default). */
function commonDateFormat_(model, j) {
  const counts = {};
  let best = null;
  model.rows.forEach(row => {
    if (row.header || !isDate_(row.values[j])) return;
    const format = String(row.formats[j] || '');
    if (!sheetsToJavaDatePattern_(format)) return;
    counts[format] = (counts[format] || 0) + 1;
    if (!best || counts[format] > counts[best]) best = format;
  });
  return best || model.defaultDateFormat;
}

function ruleRemoveDuplicates_(model, config, columns, result) {
  const duplicates = findDuplicateRows_(model, columns, config);
  duplicates.forEach(duplicate => {
    addExample_(model, result, () => ({
      cell: 'Row ' + duplicate.sheetRow,
      before: rowSummary_(model, model.rows[duplicate.index]),
      after: 'Removed: duplicate of row ' + duplicate.of
    }));
  });
  for (let k = duplicates.length - 1; k >= 0; k--) deleteModelRow_(model, duplicates[k].index, result);
}

function ruleRemoveEmpty_(model, config, result) {
  if (!config.removeEmptyRows && !config.removeEmptyColumns) {
    result.notes.push('Choose empty rows, empty columns or both.');
    return;
  }
  if (config.removeEmptyRows) {
    const empty = [];
    model.rows.forEach((row, i) => {
      if (!row.header && row.values.every((value, j) => isBlankCell_(value, row.formulas[j]))) empty.push(i);
    });
    empty.forEach(i => addExample_(model, result, () => ({ cell: 'Row ' + model.rows[i].sheetRow, before: '(empty)', after: 'Removed: empty row' })));
    for (let k = empty.length - 1; k >= 0; k--) deleteModelRow_(model, empty[k], result);
  }
  if (config.removeEmptyColumns) {
    const empty = [];
    model.cols.forEach((col, j) => {
      if (model.rows.every(row => isBlankCell_(row.values[j], row.formulas[j]))) empty.push(j);
    });
    if (empty.length === model.cols.length) empty.shift();
    empty.forEach(j => addExample_(model, result, () => ({ cell: 'Column ' + columnLetter_(model.cols[j]), before: '(empty)', after: 'Removed: empty column' })));
    for (let k = empty.length - 1; k >= 0; k--) deleteModelColumn_(model, empty[k], result);
  }
}

/** Rows whose compared values match an earlier row. Rows with nothing to compare never match. */
function findDuplicateRows_(model, columns, options) {
  const indexes = columns || model.cols.map((col, j) => j);
  const seen = new Map();
  const duplicates = [];
  model.rows.forEach((row, i) => {
    if (row.header) return;
    const parts = indexes.map(j => duplicateKeyPart_(row.values[j], options, model));
    if (parts.every(part => part === '')) return;
    const key = JSON.stringify(parts);
    if (seen.has(key)) duplicates.push({ index: i, sheetRow: row.sheetRow, of: seen.get(key) });
    else seen.set(key, row.sheetRow);
  });
  return duplicates;
}

function duplicateKeyPart_(value, options, model) {
  if (value === '' || value === null || value === undefined) return '';
  if (isDate_(value)) return 'd' + value.getTime();
  if (typeof value === 'number') return 'n' + value;
  if (typeof value === 'boolean') return 'b' + value;
  let text = String(value);
  if (options.ignoreSpaces) text = cleanWhitespace_(text, { trimLeading: true, trimTrailing: true, collapseSpaces: true, removeInvisible: true });
  if (text === '') return '';
  if (options.ignoreCase) text = text.toLowerCase();
  if (options.ignoreSpaces || options.ignoreCase) {
    const number = parseNumberText_(text, model.decimalSeparator);
    if (number && !number.tooLong && !number.leadingZero && !number.symbol && !number.percent) return 'n' + number.value;
  }
  return 's' + text;
}

function deleteModelRow_(model, index, result) {
  const row = model.rows.splice(index, 1)[0];
  model.deletedRows.push(row.sheetRow);
  result.removedRows++;
}

function deleteModelColumn_(model, index, result) {
  const col = model.cols.splice(index, 1)[0];
  model.rows.forEach(row => {
    row.values.splice(index, 1);
    row.formulas.splice(index, 1);
    row.formats.splice(index, 1);
    if (row.display) row.display.splice(index, 1);
  });
  model.deletedCols.push(col);
  result.removedColumns++;
}

/** Records a new cell value (and optionally a new number format) in the model. */
function setCell_(model, row, j, value, result, newFormat) {
  const col = model.cols[j];
  const key = cellKey_(row.sheetRow, col);
  const oldValue = row.values[j];
  const oldFormat = row.formats[j];
  if (newFormat && newFormat !== row.formats[j]) {
    row.formats[j] = newFormat;
    model.formatChanges.set(key, { row: row.sheetRow, col: col, format: newFormat });
  }
  row.values[j] = value;
  model.valueChanges.set(key, { row: row.sheetRow, col: col, value: value, plainText: row.formats[j] === '@' });
  result.changedCells++;
  addExample_(model, result, () => {
    const before = row.display ? row.display[j] : displayOf_(model, oldValue, oldFormat);
    const after = displayOf_(model, value, row.formats[j]);
    if (row.display) row.display[j] = after;
    let kind = '';
    if (typeof oldValue === 'string' && typeof value === 'number') kind = ' (number)';
    else if (typeof oldValue === 'string' && isDate_(value)) kind = ' (date)';
    return { cell: a1_(row.sheetRow, col), before: before, after: after + kind };
  });
}

/** Records a new number format for a cell; the value stays as it is. */
function setFormat_(model, row, j, format, result) {
  if (!format || format === row.formats[j]) return;
  const col = model.cols[j];
  const oldFormat = row.formats[j];
  row.formats[j] = format;
  model.formatChanges.set(cellKey_(row.sheetRow, col), { row: row.sheetRow, col: col, format: format });
  result.formattedCells++;
  addExample_(model, result, () => {
    const before = row.display ? row.display[j] : displayOf_(model, row.values[j], oldFormat);
    const after = displayOf_(model, row.values[j], format);
    if (row.display) row.display[j] = after;
    return { cell: a1_(row.sheetRow, col), before: before, after: after };
  });
}

function addExample_(model, result, makeExample) {
  if (result.examples.length < model.sampleSize) result.examples.push(makeExample());
}

function rowSummary_(model, row) {
  const parts = [];
  row.values.forEach((value, j) => {
    if (parts.length >= 3 || isBlankCell_(value, row.formulas[j])) return;
    parts.push(row.display ? row.display[j] : displayOf_(model, value, row.formats[j]));
  });
  return truncate_(parts.join(' | '), 90);
}

function totals_(model) {
  const deletedRows = {};
  const deletedCols = {};
  model.deletedRows.forEach(row => {
    deletedRows[row] = true;
  });
  model.deletedCols.forEach(col => {
    deletedCols[col] = true;
  });
  const kept = change => !deletedRows[change.row] && !deletedCols[change.col];
  let changedCells = 0;
  let formattedCells = 0;
  model.valueChanges.forEach(change => {
    if (kept(change)) changedCells++;
  });
  model.formatChanges.forEach(change => {
    if (kept(change) && !model.valueChanges.has(cellKey_(change.row, change.col))) formattedCells++;
  });
  const removedRows = model.deletedRows.length;
  const removedColumns = model.deletedCols.length;
  return {
    changedCells: changedCells,
    formattedCells: formattedCells,
    removedRows: removedRows,
    removedColumns: removedColumns,
    anyChange: changedCells + formattedCells + removedRows + removedColumns > 0
  };
}

function summaryMessage_(totals, results, sheetName, preview) {
  if (!totals.anyChange) {
    const notes = [];
    results.forEach(result => result.notes.forEach(note => {
      if (notes.indexOf(note) < 0) notes.push(note);
    }));
    return 'Nothing to change in "' + sheetName + '".' + (notes.length ? ' ' + notes.join(' ') : '');
  }
  const parts = [];
  if (totals.changedCells) parts.push((preview ? 'change ' : 'changed ') + plural_(totals.changedCells, 'cell'));
  if (totals.formattedCells) parts.push((preview ? 'reformat ' : 'reformatted ') + plural_(totals.formattedCells, 'cell'));
  if (totals.removedRows) parts.push((preview ? 'remove ' : 'removed ') + plural_(totals.removedRows, 'row'));
  if (totals.removedColumns) parts.push((preview ? 'remove ' : 'removed ') + plural_(totals.removedColumns, 'column'));
  const list = parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0];
  return preview ? 'This will ' + list + ' in "' + sheetName + '".' : list.charAt(0).toUpperCase() + list.slice(1) + ' in "' + sheetName + '".';
}

function describeRuleResult_(result) {
  const parts = [];
  if (result.changedCells) parts.push(plural_(result.changedCells, 'cell') + ' changed');
  if (result.formattedCells) parts.push(plural_(result.formattedCells, 'cell') + ' reformatted');
  if (result.removedRows) parts.push(plural_(result.removedRows, 'row') + ' removed');
  if (result.removedColumns) parts.push(plural_(result.removedColumns, 'column') + ' removed');
  const skipped = result.skipped;
  if (skipped.formulas) parts.push(plural_(skipped.formulas, 'formula cell') + ' left unchanged');
  if (skipped.emailsAndLinks) parts.push(plural_(skipped.emailsAndLinks, 'email or link', 'emails or links') + ' left unchanged');
  if (skipped.leadingZeros) parts.push(plural_(skipped.leadingZeros, 'value') + ' with leading zeros kept as text');
  if (skipped.unrecognized) parts.push(plural_(skipped.unrecognized, 'value') + ' not recognized and left as is');
  return parts.length ? parts.join('; ') : 'No changes needed';
}

function areaLabel_(model) {
  const area = model.area;
  return a1_(area.r1, area.c1) + ':' + a1_(area.r2, area.c2);
}

// ---------------------------------------------------------------------------
// Writing changes
// ---------------------------------------------------------------------------

/**
 * Writes only the cells that changed (grouped into runs of adjacent cells), then deletes rows and
 * columns from the bottom/right. Number formats are written before values so text-formatted cells
 * can receive numbers and dates.
 */
function writeModel_(model) {
  const sheet = model.sheet;
  const deletedRows = {};
  const deletedCols = {};
  model.deletedRows.forEach(row => {
    deletedRows[row] = true;
  });
  model.deletedCols.forEach(col => {
    deletedCols[col] = true;
  });
  const kept = change => !deletedRows[change.row] && !deletedCols[change.col];
  const formats = [];
  const values = [];
  model.formatChanges.forEach(change => {
    if (kept(change)) formats.push(change);
  });
  model.valueChanges.forEach(change => {
    if (kept(change)) values.push(change);
  });
  writeCells_(sheet, formats, (range, grid) => range.setNumberFormats(grid.map(line => line.map(change => change.format))));
  writeCells_(sheet, values, (range, grid) => range.setValues(grid.map(line => line.map(change => toCellInput_(change.value, change.plainText)))));

  const rowRuns = descendingRuns_(model.deletedRows);
  const colRuns = descendingRuns_(model.deletedCols);
  if (rowRuns.length && sheet.getMaxRows() - model.deletedRows.length <= sheet.getFrozenRows()) {
    sheet.insertRowsAfter(sheet.getMaxRows(), 1);
  }
  rowRuns.forEach(run => sheet.deleteRows(run.start, run.count));
  if (colRuns.length && sheet.getMaxColumns() - model.deletedCols.length <= sheet.getFrozenColumns()) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), 1);
  }
  colRuns.forEach(run => sheet.deleteColumns(run.start, run.count));
}

/** Writes cells in runs of adjacent cells, choosing rows or columns, whichever needs fewer calls. */
function writeCells_(sheet, cells, write) {
  if (!cells.length) return;
  const byColumn = buildRuns_(cells, true);
  const byRow = buildRuns_(cells, false);
  const columnwise = byColumn.length <= byRow.length;
  (columnwise ? byColumn : byRow).forEach(run => {
    if (columnwise) write(sheet.getRange(run.start, run.fixed, run.cells.length, 1), run.cells.map(cell => [cell]));
    else write(sheet.getRange(run.fixed, run.start, 1, run.cells.length), [run.cells]);
  });
}

function buildRuns_(cells, columnwise) {
  const groups = {};
  cells.forEach(cell => {
    const fixed = columnwise ? cell.col : cell.row;
    (groups[fixed] = groups[fixed] || []).push(cell);
  });
  const runs = [];
  Object.keys(groups).forEach(fixed => {
    const position = cell => (columnwise ? cell.row : cell.col);
    const list = groups[fixed].sort((a, b) => position(a) - position(b));
    let run = null;
    list.forEach(cell => {
      const at = position(cell);
      if (run && at === run.end + 1) {
        run.cells.push(cell);
        run.end = at;
      } else {
        run = { fixed: Number(fixed), start: at, end: at, cells: [cell] };
        runs.push(run);
      }
    });
  });
  return runs;
}

function descendingRuns_(numbers) {
  const sorted = numbers.slice().sort((a, b) => b - a);
  const runs = [];
  sorted.forEach(n => {
    const last = runs[runs.length - 1];
    if (last && n === last.start - 1) {
      last.start = n;
      last.count++;
    } else {
      runs.push({ start: n, count: 1 });
    }
  });
  return runs;
}

/** Values to write: text that Sheets would re-interpret (numbers, dates, formulas) is kept as text. */
function toCellInput_(value, plainText) {
  if (typeof value !== 'string' || value === '' || plainText) return value;
  return needsTextMarker_(value) ? '\'' + value : value;
}

function needsTextMarker_(text) {
  if (TEXT_MARKER_PATTERNS.some(pattern => pattern.test(text))) return true;
  return /\d/.test(text) && MONTH_DATE_MARKER_RE.test(text);
}
