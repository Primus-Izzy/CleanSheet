/**
 * CleanSheet - Data Cleaning & Standardization for Google Sheets
 * Clean and standardize messy data with comprehensive cleaning tools
 */

/**
 * Creates the add-on menu when the spreadsheet opens
 */
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createAddonMenu()
    .addItem('Open Data Cleaner', 'showSidebar')
    .addSeparator()
    .addSubMenu(ui.createMenu('Quick Clean')
      .addItem('Remove Duplicates', 'quickRemoveDuplicates')
      .addItem('Trim Whitespace', 'quickTrimWhitespace')
      .addItem('Fix Case', 'quickFixCase'))
    .addItem('Find Near Duplicates', 'findNearDuplicatesFromMenu')
    .addItem('Check Data Quality', 'findDataIssuesFromMenu')
    .addItem('Undo Last Clean', 'undoLastCleanFromMenu')
    .addSeparator()
    .addItem('Settings', 'showSettings')
    .addItem('About CleanSheet', 'showAbout')
    .addToUi();
}

/**
 * Shows the main sidebar interface
 */
function showSidebar() {
  const html = HtmlService.createHtmlOutputFromFile('Sidebar')
    .setTitle('CleanSheet - Data Cleaner')
    .setWidth(380);
  SpreadsheetApp.getUi().showSidebar(html);
}

/**
 * Shows information about the add-on
 */
function showAbout() {
  const ui = SpreadsheetApp.getUi();
  ui.alert('CleanSheet',
    'CleanSheet v1.0\n\n' +
    'Comprehensive data cleaning and standardization for Google Sheets.\n\n' +
    'Features:\n' +
    '• Remove duplicate rows\n' +
    '• Trim whitespace and fix formatting\n' +
    '• Convert text case\n' +
    '• Standardize data formats\n' +
    '• Remove empty rows/columns\n' +
    '• Custom cleaning rules\n\n' +
    'Author: Isreal Oyarinde',
    ui.ButtonSet.OK);
}

/**
 * Shows settings dialog
 */
function showSettings() {
  const html = HtmlService.createHtmlOutputFromFile('Settings')
    .setWidth(450)
    .setHeight(300);
  SpreadsheetApp.getUi().showModalDialog(html, 'CleanSheet Settings');
}

/**
 * Gets current sheet information for analysis
 */
function getSheetInfo() {
  try {
    const sheet = SpreadsheetApp.getActiveSheet();
    const range = sheet.getDataRange();
    
    if (range.getNumRows() === 0) {
      return { error: 'No data found in the current sheet.' };
    }
    
    const values = range.getValues();
    const numRows = range.getNumRows();
    const numCols = range.getNumColumns();
    
    // Analyze data quality issues
    const analysis = analyzeDataQuality(values);
    
    return {
      sheetName: sheet.getName(),
      numRows: numRows,
      numCols: numCols,
      hasHeaders: analysis.hasHeaders,
      dataTypes: analysis.dataTypes,
      issues: analysis.issues,
      sampleData: values.slice(0, Math.min(5, values.length))
    };
    
  } catch (error) {
    console.error('Error getting sheet info:', error);
    return { error: 'Error analyzing sheet: ' + error.toString() };
  }
}

/**
 * Analyzes data quality and identifies potential issues
 */
function analyzeDataQuality(values) {
  const analysis = {
    hasHeaders: false,
    dataTypes: {},
    issues: {
      duplicates: 0,
      emptyRows: 0,
      emptyCells: 0,
      whitespaceIssues: 0,
      caseInconsistencies: 0,
      formatInconsistencies: 0
    }
  };
  
  if (values.length === 0) return analysis;
  
  // Check if first row looks like headers
  const firstRow = values[0];
  analysis.hasHeaders = firstRow.every(cell => 
    typeof cell === 'string' && cell.trim().length > 0
  );
  
  // Analyze each column
  const numCols = values[0].length;
  for (let col = 0; col < numCols; col++) {
    const columnData = values.slice(analysis.hasHeaders ? 1 : 0).map(row => row[col]);
    analysis.dataTypes[col] = analyzeColumnType(columnData);
  }
  
  // Count issues
  const seenRows = new Set();
  
  values.forEach((row, index) => {
    // Check for duplicates
    const rowString = JSON.stringify(row);
    if (seenRows.has(rowString)) {
      analysis.issues.duplicates++;
    } else {
      seenRows.add(rowString);
    }
    
    // Check for empty rows
    if (row.every(cell => cell === '' || cell == null)) {
      analysis.issues.emptyRows++;
    }
    
    // Check cells in this row
    row.forEach(cell => {
      if (cell === '' || cell == null) {
        analysis.issues.emptyCells++;
      } else if (typeof cell === 'string') {
        // Check whitespace issues
        if (cell !== cell.trim() || cell.includes('  ')) {
          analysis.issues.whitespaceIssues++;
        }
        
        // Check case inconsistencies (basic check)
        if (cell.length > 1 && cell.toLowerCase() !== cell && cell.toUpperCase() !== cell) {
          const words = cell.split(' ');
          if (words.some(word => word.length > 1 && 
              word !== word.toLowerCase() && 
              word !== word.toUpperCase() && 
              word !== word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())) {
            analysis.issues.caseInconsistencies++;
          }
        }
      }
    });
  });
  
  return analysis;
}

