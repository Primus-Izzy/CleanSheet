/**
 * CleanSheet backups, undo and the history of changes.
 */

// ---------------------------------------------------------------------------
// Backups and undo
// ---------------------------------------------------------------------------

/** Saves a hidden copy of the sheet before it is changed, keeping the newest backups only. */
function createBackup_(model, operation, settings) {
  const ss = model.target.ss;
  const sheet = model.sheet;
  const copy = sheet.copyTo(ss);
  const stamp = Utilities.formatDate(new Date(), model.timeZone, 'MMM d, HH.mm.ss');
  copy.setName(uniqueSheetName_(ss, BACKUP_SHEET_PREFIX + ' - ' + truncate_(sheet.getName(), 40) + ' - ' + stamp));
  copy.hideSheet();
  if (ss.getActiveSheet().getSheetId() !== sheet.getSheetId()) sheet.activate();
  const backups = readBackups_(ss);
  backups.push({ id: copy.getSheetId(), sourceId: sheet.getSheetId(), sourceName: sheet.getName(), operation: operation, time: new Date().toISOString() });
  while (backups.length > settings.backupsToKeep) deleteBackupSheet_(ss, backups.shift());
  writeBackups_(backups);
}

function readBackups_(ss) {
  const raw = PropertiesService.getDocumentProperties().getProperty(BACKUPS_KEY);
  const list = parseJson_(raw, []);
  if (!Array.isArray(list)) return [];
  const valid = list.filter(backup => backup && typeof backup.id === 'number' && ss.getSheetById(backup.id));
  if (valid.length !== list.length) writeBackups_(valid);
  return valid;
}

function writeBackups_(backups) {
  const props = PropertiesService.getDocumentProperties();
  if (backups.length) props.setProperty(BACKUPS_KEY, JSON.stringify(backups));
  else props.deleteProperty(BACKUPS_KEY);
}

function deleteBackupSheet_(ss, backup) {
  const sheet = ss.getSheetById(backup.id);
  if (sheet) ss.deleteSheet(sheet);
}

function pruneBackups_(ss, keep) {
  const backups = readBackups_(ss);
  while (backups.length > keep) deleteBackupSheet_(ss, backups.shift());
  writeBackups_(backups);
}

/**
 * The newest change that can still be undone, from either of the two places CleanSheet keeps
 * undo information: a hidden backup copy of a sheet (Clean tab, quick actions) or a stored
 * snapshot of cell values (Tools tab). Returns null when there is nothing to undo.
 */
function newestUndo_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let best = null;
  const backups = readBackups_(ss);
  if (backups.length) {
    const last = backups[backups.length - 1];
    const source = ss.getSheetById(last.sourceId);
    best = {
      kind: 'backup',
      time: new Date(last.time),
      operation: last.operation,
      sheetName: source ? source.getName() : last.sourceName,
      sheetExists: !!source
    };
  }
  const history = getUndoHistory();
  const pending = history.success ? history.snapshots.filter(snapshot => !snapshot.restored) : [];
  if (pending.length) {
    const time = new Date(pending[0].created);
    if (!best || time.getTime() > best.time.getTime()) {
      best = { kind: 'snapshot', time: time, operation: pending[0].label, sheetName: pending[0].sheets.join(', '), sheetExists: true };
    }
  }
  return best ? { best: best, count: backups.length + pending.length } : null;
}

function describeUndo_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const newest = newestUndo_();
  if (!newest) return { available: false, count: 0 };
  const best = newest.best;
  return {
    available: true,
    count: newest.count,
    kind: best.kind,
    operation: best.operation,
    sheetName: best.sheetName,
    sheetExists: best.sheetExists,
    timeLabel: isNaN(best.time.getTime()) ? '' : Utilities.formatDate(best.time, ss.getSpreadsheetTimeZone(), 'MMM d, yyyy HH:mm')
  };
}

/**
 * Describes what "Undo last cleaning" would restore.
 */
function getUndoInfo() {
  return describeUndo_();
}

/**
 * Undoes the most recent cleaning. A cleaning from the Clean tab or a quick action is restored
 * from its backup copy of the sheet, which is then deleted (changes made to that sheet after the
 * cleaning are replaced). A change made with the Tools tab is undone by writing back the values it
 * replaced. Whichever of the two is newer goes first.
 */
function undoLastCleaning() {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(10000)) throw new Error('Another CleanSheet change is running in this spreadsheet. Try again in a moment.');
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const newest = newestUndo_();
    if (!newest) {
      throw new Error('There is nothing to undo. CleanSheet can undo a cleaning when "Save a backup copy before changing data" is on in Settings.');
    }
    if (newest.best.kind === 'snapshot') {
      const restored = undoLastOperation();
      if (!restored.success) throw new Error(restored.error || 'The values could not be restored.');
      logOperation_('Undo', restored.message, newest.best.sheetName, getSettings());
      return { success: true, message: restored.message, undo: describeUndo_() };
    }
    const backups = readBackups_(ss);
    const backup = backups.pop();
    const copy = ss.getSheetById(backup.id);
    const target = ss.getSheetById(backup.sourceId);
    let message;
    if (target) {
      restoreSheetContents_(copy, target);
      ss.deleteSheet(copy);
      target.activate();
      message = 'Restored "' + target.getName() + '" to how it was before "' + backup.operation + '".';
    } else {
      copy.setName(uniqueSheetName_(ss, truncate_(backup.sourceName, 80) + ' (restored)'));
      copy.showSheet();
      copy.activate();
      message = 'The original sheet was deleted, so the backup was restored as "' + copy.getName() + '".';
    }
    writeBackups_(backups);
    logOperation_('Undo', message, backup.sourceName, getSettings());
    return { success: true, message: message, undo: describeUndo_() };
  } finally {
    lock.releaseLock();
  }
}

