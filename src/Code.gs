/**
 * CleanSheet - Data Cleaning & Standardization for Google Sheets
 * Clean and standardize messy data with comprehensive cleaning tools
 */

/**
 * Creates the add-on menu when the spreadsheet opens
 */
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('CleanSheet')
    .addItem('Open Data Cleaner', 'showSidebar')
    .addSeparator()
    .addSubMenu(ui.createMenu('Quick Clean')
      .addItem('Remove Duplicates', 'quickRemoveDuplicates')
      .addItem('Trim Whitespace', 'quickTrimWhitespace')
      .addItem('Fix Case', 'quickFixCase'))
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
      
      // Track unique rows
      const uniqueRows = [];
      const seenRows = new Set();
      
      // Keep headers if they exist
      if (hasHeaders) {
        uniqueRows.push(values[0]);
      }
      
      // Process data rows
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
          uniqueRows.push(row);
        } else {
          duplicatesRemoved++;
        }
      }
      
      // Update sheet with unique rows
      if (duplicatesRemoved > 0) {
        sheet.clear();
        if (uniqueRows.length > 0) {
          const newRange = sheet.getRange(1, 1, uniqueRows.length, uniqueRows[0].length);
          newRange.setValues(uniqueRows);
        }
      }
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
 * Trims whitespace from cells
 */
function trimWhitespace(config) {
  try {
    const sheet = SpreadsheetApp.getActiveSheet();
    const range = config.range ? sheet.getRange(config.range) : sheet.getDataRange();
    const values = range.getValues();
    
    let cellsModified = 0;
    
    const cleanedValues = values.map(row => 
      row.map(cell => {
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
    
    // Update the sheet
    range.setValues(cleanedValues);
    
    // Log the operation
    logCleaningOperation('Trim Whitespace', cellsModified + ' cells cleaned');
    
    return {
      success: true,
      cellsModified: cellsModified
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
    const range = config.range ? sheet.getRange(config.range) : sheet.getDataRange();
    const values = range.getValues();
    
    let cellsModified = 0;
    
    const convertedValues = values.map(row => 
      row.map(cell => {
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
    
    // Update the sheet
    range.setValues(convertedValues);
    
    // Log the operation
    logCleaningOperation('Convert Case', cellsModified + ' cells converted to ' + config.caseType);
    
    return {
      success: true,
      cellsModified: cellsModified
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
    const range = config.range ? sheet.getRange(config.range) : sheet.getDataRange();
    const values = range.getValues();
    
    let cellsModified = 0;
    
    const standardizedValues = values.map(row => 
      row.map(cell => {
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
                standardized = Utilities.formatDate(date, Session.getActiveUser().getTimeZone(), 'MM/dd/yyyy');
                break;
              case 'DD/MM/YYYY':
                standardized = Utilities.formatDate(date, Session.getActiveUser().getTimeZone(), 'dd/MM/yyyy');
                break;
              case 'YYYY-MM-DD':
                standardized = Utilities.formatDate(date, Session.getActiveUser().getTimeZone(), 'yyyy-MM-dd');
                break;
              case 'Month DD, YYYY':
                standardized = Utilities.formatDate(date, Session.getActiveUser().getTimeZone(), 'MMMM dd, yyyy');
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
    
    // Update the sheet
    range.setValues(standardizedValues);
    
    // Log the operation
    logCleaningOperation('Standardize Data', cellsModified + ' cells standardized');
    
    return {
      success: true,
      cellsModified: cellsModified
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
      // Remove empty rows (from bottom to top to maintain indices)
      const range = sheet.getDataRange();
      const values = range.getValues();
      
      for (let i = values.length - 1; i >= 0; i--) {
        const row = values[i];
        if (row.every(cell => cell === '' || cell == null)) {
          sheet.deleteRow(i + 1);
          rowsRemoved++;
        }
      }
    }
    
    if (config.removeEmptyColumns) {
      // Remove empty columns (from right to left)
      const range = sheet.getDataRange();
      const values = range.getValues();
      
      if (values.length > 0) {
        for (let col = values[0].length - 1; col >= 0; col--) {
          const columnIsEmpty = values.every(row => row[col] === '' || row[col] == null);
          if (columnIsEmpty) {
            sheet.deleteColumn(col + 1);
            colsRemoved++;
          }
        }
      }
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
      `Cleaned ${result.cellsModified} cells.`, 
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
      `Converted ${result.cellsModified} cells to title case.`, 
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
    
    // Simulate each cleaning rule
    for (const rule of rules) {
      if (!rule.enabled) continue;
      
      const beforeSample = JSON.parse(JSON.stringify(previewData));
      
      // Apply rule to preview data (simplified simulation)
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
        // Add other rule simulations as needed
      }
      
      const afterSample = JSON.parse(JSON.stringify(previewData));
      
      steps.push({
        ruleName: rule.name || rule.type,
        ruleType: rule.type,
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