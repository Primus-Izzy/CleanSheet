/**
 * CleanSheet cleaning templates: built-in ones and templates saved in the spreadsheet.
 */

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

/**
 * Gets the built-in cleaning templates.
 */
function getPredefinedTemplates() {
  return [
    {
      id: 'builtin-basic',
      name: 'Basic Data Cleanup',
      description: 'Removes duplicate rows, trims whitespace and removes empty rows and columns.',
      rules: [
        { type: 'removeDuplicates', name: 'Remove duplicate rows', enabled: true, config: { ignoreCase: true, ignoreSpaces: true } },
        { type: 'trimWhitespace', name: 'Trim whitespace', enabled: true, config: { trimEnds: true, collapseSpaces: true, removeInvisible: true } },
        { type: 'removeEmptyRowsColumns', name: 'Remove empty rows and columns', enabled: true, config: { removeEmptyRows: true, removeEmptyColumns: true } }
      ]
    },
    {
      id: 'builtin-text',
      name: 'Text Standardization',
      description: 'Trims whitespace and converts text to Title Case (email addresses and links are left as they are).',
      rules: [
        { type: 'trimWhitespace', name: 'Trim whitespace', enabled: true, config: { trimEnds: true, collapseSpaces: true, removeInvisible: true } },
        { type: 'convertCase', name: 'Title Case', enabled: true, config: { caseType: 'title' } }
      ]
    },
    {
      id: 'builtin-contacts',
      name: 'Contact List Cleanup',
      description: 'Removes duplicates, trims whitespace, formats phone numbers and lowercases email addresses.',
      rules: [
        { type: 'removeDuplicates', name: 'Remove duplicate rows', enabled: true, config: { ignoreCase: true, ignoreSpaces: true } },
        { type: 'trimWhitespace', name: 'Trim whitespace', enabled: true, config: { trimEnds: true, collapseSpaces: true, removeInvisible: true } },
        { type: 'standardizeData', name: 'Phones and emails', enabled: true, config: { standardizePhones: true, standardizeEmails: true } }
      ]
    },
    {
      id: 'builtin-financial',
      name: 'Financial Data Cleanup',
      description: 'Removes duplicates, turns numbers and dates stored as text into real values, shows 2 decimal places and MM/DD/YYYY dates.',
      rules: [
        { type: 'removeDuplicates', name: 'Remove duplicate rows', enabled: true, config: { ignoreCase: true, ignoreSpaces: true } },
        { type: 'standardizeData', name: 'Numbers and dates', enabled: true, config: { standardizeNumbers: true, decimalPlaces: 2, standardizeDates: true, dateFormat: 'MM/DD/YYYY' } }
      ]
    }
  ];
}

/**
 * Gets the templates saved in this spreadsheet.
 */
function getCleaningTemplates() {
  const timeZone = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  return readTemplates_().map(template => {
    const created = new Date(template.created);
    return {
      id: template.id,
      name: template.name,
      description: template.description,
      rules: template.rules,
      created: isNaN(created.getTime()) ? '' : created.toISOString(),
      createdLabel: isNaN(created.getTime()) ? '' : Utilities.formatDate(created, timeZone, 'MMM d, yyyy')
    };
  });
}

function readTemplates_() {
  const stored = PropertiesService.getDocumentProperties().getProperties();
  const templates = [];
  Object.keys(stored).forEach(key => {
    if (key.indexOf(TEMPLATE_KEY_PREFIX) !== 0) return;
    const template = parseJson_(stored[key], null);
    if (template && template.name && Array.isArray(template.rules)) templates.push(sanitizeTemplate_(template, key.slice(TEMPLATE_KEY_PREFIX.length), false));
  });
  const legacy = parseJson_(stored[LEGACY_TEMPLATES_KEY], []);
  if (Array.isArray(legacy)) {
    legacy.forEach(template => {
      if (template && template.name && Array.isArray(template.rules)) templates.push(sanitizeTemplate_(template, String(template.id || template.name), true));
    });
  }
  return templates.sort((a, b) => String(a.created).localeCompare(String(b.created)));
}