/**
 * Analyzes the data type of a column
 */
function analyzeColumnType(columnData) {
  if (columnData.length === 0) return 'empty';
  
  const sample = columnData.filter(val => val !== '' && val != null).slice(0, 10);
  if (sample.length === 0) return 'empty';
  
  let numberCount = 0;
  let dateCount = 0;
  let emailCount = 0;
  let textCount = 0;
  
  sample.forEach(value => {
    if (typeof value === 'number' || !isNaN(parseFloat(value))) {
      numberCount++;
    } else if (value instanceof Date || !isNaN(Date.parse(value))) {
      dateCount++;
    } else if (typeof value === 'string' && value.includes('@') && value.includes('.')) {
      emailCount++;
    } else {
      textCount++;
    }
  });
  
  const total = sample.length;
  if (numberCount / total > 0.7) return 'number';
  if (dateCount / total > 0.7) return 'date';
  if (emailCount / total > 0.7) return 'email';
  return 'text';
}

/**
 * Removes duplicate rows from the sheet
 */
/**
 * Deletes the given 1-based sheet rows, bottom-up, collapsing consecutive rows
 * into single deleteRows calls so a large clean-up is a handful of API calls
 * rather than one per row.
 */
function deleteRowsBottomUp_(sheet, rowNumbers) {
  if (!rowNumbers || rowNumbers.length === 0) return 0;

  const sorted = rowNumbers.slice().sort((a, b) => b - a); // descending
  let deleted = 0;
  let blockEnd = sorted[0];
  let blockStart = sorted[0];

  for (let i = 1; i <= sorted.length; i++) {
    const current = sorted[i];

    if (current === blockStart - 1) {
      blockStart = current;
      continue;
    }

    sheet.deleteRows(blockStart, blockEnd - blockStart + 1);
    deleted += blockEnd - blockStart + 1;

    if (current === undefined) break;
    blockStart = current;
    blockEnd = current;
  }

  return deleted;
}

/**
 * Deletes the given 1-based sheet columns, right-to-left, batching consecutive
 * columns into single deleteColumns calls.
 */
function deleteColumnsRightToLeft_(sheet, columnNumbers) {
  if (!columnNumbers || columnNumbers.length === 0) return 0;

  const sorted = columnNumbers.slice().sort((a, b) => b - a); // descending
  let deleted = 0;
  let blockEnd = sorted[0];
  let blockStart = sorted[0];

  for (let i = 1; i <= sorted.length; i++) {
    const current = sorted[i];

    if (current === blockStart - 1) {
      blockStart = current;
      continue;
    }

    sheet.deleteColumns(blockStart, blockEnd - blockStart + 1);
    deleted += blockEnd - blockStart + 1;

    if (current === undefined) break;
    blockStart = current;
    blockEnd = current;
  }

  return deleted;
}