function restoreSheetContents_(source, target) {
  const rows = source.getMaxRows();
  const cols = source.getMaxColumns();
  if (target.getMaxRows() < rows) target.insertRowsAfter(target.getMaxRows(), rows - target.getMaxRows());
  if (target.getMaxColumns() < cols) target.insertColumnsAfter(target.getMaxColumns(), cols - target.getMaxColumns());
  target.getRange(1, 1, target.getMaxRows(), target.getMaxColumns()).clear();
  source.getRange(1, 1, rows, cols).copyTo(target.getRange(1, 1, rows, cols));
}

/**
 * Deletes every backup copy CleanSheet saved in this spreadsheet.
 */
function deleteAllBackups() {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(10000)) throw new Error('Another CleanSheet change is running in this spreadsheet. Try again in a moment.');
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const backups = readBackups_(ss);
    backups.forEach(backup => deleteBackupSheet_(ss, backup));
    writeBackups_([]);
    return { success: true, deleted: backups.length, message: backups.length ? 'Deleted ' + plural_(backups.length, 'backup') + '.' : 'There were no backups to delete.', undo: describeUndo_() };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Menu: undo the most recent cleaning (from either undo store) after confirming.
 */
function undoLastCleanFromMenu() {
  const ui = SpreadsheetApp.getUi();
  try {
    const info = describeUndo_();
    if (!info.available) {
      ui.alert('Undo Last Clean', 'There is nothing to undo. CleanSheet saves a backup before each change when "Save a backup copy before changing data" is on in Settings.', ui.ButtonSet.OK);
      return;
    }
    if (getSettings().confirmActions) {
      const question = info.kind === 'snapshot' ?
        'Put back the values that "' + info.operation + '" replaced (' + info.sheetName + ', ' + info.timeLabel + ')?\n\n' +
        'Cell formatting is not restored, and edits made to those cells since then are replaced.' :
        'Restore "' + info.sheetName + '" to how it was before "' + info.operation + '" (' + info.timeLabel + ')?\n\n' +
        'Changes made to that sheet since then will be replaced.';
      if (ui.alert('Undo Last Clean', question, ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
    }
    const result = undoLastCleaning();
    SpreadsheetApp.getActiveSpreadsheet().toast(result.message, 'CleanSheet', 8);
  } catch (error) {
    ui.alert('Undo Last Clean', errorMessage_(error), ui.ButtonSet.OK);
  }
}

function uniqueSheetName_(ss, base) {
  const clean = truncate_(String(base), 90);
  let name = clean;
  let n = 2;
  while (ss.getSheetByName(name)) name = clean + ' (' + n++ + ')';
  return name;
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

function logOperation_(operation, details, sheetName, settings) {
  if (!settings.logOperations) return;
  try {
    const props = PropertiesService.getDocumentProperties();
    let logs = parseJson_(props.getProperty(LOG_KEY), []);
    if (!Array.isArray(logs)) logs = [];
    logs.push({
      timestamp: new Date().toISOString(),
      operation: truncate_(String(operation), 80),
      details: truncate_(String(details), 240),
      sheetName: truncate_(String(sheetName), 100)
    });
    while (logs.length > MAX_LOG_ENTRIES || (logs.length > 1 && byteLength_(JSON.stringify(logs)) > MAX_LOG_BYTES)) logs.shift();
    props.setProperty(LOG_KEY, JSON.stringify(logs));
  } catch (error) {
    console.error('CleanSheet could not save the history entry: ' + errorMessage_(error));
  }
}

/**
 * Gets cleaning history, most recent first, with times in the spreadsheet's time zone.
 */
function getCleaningLogs() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const timeZone = ss.getSpreadsheetTimeZone();
  const logs = parseJson_(PropertiesService.getDocumentProperties().getProperty(LOG_KEY), []);
  if (!Array.isArray(logs)) return [];
  return logs.slice().reverse().map(entry => {
    const time = new Date(entry && entry.timestamp);
    return {
      operation: String((entry && entry.operation) || ''),
      details: String((entry && entry.details) || ''),
      sheetName: String((entry && entry.sheetName) || ''),
      timestamp: isNaN(time.getTime()) ? '' : time.toISOString(),
      timeLabel: isNaN(time.getTime()) ? '' : Utilities.formatDate(time, timeZone, 'MMM d, yyyy HH:mm')
    };
  });
}

/**
 * Clears the cleaning history of this spreadsheet.
 */
function clearCleaningLogs() {
  PropertiesService.getDocumentProperties().deleteProperty(LOG_KEY);
  return { success: true, message: 'History cleared.' };
}