function sanitizeTemplate_(template, id, legacy) {
  return {
    id: id,
    name: truncate_(String(template.name), 60),
    description: truncate_(String(template.description || ''), 200),
    rules: template.rules.filter(rule => rule && Object.prototype.hasOwnProperty.call(RULE_LABELS, rule.type)).map(rule => ({
      type: rule.type,
      name: truncate_(String(rule.name || RULE_LABELS[rule.type]), 60),
      enabled: rule.enabled !== false,
      config: rule.config && typeof rule.config === 'object' ? rule.config : {}
    })),
    created: String(template.created || ''),
    legacy: legacy
  };
}

/**
 * Saves the current rules as a template in this spreadsheet. A template with the same name is
 * replaced.
 * @param {{name: string, description?: string, rules: Object[]}} template
 */
function saveCleaningTemplate(template) {
  if (!template || typeof template !== 'object') throw new Error('No template was received.');
  const name = String(template.name || '').trim();
  if (!name || name.length > 60) throw new Error('Enter a template name of up to 60 characters.');
  const description = truncate_(String(template.description || '').trim(), 200);
  const rules = normalizeRules_(template.rules).map(rule => ({ type: rule.type, name: rule.name, enabled: rule.enabled, config: compactConfig_(rule.config) }));
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(10000)) throw new Error('Another CleanSheet change is running in this spreadsheet. Try again in a moment.');
  try {
    const props = PropertiesService.getDocumentProperties();
    const existing = readTemplates_();
    const same = existing.filter(item => item.name.toLowerCase() === name.toLowerCase())[0];
    if (!same && existing.length >= MAX_TEMPLATES) throw new Error('This spreadsheet already has ' + MAX_TEMPLATES + ' templates. Delete one first.');
    const id = same && !same.legacy ? same.id : Utilities.getUuid();
    const record = { name: name, description: description, rules: rules, created: new Date().toISOString() };
    const json = JSON.stringify(record);
    if (byteLength_(json) > MAX_TEMPLATE_BYTES) throw new Error('This template is too large to save. Use fewer rules or pick fewer columns.');
    if (same && same.legacy) removeLegacyTemplate_(props, same.id);
    props.setProperty(TEMPLATE_KEY_PREFIX + id, json);
    return { success: true, templateId: id, replaced: !!same, message: 'Template "' + name + '" ' + (same ? 'updated.' : 'saved.') };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Deletes a saved template.
 * @param {string} templateId
 */
function deleteCleaningTemplate(templateId) {
  const id = String(templateId || '');
  const props = PropertiesService.getDocumentProperties();
  if (props.getProperty(TEMPLATE_KEY_PREFIX + id) !== null) {
    props.deleteProperty(TEMPLATE_KEY_PREFIX + id);
    return { success: true, message: 'Template deleted.' };
  }
  if (removeLegacyTemplate_(props, id)) return { success: true, message: 'Template deleted.' };
  throw new Error('That template no longer exists. It may have been deleted by someone else.');
}

function removeLegacyTemplate_(props, id) {
  const legacy = parseJson_(props.getProperty(LEGACY_TEMPLATES_KEY), []);
  if (!Array.isArray(legacy)) return false;
  const kept = legacy.filter(template => !(template && String(template.id || template.name) === id));
  if (kept.length === legacy.length) return false;
  if (kept.length) props.setProperty(LEGACY_TEMPLATES_KEY, JSON.stringify(kept));
  else props.deleteProperty(LEGACY_TEMPLATES_KEY);
  return true;
}

/** Drops empty options so saved templates stay small. */
function compactConfig_(config) {
  const out = {};
  Object.keys(config).forEach(key => {
    const value = config[key];
    if (value === null || value === undefined) return;
    out[key] = value;
  });
  return out;
}