function removeDuplicates(config) {
  try {
    const sheet = SpreadsheetApp.getActiveSheet();
    const range = sheet.getDataRange();
    
    if (range.getNumRows() <= 1) {
      return { success: false, error: 'Not enough data to remove duplicates.' };
    }
    
    const originalRowCount = range.getNumRows();
    let duplicatesRemoved = 0;
    
    if (config.useBuiltIn) {
      // Use Google Sheets built-in removeDuplicates method
      const columnsToCheck = config.columns && config.columns.length > 0 ? 
        config.columns.map(col => col + 1) : // Convert to 1-based indexing
        null;
      
      range.removeDuplicates(columnsToCheck);
      duplicatesRemoved = originalRowCount - sheet.getDataRange().getNumRows();
    } else {
      // Custom duplicate removal with more control
      const values = range.getValues();
      const hasHeaders = config.hasHeaders;
      const startRow = hasHeaders ? 1 : 0;
      
      // Identify which sheet rows are duplicates. Rows are deleted rather than
      // the sheet being cleared and rewritten, which would destroy formulas,
      // formatting and data validations on the surviving rows.
      const seenRows = new Set();
      const duplicateRowNumbers = [];

      for (let i = startRow; i < values.length; i++) {
        const row = values[i];

        // Create key based on specified columns or all columns
        let key;
        if (config.columns && config.columns.length > 0) {
          key = JSON.stringify(config.columns.map(colIndex => row[colIndex]));
        } else {
          key = JSON.stringify(row);
        }

        if (!seenRows.has(key)) {
          seenRows.add(key);
        } else {
          duplicateRowNumbers.push(range.getRow() + i); // 1-based sheet row
          duplicatesRemoved++;
        }
      }

      // Delete bottom-up so earlier row numbers stay valid, batching runs of
      // consecutive rows into a single deleteRows call.
      deleteRowsBottomUp_(sheet, duplicateRowNumbers);
    }
    
    // Log the operation
    logCleaningOperation('Remove Duplicates', duplicatesRemoved + ' duplicates removed');
    
    return {
      success: true,
      duplicatesRemoved: duplicatesRemoved,
      remainingRows: sheet.getDataRange().getNumRows()
    };
    
  } catch (error) {
    console.error('Error removing duplicates:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * The range a cleaning operation should act on.
 *
 * An explicit config.range always wins. Otherwise the user's highlighted range
 * is used: someone who selects one column and picks a quick action means that
 * column, and falling straight through to getDataRange() rewrote the whole
 * sheet instead. A single highlighted cell expresses no such intent, so that
 * still falls back to the used area.
 */
function cleanSheetTargetRange_(sheet, config) {
  if (config && config.range) {
    return sheet.getRange(config.range);
  }
  const selection = sheet.getActiveRange();
  if (selection && selection.getNumRows() * selection.getNumColumns() > 1) {
    return selection;
  }
  return sheet.getDataRange();
}

/**
 * Records an undo point for a block this operation is about to overwrite.
 *
 * The sidebar's operations have always stored one. The quick actions and the
 * older API here did not, and a script's writes are not on the spreadsheet's
 * own undo stack, so Ctrl+Z does not bring them back either: Quick Clean was
 * simply irreversible. Formula cells are stored as their formula TEXT, so undo
 * puts the formula back rather than the number it happened to show.
 *
 * Returns the id of the stored point, or '' when nothing could be stored —
 * never throws, because failing to record undo must not stop the clean itself.
 */
function cleanSheetSaveUndo_(label, range, values, formulas) {
  try {
    const original = values.map((row, r) =>
      row.map((cell, c) => (formulas[r][c] ? formulas[r][c] : cell))
    );
    const snapshot = dataOpsSaveSnapshot_(label, [{
      kind: 'values',
      sheetName: range.getSheet().getName(),
      row: range.getRow(),
      column: range.getColumn(),
      values: original
    }]);
    return snapshot && snapshot.saved ? snapshot.id : '';
  } catch (error) {
    console.error('Could not record an undo point:', error);
    return '';
  }
}

/**
 * Trims whitespace from cells
 */
function trimWhitespace(config) {
  try {
    const sheet = SpreadsheetApp.getActiveSheet();
    const range = cleanSheetTargetRange_(sheet, config);
    const values = range.getValues();
    // getValues reports a formula's RESULT, and the range goes back in one
    // setValues call, so a formula cell must be handed its own formula text
    // again or the formula is replaced by whatever it last produced.
    const formulas = range.getFormulas();

    let cellsModified = 0;
    let formulaCells = 0;

    const cleanedValues = values.map((row, r) =>
      row.map((cell, c) => {
        if (formulas[r][c]) {
          formulaCells++;
          return formulas[r][c];
        }
        if (typeof cell === 'string') {
          let cleaned = cell;

          if (config.trimLeading || config.trimAll) {
            cleaned = cleaned.replace(/^\s+/, '');
          }

          if (config.trimTrailing || config.trimAll) {
            cleaned = cleaned.replace(/\s+$/, '');
          }

          if (config.trimInternal || config.trimAll) {
            cleaned = cleaned.replace(/\s{2,}/g, ' ');
          }

          if (cleaned !== cell) {
            cellsModified++;
          }

          return cleaned;
        }
        return cell;
      })
    );

    const undoId = cleanSheetSaveUndo_('Trim Whitespace', range, values, formulas);

    // Update the sheet
    range.setValues(cleanedValues);

    // Log the operation
    logCleaningOperation('Trim Whitespace', cellsModified + ' cells cleaned');

    return {
      success: true,
      cellsModified: cellsModified,
      formulaCells: formulaCells,
      rangeUsed: range.getA1Notation(),
      undoId: undoId,
      undoAvailable: undoId !== ''
    };

  } catch (error) {
    console.error('Error trimming whitespace:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Converts text case
 */
function convertCase(config) {
  try {
    const sheet = SpreadsheetApp.getActiveSheet();
    const range = cleanSheetTargetRange_(sheet, config);
    const values = range.getValues();
    // See trimWhitespace: a formula cell keeps its formula text so the single
    // setValues call cannot freeze it into its current result.
    const formulas = range.getFormulas();

    let cellsModified = 0;
    let formulaCells = 0;

    const convertedValues = values.map((row, r) =>
      row.map((cell, c) => {
        if (formulas[r][c]) {
          formulaCells++;
          return formulas[r][c];
        }
        if (typeof cell === 'string' && cell.trim().length > 0) {
          let converted;
          
          switch (config.caseType) {
            case 'upper':
              converted = cell.toUpperCase();
              break;
            case 'lower':
              converted = cell.toLowerCase();
              break;
            case 'title':
              converted = cell.replace(/\w\S*/g, txt => 
                txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase());
              break;
            case 'sentence':
              converted = cell.charAt(0).toUpperCase() + cell.slice(1).toLowerCase();
              break;
            case 'camel':
              converted = cell.replace(/(?:^\w|[A-Z]|\b\w)/g, (word, index) => 
                index === 0 ? word.toLowerCase() : word.toUpperCase()).replace(/\s+/g, '');
              break;
            case 'pascal':
              converted = cell.replace(/(?:^\w|[A-Z]|\b\w)/g, word => 
                word.toUpperCase()).replace(/\s+/g, '');
              break;
            default:
              converted = cell;
          }
          
          if (converted !== cell) {
            cellsModified++;
          }
          
          return converted;
        }
        return cell;
      })
    );
    
    const undoId = cleanSheetSaveUndo_('Convert Case', range, values, formulas);

    // Update the sheet
    range.setValues(convertedValues);

    // Log the operation
    logCleaningOperation('Convert Case', cellsModified + ' cells converted to ' + config.caseType);

    return {
      success: true,
      cellsModified: cellsModified,
      formulaCells: formulaCells,
      rangeUsed: range.getA1Notation(),
      undoId: undoId,
      undoAvailable: undoId !== ''
    };
    
  } catch (error) {
    console.error('Error converting case:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Standardizes data formats
 */
function standardizeData(config) {
  try {
    const sheet = SpreadsheetApp.getActiveSheet();
    const range = cleanSheetTargetRange_(sheet, config);
    const values = range.getValues();
    // See trimWhitespace: getValues gives a formula's result and the block goes
    // back in one setValues, so a formula cell keeps its own text.
    const formulas = range.getFormulas();

    let cellsModified = 0;
    let formulaCells = 0;

    const standardizedValues = values.map((row, r) =>
      row.map((cell, c) => {
        if (formulas[r][c]) {
          formulaCells++;
          return formulas[r][c];
        }
        if (cell === '' || cell == null) return cell;

        let standardized = cell;
        
        // Phone number standardization
        if (config.standardizePhones && typeof cell === 'string') {
          const phoneRegex = /[\d\s\(\)\-\+\.]/g;
          if (cell.match(phoneRegex)) {
            const cleanPhone = cell.replace(/\D/g, '');
            if (cleanPhone.length === 10) {
              standardized = `(${cleanPhone.slice(0,3)}) ${cleanPhone.slice(3,6)}-${cleanPhone.slice(6)}`;
              cellsModified++;
            } else if (cleanPhone.length === 11 && cleanPhone.startsWith('1')) {
              standardized = `+1 (${cleanPhone.slice(1,4)}) ${cleanPhone.slice(4,7)}-${cleanPhone.slice(7)}`;
              cellsModified++;
            }
          }
        }
        
        // Email standardization
        if (config.standardizeEmails && typeof cell === 'string' && cell.includes('@')) {
          standardized = cell.toLowerCase().trim();
          if (standardized !== cell) cellsModified++;
        }
        
        // Date standardization
        if (config.standardizeDates && (cell instanceof Date || !isNaN(Date.parse(cell)))) {
          const date = new Date(cell);
          if (!isNaN(date.getTime())) {
            switch (config.dateFormat) {
              case 'MM/DD/YYYY':
                standardized = Utilities.formatDate(date, userTimeZone_(), 'MM/dd/yyyy');
                break;
              case 'DD/MM/YYYY':
                standardized = Utilities.formatDate(date, userTimeZone_(), 'dd/MM/yyyy');
                break;
              case 'YYYY-MM-DD':
                standardized = Utilities.formatDate(date, userTimeZone_(), 'yyyy-MM-dd');
                break;
              case 'Month DD, YYYY':
                standardized = Utilities.formatDate(date, userTimeZone_(), 'MMMM dd, yyyy');
                break;
            }
            if (standardized !== cell) cellsModified++;
          }
        }
        
        // Number standardization
        if (config.standardizeNumbers && !isNaN(parseFloat(cell))) {
          const num = parseFloat(cell);
          if (config.decimalPlaces !== undefined) {
            standardized = num.toFixed(config.decimalPlaces);
            if (standardized !== cell.toString()) cellsModified++;
          }
        }
        
        return standardized;
      })
    );
    
    const undoId = cleanSheetSaveUndo_('Standardize Data', range, values, formulas);

    // Update the sheet
    range.setValues(standardizedValues);

    // Log the operation
    logCleaningOperation('Standardize Data', cellsModified + ' cells standardized');

    return {
      success: true,
      cellsModified: cellsModified,
      formulaCells: formulaCells,
      rangeUsed: range.getA1Notation(),
      undoId: undoId,
      undoAvailable: undoId !== ''
    };
    
  } catch (error) {
    console.error('Error standardizing data:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Removes empty rows and columns
 */
function removeEmptyRowsColumns(config) {
  try {
    const sheet = SpreadsheetApp.getActiveSheet();
    let rowsRemoved = 0;
    let colsRemoved = 0;
    
    if (config.removeEmptyRows) {
      // Collect empty rows first, then delete them in contiguous blocks
      // instead of one deleteRow call per row.
      const range = sheet.getDataRange();
      const values = range.getValues();
      const firstRow = range.getRow();
      const emptyRowNumbers = [];

      for (let i = 0; i < values.length; i++) {
        const row = values[i];
        if (row.every(cell => cell === '' || cell == null)) {
          emptyRowNumbers.push(firstRow + i);
        }
      }

      // A sheet must keep at least one row, so never delete every row.
      while (emptyRowNumbers.length >= sheet.getMaxRows()) {
        emptyRowNumbers.pop();
      }

      rowsRemoved = deleteRowsBottomUp_(sheet, emptyRowNumbers);
    }

    if (config.removeEmptyColumns) {
      // Same batching for columns, right to left.
      const range = sheet.getDataRange();
      const values = range.getValues();
      const firstColumn = range.getColumn();
      const emptyColumnNumbers = [];

      if (values.length > 0) {
        for (let col = 0; col < values[0].length; col++) {
          const columnIsEmpty = values.every(row => row[col] === '' || row[col] == null);
          if (columnIsEmpty) {
            emptyColumnNumbers.push(firstColumn + col);
          }
        }
      }

      // A sheet must keep at least one column.
      while (emptyColumnNumbers.length >= sheet.getMaxColumns()) {
        emptyColumnNumbers.pop();
      }

      colsRemoved = deleteColumnsRightToLeft_(sheet, emptyColumnNumbers);
    }
    
    // Log the operation
    logCleaningOperation('Remove Empty Rows/Columns', 
      `${rowsRemoved} rows and ${colsRemoved} columns removed`);
    
    return {
      success: true,
      rowsRemoved: rowsRemoved,
      colsRemoved: colsRemoved
    };
    
  } catch (error) {
    console.error('Error removing empty rows/columns:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Applies multiple cleaning operations in sequence
 */
function applyCleaningRules(rules) {
  try {
    const results = [];
    let totalOperations = 0;
    
    for (const rule of rules) {
      if (!rule.enabled) continue;
      
      let result;
      switch (rule.type) {
        case 'removeDuplicates':
          result = removeDuplicates(rule.config);
          break;
        case 'trimWhitespace':
          result = trimWhitespace(rule.config);
          break;
        case 'convertCase':
          result = convertCase(rule.config);
          break;
        case 'standardizeData':
          result = standardizeData(rule.config);
          break;
        case 'removeEmptyRowsColumns':
          result = removeEmptyRowsColumns(rule.config);
          break;
        default:
          result = { success: false, error: 'Unknown rule type: ' + rule.type };
      }
      
      results.push({
        type: rule.type,
        name: rule.name || rule.type,
        result: result
      });
      
      if (result.success) {
        totalOperations++;
      }
    }
    
    return {
      success: true,
      totalOperations: totalOperations,
      results: results
    };
    
  } catch (error) {
    console.error('Error applying cleaning rules:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * The trailing sentence a quick action adds when it stepped over formulas, so
 * the count in the dialog never looks like cells were silently missed.
 */
function cleanSheetFormulaNote_(result) {
  if (!result || !result.formulaCells) return '';
  return result.formulaCells === 1
    ? '\n1 cell was left alone because it holds a formula.'
    : `\n${result.formulaCells} cells were left alone because they hold formulas.`;
}

/**
 * Tells the user how to get their data back. Ctrl+Z does not undo anything a
 * script wrote, so unless this says otherwise the change looks permanent.
 */
function cleanSheetUndoNote_(result) {
  if (!result) return '';
  return result.undoAvailable
    ? '\n\nTo put the old values back, choose CleanSheet > Undo Last Clean.'
    : '\n\nNo undo point could be recorded, so this change cannot be reversed.';
}

/**
 * Menu entry for undo. The sidebar has had an undo panel all along, but the
 * quick actions are used from the menu, which is the one place undo could not
 * be reached from.
 */
function undoLastCleanFromMenu() {
  const ui = SpreadsheetApp.getUi();
  let result;

  try {
    result = undoLastOperation();
  } catch (error) {
    ui.alert('Undo Last Clean', 'That did not finish: ' + (error && error.message ? error.message : error), ui.ButtonSet.OK);
    return;
  }

  if (!result || result.success === false) {
    ui.alert('Undo Last Clean', String((result && (result.error || result.message)) || 'There is nothing to undo.'), ui.ButtonSet.OK);
    return;
  }

  ui.alert('Undo Last Clean', String(result.message || 'The previous values are back.'), ui.ButtonSet.OK);
}

/**
 * Quick actions for common cleaning tasks
 */
function quickRemoveDuplicates() {
  const config = { useBuiltIn: true, hasHeaders: true };
  const result = removeDuplicates(config);
  
  if (result.success) {
    SpreadsheetApp.getUi().alert('Duplicates Removed', 
      `Removed ${result.duplicatesRemoved} duplicate rows.\n${result.remainingRows} rows remaining.`, 
      SpreadsheetApp.getUi().ButtonSet.OK);
  } else {
    SpreadsheetApp.getUi().alert('Error', result.error, SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

function quickTrimWhitespace() {
  const config = { trimAll: true };
  const result = trimWhitespace(config);
  
  if (result.success) {
    SpreadsheetApp.getUi().alert('Whitespace Trimmed',
      `Cleaned ${result.cellsModified} cells in ${result.rangeUsed}.${cleanSheetFormulaNote_(result)}${cleanSheetUndoNote_(result)}`,
      SpreadsheetApp.getUi().ButtonSet.OK);
  } else {
    SpreadsheetApp.getUi().alert('Error', result.error, SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

function quickFixCase() {
  const config = { caseType: 'title' };
  const result = convertCase(config);
  
  if (result.success) {
    SpreadsheetApp.getUi().alert('Case Fixed',
      `Converted ${result.cellsModified} cells in ${result.rangeUsed} to title case.${cleanSheetFormulaNote_(result)}${cleanSheetUndoNote_(result)}`,
      SpreadsheetApp.getUi().ButtonSet.OK);
  } else {
    SpreadsheetApp.getUi().alert('Error', result.error, SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

/**
 * Gets cleaning history/logs
 */
function getCleaningLogs() {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const logs = JSON.parse(properties.getProperty('CLEANSHEET_LOGS') || '[]');
    return logs.reverse(); // Most recent first
  } catch (error) {
    console.error('Error getting cleaning logs:', error);
    return [];
  }
}

/**
 * Logs a cleaning operation
 */
function logCleaningOperation(operation, details) {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const logs = JSON.parse(properties.getProperty('CLEANSHEET_LOGS') || '[]');
    
    const logEntry = {
      timestamp: new Date().toISOString(),
      operation: operation,
      details: details,
      sheetName: SpreadsheetApp.getActiveSheet().getName()
    };
    
    logs.push(logEntry);
    
    // Keep only last 50 logs
    if (logs.length > 50) {
      logs.splice(0, logs.length - 50);
    }
    
    properties.setProperty('CLEANSHEET_LOGS', JSON.stringify(logs));
  } catch (error) {
    console.error('Error logging operation:', error);
  }
}

/**
 * Saves a cleaning template
 */
function saveCleaningTemplate(template) {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const templates = JSON.parse(properties.getProperty('CLEANSHEET_TEMPLATES') || '[]');
    
    template.id = new Date().getTime().toString();
    template.created = new Date().toISOString();
    
    templates.push(template);
    properties.setProperty('CLEANSHEET_TEMPLATES', JSON.stringify(templates));
    
    return { success: true, templateId: template.id };
  } catch (error) {
    console.error('Error saving template:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Gets saved cleaning templates
 */
function getCleaningTemplates() {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const templates = JSON.parse(properties.getProperty('CLEANSHEET_TEMPLATES') || '[]');
    return templates;
  } catch (error) {
    console.error('Error getting templates:', error);
    return [];
  }
}

/**
 * Deletes a cleaning template
 */
function deleteCleaningTemplate(templateId) {
  try {
    const properties = PropertiesService.getDocumentProperties();
    const templates = JSON.parse(properties.getProperty('CLEANSHEET_TEMPLATES') || '[]');
    const filtered = templates.filter(t => t.id !== templateId);
    
    properties.setProperty('CLEANSHEET_TEMPLATES', JSON.stringify(filtered));
    return { success: true };
  } catch (error) {
    console.error('Error deleting template:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Gets predefined cleaning templates
 */
function getPredefinedTemplates() {
  return [
    {
      name: 'Basic Data Cleanup',
      description: 'Removes duplicates, trims whitespace, and fixes common issues',
      rules: [
        { type: 'removeDuplicates', enabled: true, config: { hasHeaders: true, useBuiltIn: true } },
        { type: 'trimWhitespace', enabled: true, config: { trimAll: true } },
        { type: 'removeEmptyRowsColumns', enabled: true, config: { removeEmptyRows: true, removeEmptyColumns: true } }
      ]
    },
    {
      name: 'Text Standardization',
      description: 'Standardizes text case and formatting',
      rules: [
        { type: 'trimWhitespace', enabled: true, config: { trimAll: true } },
        { type: 'convertCase', enabled: true, config: { caseType: 'title' } }
      ]
    },
    {
      name: 'Contact List Cleanup',
      description: 'Cleans contact data with phone and email standardization',
      rules: [
        { type: 'removeDuplicates', enabled: true, config: { hasHeaders: true, useBuiltIn: true } },
        { type: 'trimWhitespace', enabled: true, config: { trimAll: true } },
        { type: 'standardizeData', enabled: true, config: { 
          standardizePhones: true, 
          standardizeEmails: true 
        }}
      ]
    },
    {
      name: 'Financial Data Cleanup',
      description: 'Cleans numerical and date data',
      rules: [
        { type: 'removeDuplicates', enabled: true, config: { hasHeaders: true, useBuiltIn: true } },
        { type: 'standardizeData', enabled: true, config: { 
          standardizeNumbers: true, 
          decimalPlaces: 2,
          standardizeDates: true,
          dateFormat: 'MM/DD/YYYY'
        }}
      ]
    }
  ];
}

/**
 * Previews cleaning operations without applying them
 */
function previewCleaning(rules, sampleSize = 10) {
  try {
    const sheet = SpreadsheetApp.getActiveSheet();
    const range = sheet.getDataRange();
    const allValues = range.getValues();
    
    if (allValues.length === 0) {
      return { success: false, error: 'No data to preview.' };
    }
    
    // Take a sample of data
    const sampleValues = allValues.slice(0, Math.min(sampleSize, allValues.length));
    let previewData = JSON.parse(JSON.stringify(sampleValues)); // Deep copy
    
    const steps = [];

    // Rules whose effect is on the shape of the sheet (rows and columns
    // disappearing) rather than on cell values. A sample of the first few rows
    // cannot show that, so these are reported as not previewed rather than
    // shown with an unchanged before and after, which read as "no effect".
    const notPreviewable = {
      removeDuplicates: 'Removing duplicates deletes whole rows, which a sample of the first rows cannot show. Run it and use Undo if the result is wrong.',
      removeEmptyRowsColumns: 'Removing empty rows and columns changes the shape of the sheet, which a sample cannot show. Run it and use Undo if the result is wrong.',
      standardizeData: 'This rule reformats phone numbers, emails, dates and numbers. Use the Tools tab, which previews date and number standardisation cell by cell against a locale you choose.'
    };

    for (const rule of rules) {
      if (!rule.enabled) continue;

      const beforeSample = JSON.parse(JSON.stringify(previewData));

      if (notPreviewable[rule.type]) {
        steps.push({
          ruleName: rule.name || rule.type,
          ruleType: rule.type,
          previewed: false,
          note: notPreviewable[rule.type],
          before: beforeSample,
          after: beforeSample
        });
        continue;
      }

      switch (rule.type) {
        case 'trimWhitespace':
          previewData = previewData.map(row => 
            row.map(cell => typeof cell === 'string' ? cell.trim().replace(/\s{2,}/g, ' ') : cell)
          );
          break;
        case 'convertCase':
          previewData = previewData.map(row => 
            row.map(cell => {
              if (typeof cell === 'string') {
                switch (rule.config.caseType) {
                  case 'upper': return cell.toUpperCase();
                  case 'lower': return cell.toLowerCase();
                  case 'title': return cell.replace(/\w\S*/g, txt => 
                    txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase());
                  case 'sentence': return cell.charAt(0).toUpperCase() + cell.slice(1).toLowerCase();
                  default: return cell;
                }
              }
              return cell;
            })
          );
          break;
        default:
          break;
      }

      const afterSample = JSON.parse(JSON.stringify(previewData));

      steps.push({
        ruleName: rule.name || rule.type,
        ruleType: rule.type,
        previewed: true,
        note: '',
        before: beforeSample,
        after: afterSample
      });
    }
    
    return {
      success: true,
      originalData: sampleValues,
      finalData: previewData,
      steps: steps
    };
    
  } catch (error) {
    console.error('Error previewing cleaning:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Gets settings for the add-on
 */
function getSettings() {
  const properties = PropertiesService.getDocumentProperties();
  return {
    autoBackup: properties.getProperty('CS_AUTO_BACKUP') === 'true',
    confirmActions: properties.getProperty('CS_CONFIRM_ACTIONS') !== 'false',
    logOperations: properties.getProperty('CS_LOG_OPERATIONS') !== 'false',
    defaultSampleSize: parseInt(properties.getProperty('CS_SAMPLE_SIZE') || '10')
  };
}

/**
 * Saves settings for the add-on
 */
function saveSettings(settings) {
  try {
    const properties = PropertiesService.getDocumentProperties();
    properties.setProperties({
      'CS_AUTO_BACKUP': settings.autoBackup.toString(),
      'CS_CONFIRM_ACTIONS': settings.confirmActions.toString(),
      'CS_LOG_OPERATIONS': settings.logOperations.toString(),
      'CS_SAMPLE_SIZE': settings.defaultSampleSize.toString()
    });
    return { success: true };
  } catch (error) {
    console.error('Error saving settings:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Include function for HTML templating
 */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * The timezone the user is actually looking at.
 *
 * Session.getScriptTimeZone() returns whatever the manifest pins, which is one
 * fixed zone for everyone. Rendering a date with it shows the wrong time to
 * every user outside that zone, and near midnight the wrong DAY — a wrong
 * invoice date, a wrong due date. The spreadsheet's own timezone is the one the
 * user set and the one the sheet displays, so dates are rendered in that.
 *
 * The script zone is used only where there is no active spreadsheet at all (an
 * installable trigger, an API execution), because nothing better exists there.
 */
function userTimeZone_() {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss) return ss.getSpreadsheetTimeZone();
  } catch (error) {
    // no active spreadsheet; fall back below
  }
  return Session.getScriptTimeZone();
}


/**
 * Runs once, the moment the add-on is installed.
 *
 * Without this the menu only appears the next time the file is opened, so a
 * new user installs the add-on, looks at an unchanged spreadsheet, and
 * reasonably concludes it is broken. onOpen builds the same menu, so this
 * simply runs it now.
 */
function onInstall(e) {
  onOpen(e);
}

/**
 * Neutralises spreadsheet formula injection on the way into a cell.
 *
 * A cell whose value starts with = + - or @ is a formula, not text. Anything
 * that reached this add-on from outside — something typed into a form, pasted
 * from a spreadsheet, imported from a file — would otherwise be written as a
 * LIVE formula: =IMPORTXML(...) can post a neighbouring cell to another site,
 * and =HYPERLINK(...) puts a link in the sheet that its owner never wrote.
 *
 * A leading apostrophe tells Sheets to store the value as literal text. The
 * apostrophe is a formatting marker, not part of the value, so what the user
 * typed is what they read back.
 */
function sanitizeCellValue_(value) {
  if (typeof value !== 'string') {
    return value;
  }
  // A plain number, signed or not, cannot be a formula. Left alone so "-2"
  // stays a number rather than becoming text.
  if (/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(value.trim())) {
    return value;
  }
  // The formula parser ignores leading whitespace, so look past it.
  if (/^\s*[=+\-@]/.test(value)) {
    return "'" + value;
  }
  return value;
}

/**
 * sanitizeCellValue_ across one row.
 */
function sanitizeRowValues_(row) {
  return (row || []).map(sanitizeCellValue_);
}


/**
 * Menu entry for near-duplicate detection.
 *
 * Exact dedupe only catches byte-identical rows, so "Acme Ltd" and
 * "Acme Limited" both survive it and go on being counted as two customers.
 * This compares the column the user highlighted and writes the pairs to a
 * sheet for review. It never deletes: choosing which of two near-identical
 * rows to keep is a judgement about the data, not about text.
 */
function findNearDuplicatesFromMenu() {
  var ui = SpreadsheetApp.getUi();
  var sheet = SpreadsheetApp.getActiveSheet();
  var selection = sheet.getActiveRange();

  if (!selection || selection.getNumRows() < 2) {
    ui.alert('Find Near Duplicates',
      'Highlight the column to compare first, including at least two rows.',
      ui.ButtonSet.OK);
    return;
  }

  var result = writeNearDuplicateReport({
    scope: { mode: 'range', a1: selection.getA1Notation(), sheetName: sheet.getName() },
    column: 1,
    skipHeaderRow: selection.getRow() === 1,
    threshold: NEARDUP_DEFAULT_THRESHOLD,
    // Jaro-Winkler, not the module default. The module defaults to Levenshtein
    // because FuzzyMerge matches SKUs and reference codes with it. This menu is
    // pointed at customer and people columns, where the leading characters
    // carry the identity: "Acme Ltd" against "Acme Limited" scores 93 under
    // Jaro-Winkler and only 67 under Levenshtein, so the default would have
    // missed the very case this feature exists for.
    algorithm: 'jaroWinkler'
  });

  if (!result.success) {
    ui.alert('Find Near Duplicates', String(result.error || 'That did not complete.'), ui.ButtonSet.OK);
    return;
  }

  ui.alert('Find Near Duplicates',
    result.message +
    (result.exactAfterNormalising
      ? '\n\n' + result.exactAfterNormalising + ' pair(s) were identical apart from spacing or punctuation; ordinary dedupe removes those.'
      : ''),
    ui.ButtonSet.OK);
}
