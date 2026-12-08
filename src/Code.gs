/**
 * CleanSheet - Data Cleaning & Standardization for Google Sheets
 * Clean and standardize messy data with comprehensive cleaning tools
 */

const CLEANSHEET_VERSION = '1.1.0';
const LOG_KEY = 'CLEANSHEET_LOGS';
const BACKUPS_KEY = 'CLEANSHEET_BACKUPS';
const TEMPLATE_KEY_PREFIX = 'CLEANSHEET_TEMPLATE_';
const LEGACY_TEMPLATES_KEY = 'CLEANSHEET_TEMPLATES';
const BACKUP_SHEET_PREFIX = 'CleanSheet backup';
const MAX_LOG_ENTRIES = 40;
const MAX_LOG_BYTES = 8000;
const MAX_RULES = 20;
const MAX_TEMPLATES = 30;
const MAX_TEMPLATE_BYTES = 8500;

const RULE_LABELS = {
  trimWhitespace: 'Trim whitespace',
  removeDuplicates: 'Remove duplicate rows',
  convertCase: 'Convert case',
  standardizeData: 'Standardize data',
  removeEmptyRowsColumns: 'Remove empty rows/columns'
};

const CASE_LABELS = {
  upper: 'UPPERCASE',
  lower: 'lowercase',
  title: 'Title Case',
  sentence: 'Sentence case',
  camel: 'camelCase',
  pascal: 'PascalCase'
};

const DEFAULT_SETTINGS = {
  autoBackup: true,
  backupsToKeep: 3,
  confirmActions: true,
  logOperations: true,
  defaultSampleSize: 10
};

const SETTING_KEYS = {
  autoBackup: 'CS_AUTO_BACKUP',
  backupsToKeep: 'CS_BACKUPS_TO_KEEP',
  confirmActions: 'CS_CONFIRM_ACTIONS',
  logOperations: 'CS_LOG_OPERATIONS',
  defaultSampleSize: 'CS_SAMPLE_SIZE'
};

// ---------------------------------------------------------------------------
// Menu and dialogs
// ---------------------------------------------------------------------------

/**
 * Creates the add-on menu when the spreadsheet opens. Works in every authorization mode:
 * it only builds the menu.
 * @param {GoogleAppsScript.Events.SheetsOnOpen} e
 */
function onOpen(e) {
  const ui = SpreadsheetApp.getUi();
  ui.createAddonMenu()
    .addItem('Open Data Cleaner', 'showSidebar')
    .addSeparator()
    .addSubMenu(ui.createMenu('Quick Clean')
      .addItem('Remove Duplicate Rows', 'quickRemoveDuplicates')
      .addItem('Trim Whitespace', 'quickTrimWhitespace')
      .addItem('Fix Case (Title Case)', 'quickFixCase')
      .addItem('Remove Empty Rows', 'quickRemoveEmptyRows'))
    .addItem('Find Near Duplicates', 'findNearDuplicatesFromMenu')
    .addItem('Check Data Quality', 'findDataIssuesFromMenu')
    .addItem('Undo Last Clean', 'undoLastCleanFromMenu')
    .addSeparator()
    .addItem('Settings', 'showSettings')
    .addItem('Help', 'showHelp')
    .addToUi();
}

/**
 * Runs when the add-on is installed from the Google Workspace Marketplace, so the menu
 * appears without reloading the spreadsheet.
 * @param {GoogleAppsScript.Events.AddonOnInstall} e
 */
function onInstall(e) {
  onOpen(e);
}

/**
 * Shows the main sidebar interface
 */
function showSidebar() {
  const html = HtmlService.createTemplateFromFile('Sidebar').evaluate().setTitle('CleanSheet');
  SpreadsheetApp.getUi().showSidebar(html);
}

/**
 * Shows the settings dialog
 */
function showSettings() {
  const html = HtmlService.createTemplateFromFile('Settings').evaluate().setWidth(460).setHeight(500);
  SpreadsheetApp.getUi().showModalDialog(html, 'CleanSheet Settings');
}

/**
 * Shows the help dialog
 */
function showHelp() {
  const template = HtmlService.createTemplateFromFile('Help');
  template.version = CLEANSHEET_VERSION;
  SpreadsheetApp.getUi().showModalDialog(template.evaluate().setWidth(620).setHeight(560), 'CleanSheet Help');
}

/**
 * Include function for HTML templating
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/**
 * Gets settings for the add-on (stored per spreadsheet).
 */
function getSettings() {
  const stored = PropertiesService.getDocumentProperties().getProperties();
  const flag = (key, fallback) => (stored[key] === undefined ? fallback : stored[key] === 'true');
  return {
    autoBackup: flag(SETTING_KEYS.autoBackup, DEFAULT_SETTINGS.autoBackup),
    backupsToKeep: clampInt_(stored[SETTING_KEYS.backupsToKeep], DEFAULT_SETTINGS.backupsToKeep, 1, 10),
    confirmActions: flag(SETTING_KEYS.confirmActions, DEFAULT_SETTINGS.confirmActions),
    logOperations: flag(SETTING_KEYS.logOperations, DEFAULT_SETTINGS.logOperations),
    defaultSampleSize: clampInt_(stored[SETTING_KEYS.defaultSampleSize], DEFAULT_SETTINGS.defaultSampleSize, 1, 50)
  };
}

/**
 * Saves settings for the add-on.
 * @param {{autoBackup: boolean, backupsToKeep: number, confirmActions: boolean, logOperations: boolean, defaultSampleSize: number}} settings
 */
function saveSettings(settings) {
  if (!settings || typeof settings !== 'object') throw new Error('No settings were received.');
  const current = getSettings();
  const next = {
    autoBackup: readBoolean_(settings.autoBackup, current.autoBackup),
    backupsToKeep: readWholeNumber_(settings.backupsToKeep, current.backupsToKeep, 1, 10, 'Backups to keep'),
    confirmActions: readBoolean_(settings.confirmActions, current.confirmActions),
    logOperations: readBoolean_(settings.logOperations, current.logOperations),
    defaultSampleSize: readWholeNumber_(settings.defaultSampleSize, current.defaultSampleSize, 1, 50, 'Examples shown in previews')
  };
  const values = {};
  Object.keys(SETTING_KEYS).forEach(key => {
    values[SETTING_KEYS[key]] = String(next[key]);
  });
  PropertiesService.getDocumentProperties().setProperties(values);
  if (next.backupsToKeep < current.backupsToKeep) pruneBackups_(SpreadsheetApp.getActiveSpreadsheet(), next.backupsToKeep);
  return { success: true, settings: next, message: 'Settings saved.' };
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

/**
 * Analyzes the active sheet: size, header row, column types and data quality issues.
 * Returns plain data only (google.script.run cannot send dates).
 * @param {{hasHeaders?: boolean, forSheet?: string}} options
 */
function getSheetInfo(options) {
  const target = openTarget_(options, false);
  const model = loadModel_(target, { display: false, sampleSize: 0 });
  const analysis = analyzeModel_(model);
  analysis.undo = describeUndo_();
  return analysis;
}

function analyzeModel_(model) {
  const profiles = profileColumns_(model);
  const keys = columnKeys_(model);
  const issues = {
    duplicates: findDuplicateRows_(model, null, { ignoreCase: true, ignoreSpaces: true }).length,
    emptyRows: 0,
    emptyCells: 0,
    whitespaceIssues: 0,
    caseInconsistencies: 0,
    numbersAsText: 0,
    datesAsText: 0,
    formatInconsistencies: 0,
    emptyColumns: 0
  };
  const emptyColumn = model.cols.map((col, j) => model.rows.every(row => isBlankCell_(row.values[j], row.formulas[j])));
  issues.emptyColumns = emptyColumn.filter(Boolean).length;
  const allWhitespace = { trimLeading: true, trimTrailing: true, collapseSpaces: true, removeInvisible: true };
  let dataRows = 0;
  model.rows.forEach(row => {
    if (row.header) return;
    dataRows++;
    if (row.values.every((value, j) => isBlankCell_(value, row.formulas[j]))) {
      issues.emptyRows++;
      return;
    }
    row.values.forEach((value, j) => {
      if (emptyColumn[j]) return;
      if (isBlankCell_(value, row.formulas[j])) {
        issues.emptyCells++;
      } else if (typeof value === 'string' && !model.protectedCells.has(cellKey_(row.sheetRow, model.cols[j])) &&
          cleanWhitespace_(value, allWhitespace) !== value) {
        issues.whitespaceIssues++;
      }
    });
  });
  profiles.forEach(profile => {
    issues.caseInconsistencies += profile.caseVariants;
    if (profile.type === 'number') issues.numbersAsText += profile.numericText;
    if (profile.type === 'date') issues.datesAsText += profile.dateText;
  });
  issues.formatInconsistencies = issues.numbersAsText + issues.datesAsText;

  return {
    success: true,
    sheetName: model.target.sheetName,
    numRows: model.rows.length,
    numCols: model.cols.length,
    dataRows: dataRows,
    hasHeaders: model.hasHeaders,
    columns: profiles.map((profile, j) => ({
      key: keys[j],
      letter: profile.letter,
      name: profile.name || 'Column ' + profile.letter,
      type: profile.type,
      typeLabel: typeLabel_(profile.type),
      blanks: profile.blank,
      filled: profile.total - profile.blank
    })),
    issues: issues,
    formulaCells: model.formulaCount,
    arrayCells: model.arrayCount,
    defaults: {
      dateOrder: model.dateOrder,
      decimalSeparator: model.decimalSeparator,
      timeZone: model.timeZone,
      locale: model.locale
    }
  };
}

function typeLabel_(type) {
  return {
    number: 'Numbers',
    code: 'Codes (leading zeros)',
    date: 'Dates',
    phone: 'Phone numbers',
    email: 'Email addresses',
    url: 'Links',
    boolean: 'TRUE/FALSE',
    text: 'Text',
    mixed: 'Mixed',
    empty: 'Empty'
  }[type] || 'Text';
}

/** Describes each column: counts of each kind of value, the dominant type and case variants. */
function profileColumns_(model) {
  return model.cols.map((col, j) => {
    const profile = {
      index: j, col: col, letter: columnLetter_(col), name: '', total: 0, blank: 0, number: 0, numericText: 0,
      code: 0, date: 0, dateText: 0, email: 0, url: 0, phone: 0, phoneLike: 0, boolean: 0, text: 0, error: 0, caseVariants: 0, type: 'empty'
    };
    if (model.hasHeaders) profile.name = displayOf_(model, model.rows[0].values[j], model.rows[0].formats[j]).trim();
    const variants = new Map();
    model.rows.forEach(row => {
      if (row.header) return;
      profile.total++;
      const value = row.values[j];
      const kind = classifyValue_(value, model);
      profile[kind.kind]++;
      if (kind.phoneLike) profile.phoneLike++;
      if (kind.kind === 'text' || kind.kind === 'email' || kind.kind === 'url') {
        if (model.protectedCells.has(cellKey_(row.sheetRow, col))) return;
        const exact = String(value).replace(/\s+/g, ' ').trim();
        const key = exact.toLowerCase();
        if (!variants.has(key)) variants.set(key, new Map());
        const group = variants.get(key);
        group.set(exact, (group.get(exact) || 0) + 1);
      }
    });
    variants.forEach(group => {
      if (group.size < 2) return;
      let total = 0;
      let most = 0;
      group.forEach(count => {
        total += count;
        most = Math.max(most, count);
      });
      profile.caseVariants += total - most;
    });
    const filled = profile.total - profile.blank - profile.error;
    const share = count => count >= 0.6 * filled;
    if (!filled) profile.type = 'empty';
    else if (profile.phone > 0 && share(profile.phone + profile.phoneLike)) profile.type = 'phone';
    else if (share(profile.number + profile.numericText + profile.code)) profile.type = profile.code > 0 ? 'code' : 'number';
    else if (share(profile.date + profile.dateText)) profile.type = 'date';
    else if (share(profile.email)) profile.type = 'email';
    else if (share(profile.url)) profile.type = 'url';
    else if (share(profile.boolean)) profile.type = 'boolean';
    else if (share(profile.text)) profile.type = 'text';
    else profile.type = 'mixed';
    return profile;
  });
}

function classifyValue_(value, model) {
  if (value === '' || value === null || value === undefined) return { kind: 'blank' };
  if (isErrorValue_(value)) return { kind: 'error' };
  if (typeof value === 'boolean') return { kind: 'boolean' };
  if (typeof value === 'number') return { kind: 'number', phoneLike: isPhoneDigits_(String(value)) };
  if (isDate_(value)) return { kind: 'date' };
  const text = String(value).trim();
  if (!text) return { kind: 'blank' };
  if (parseDateText_(text, model.dateOrder)) return { kind: 'dateText' };
  const number = parseNumberText_(text, model.decimalSeparator);
  if (number && !number.tooLong) {
    if (number.leadingZero) return { kind: 'code' };
    return { kind: 'numericText', phoneLike: /^\d+$/.test(text) && isPhoneDigits_(text) };
  }
  if (isEmail_(text)) return { kind: 'email' };
  if (isUrl_(text)) return { kind: 'url' };
  if (isPhoneText_(text)) return { kind: 'phone' };
  return { kind: 'text' };
}

/** Rule-config keys for each column: the header name when it is unique, otherwise the letter. */
function columnKeys_(model) {
  const names = model.cols.map((col, j) => (model.hasHeaders ? displayOf_(model, model.rows[0].values[j], model.rows[0].formats[j]).trim() : ''));
  const counts = {};
  names.forEach(name => {
    if (name) counts[name.toLowerCase()] = (counts[name.toLowerCase()] || 0) + 1;
  });
  return names.map((name, j) => (name && counts[name.toLowerCase()] === 1 ? name : columnLetter_(model.cols[j])));
}

// ---------------------------------------------------------------------------
// Cleaning: preview and apply
// ---------------------------------------------------------------------------

/**
 * Previews cleaning rules on the active sheet without changing anything.
 * @param {Object[]} rules [{type, name, enabled, config}]
 * @param {number=} sampleSize how many example changes to return per rule
 * @param {{hasHeaders?: boolean, forSheet?: string, scope?: string}=} options
 */
function previewCleaning(rules, sampleSize, options) {
  const enabled = enabledRules_(rules);
  const opts = options || {};
  const settings = getSettings();
  const target = openTarget_(opts, opts.scope === 'selection');
  const size = clampInt_(sampleSize, settings.defaultSampleSize, 1, 50);
  const model = loadModel_(target, { display: true, sampleSize: size });
  const results = runRules_(model, enabled);
  const totals = totals_(model);
  return {
    success: true,
    preview: true,
    sheetName: target.sheetName,
    range: areaLabel_(model),
    hasHeaders: model.hasHeaders,
    results: results,
    totals: totals,
    settings: { confirmActions: settings.confirmActions, autoBackup: settings.autoBackup },
    message: summaryMessage_(totals, results, target.sheetName, true)
  };
}

/**
 * Applies cleaning rules to the active sheet. Saves a backup first (unless turned off in
 * Settings), never changes formulas or header cells, and logs the operation.
 * @param {Object[]} rules [{type, name, enabled, config}]
 * @param {{hasHeaders?: boolean, forSheet?: string, requireSheet?: string, scope?: string}=} options
 */
function applyCleaningRules(rules, options) {
  const enabled = enabledRules_(rules);
  const opts = options || {};
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(10000)) throw new Error('Another CleanSheet change is running in this spreadsheet. Try again in a moment.');
  try {
    const target = openTarget_(opts, opts.scope === 'selection');
    const model = loadModel_(target, { display: false, sampleSize: 0 });
    const results = runRules_(model, enabled);
    const totals = totals_(model);
    if (!totals.anyChange) {
      return { success: true, changed: false, results: results, totals: totals, message: summaryMessage_(totals, results, target.sheetName, false), undo: describeUndo_() };
    }
    const settings = getSettings();
    const operation = truncate_(enabled.map(rule => rule.name).join(', '), 80);
    let backupSaved = false;
    if (settings.autoBackup) {
      try {
        createBackup_(model, operation, settings);
        backupSaved = true;
      } catch (error) {
        throw new Error('CleanSheet could not save a backup copy, so nothing was changed (' + errorMessage_(error) +
          '). Delete some sheets or turn off backups in Settings, then try again.');
      }
    }
    try {
      writeModel_(model);
      SpreadsheetApp.flush();
    } catch (error) {
      throw new Error('CleanSheet could not finish the changes: ' + errorMessage_(error) +
        (backupSaved ? ' Use Undo to restore the sheet as it was.' : ' Some cells may already have changed; use File > Version history to restore an earlier version.'));
    }
    const summary = summaryMessage_(totals, results, target.sheetName, false);
    logOperation_(operation, summary, target.sheetName, settings);
    return {
      success: true,
      changed: true,
      results: results,
      totals: totals,
      backupSaved: backupSaved,
      message: summary + (backupSaved ? ' A backup was saved, so you can undo this.' : ''),
      undo: describeUndo_()
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Removes duplicate rows (header row kept, first occurrence kept).
 * @param {{columns?: string[], ignoreCase?: boolean, ignoreSpaces?: boolean, hasHeaders?: boolean}} config
 */
function removeDuplicates(config) {
  return applySingleRule_('removeDuplicates', config);
}

/**
 * Trims whitespace in text cells.
 * @param {{columns?: string[], trimEnds?: boolean, collapseSpaces?: boolean, removeInvisible?: boolean, hasHeaders?: boolean}} config
 */
function trimWhitespace(config) {
  return applySingleRule_('trimWhitespace', config);
}

/**
 * Converts text case.
 * @param {{caseType: string, columns?: string[], hasHeaders?: boolean}} config
 */
function convertCase(config) {
  return applySingleRule_('convertCase', config);
}

/**
 * Standardizes phone numbers, email addresses, numbers stored as text and dates.
 * @param {Object} config
 */
function standardizeData(config) {
  return applySingleRule_('standardizeData', config);
}

/**
 * Removes empty rows and/or empty columns.
 * @param {{removeEmptyRows?: boolean, removeEmptyColumns?: boolean, hasHeaders?: boolean}} config
 */
function removeEmptyRowsColumns(config) {
  return applySingleRule_('removeEmptyRowsColumns', config);
}

function applySingleRule_(type, config) {
  const settings = config && typeof config === 'object' ? config : {};
  return applyCleaningRules([{ type: type, name: RULE_LABELS[type], enabled: true, config: settings }],
    { hasHeaders: typeof settings.hasHeaders === 'boolean' ? settings.hasHeaders : undefined });
}

// ---------------------------------------------------------------------------
// Quick actions from the menu
// ---------------------------------------------------------------------------

function quickRemoveDuplicates() {
  runQuickAction_('Remove Duplicate Rows', { type: 'removeDuplicates', config: {} }, false);
}

function quickTrimWhitespace() {
  runQuickAction_('Trim Whitespace', { type: 'trimWhitespace', config: {} }, true);
}

function quickFixCase() {
  runQuickAction_('Fix Case', { type: 'convertCase', config: { caseType: 'title' } }, true);
}

function quickRemoveEmptyRows() {
  runQuickAction_('Remove Empty Rows', { type: 'removeEmptyRowsColumns', config: { removeEmptyRows: true, removeEmptyColumns: false } }, false);
}

/**
 * Menu quick action: shows what will change and asks first (if "ask before changing data" is on),
 * then applies the rule. Trim and case work on the selected cells when more than one cell is
 * selected, otherwise on the whole sheet.
 */
function runQuickAction_(title, rule, useSelection) {
  const ui = SpreadsheetApp.getUi();
  try {
    const rules = [{ type: rule.type, name: title, enabled: true, config: rule.config }];
    const options = { scope: useSelection ? 'selection' : 'sheet' };
    const settings = getSettings();
    if (settings.confirmActions) {
      const preview = previewCleaning(rules, 3, options);
      if (!preview.totals.anyChange) {
        ui.alert(title, preview.message, ui.ButtonSet.OK);
        return;
      }
      const examples = preview.results[0].examples.map(example =>
        example.cell + ': ' + quoteForAlert_(example.before) + ' → ' + quoteForAlert_(example.after)).join('\n');
      const backupNote = settings.autoBackup ?
        'A backup copy is saved first, so you can undo this with Extensions > CleanSheet > Undo Last Clean.' :
        'Backups are turned off in Settings, so this can only be reverted with File > Version history.';
      const answer = ui.alert(title,
        preview.message + (examples ? '\n\nFor example:\n' + examples : '') + '\n\n' + backupNote + '\n\nContinue?',
        ui.ButtonSet.YES_NO);
      if (answer !== ui.Button.YES) return;
    }
    const result = applyCleaningRules(rules, options);
    if (result.changed) SpreadsheetApp.getActiveSpreadsheet().toast(result.message, 'CleanSheet', 8);
    else ui.alert(title, result.message, ui.ButtonSet.OK);
  } catch (error) {
    ui.alert(title, errorMessage_(error), ui.ButtonSet.OK);
  }
}

function quoteForAlert_(text) {
  const value = String(text);
  if (value === '') return '(blank)';
  return '"' + truncate_(value.replace(/\n/g, '⏎'), 60) + '"';
}

// ---------------------------------------------------------------------------
// Menu: near duplicates
// ---------------------------------------------------------------------------

/**
 * Menu entry for near-duplicate detection.
 *
 * Exact dedupe only catches identical rows, so "Acme Ltd" and "Acme Limited" both survive it and
 * go on being counted as two customers. This compares the first column of the highlighted cells
 * and writes the pairs to a sheet for review. It never deletes: choosing which of two
 * near-identical rows to keep is a judgement about the data, not about text.
 */
function findNearDuplicatesFromMenu() {
  const ui = SpreadsheetApp.getUi();
  try {
    const sheet = SpreadsheetApp.getActiveSheet();
    const selection = sheet.getActiveRange();
    if (!selection || selection.getNumRows() < 2) {
      ui.alert('Find Near Duplicates', 'Highlight the column to compare first, including at least two rows.', ui.ButtonSet.OK);
      return;
    }
    const result = writeNearDuplicateReport({
      scope: { mode: 'range', a1: selection.getA1Notation(), sheetName: sheet.getName() },
      column: 1,
      skipHeaderRow: selection.getRow() === 1,
      threshold: NEARDUP_DEFAULT_THRESHOLD,
      // Jaro-Winkler, not the module default. The module defaults to Levenshtein because it suits
      // SKUs and reference codes. This menu is pointed at customer and people columns, where the
      // leading characters carry the identity: "Acme Ltd" against "Acme Limited" scores 93 under
      // Jaro-Winkler and only 67 under Levenshtein, so the default would miss the very case this
      // feature exists for.
      algorithm: 'jaroWinkler'
    });
    if (!result.success) {
      ui.alert('Find Near Duplicates', String(result.error || 'That did not complete.'), ui.ButtonSet.OK);
      return;
    }
    ui.alert('Find Near Duplicates',
      result.message +
      (selection.getNumColumns() > 1 ? '\n\nOnly the first selected column (' + columnLetter_(selection.getColumn()) + ') was compared.' : '') +
      (result.exactAfterNormalising
        ? '\n\n' + result.exactAfterNormalising + ' pair(s) were identical apart from spacing or punctuation; Remove Duplicate Rows takes care of those.'
        : ''),
      ui.ButtonSet.OK);
  } catch (error) {
    ui.alert('Find Near Duplicates', errorMessage_(error), ui.ButtonSet.OK);
  }
}

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

function columnLetter_(col) {
  let letters = '';
  let n = col;
  while (n > 0) {
    const m = (n - 1) % 26;
    letters = String.fromCharCode(65 + m) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

function lettersToColumn_(letters) {
  let n = 0;
  String(letters).toUpperCase().split('').forEach(ch => {
    n = n * 26 + (ch.charCodeAt(0) - 64);
  });
  return n;
}

function a1_(row, col) {
  return columnLetter_(col) + row;
}

function cellKey_(row, col) {
  return row + ':' + col;
}

function plural_(count, singular, pluralForm) {
  return count + ' ' + (count === 1 ? singular : pluralForm || singular + 's');
}

function truncate_(text, max) {
  const value = String(text);
  return value.length > max ? value.slice(0, max - 1) + '…' : value;
}

function clampInt_(value, fallback, min, max) {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || !isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function readBoolean_(value, fallback) {
  if (value === true || value === 'true') return true;
  if (value === false || value === 'false') return false;
  return fallback;
}

function readWholeNumber_(value, fallback, min, max, label) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(label + ' must be a whole number from ' + min + ' to ' + max + '.');
  return n;
}

function parseJson_(text, fallback) {
  if (!text) return fallback;
  try {
    return JSON.parse(text);
  } catch (error) {
    return fallback;
  }
}

function byteLength_(text) {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xD800 && code <= 0xDBFF) {
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function errorMessage_(error) {
  return String(error && error.message ? error.message : error).replace(/^Exception:\s*/, '');
}
