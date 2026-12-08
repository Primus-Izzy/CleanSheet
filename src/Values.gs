/**
 * CleanSheet value helpers: whitespace and case conversion, phone numbers, emails, numbers and
 * dates typed as text, and how values are shown in previews.
 */

const MONTH_NUMBERS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12
};

const CURRENCY_SYMBOLS = '$€£¥₹₦';

// ---------------------------------------------------------------------------
// Value helpers
// ---------------------------------------------------------------------------

function cleanWhitespace_(text, options) {
  let out = text;
  if (options.removeInvisible) {
    out = out.replace(/\u00A0/g, ' ')
      .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  }
  if (options.collapseSpaces) {
    out = out.replace(/[ \t\u00A0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n');
  }
  if (options.trimLeading) out = out.replace(/^\s+/, '');
  if (options.trimTrailing) out = out.replace(/\s+$/, '');
  return out;
}

function convertCaseText_(text, caseType) {
  if (caseType === 'upper') return text.toUpperCase();
  if (caseType === 'lower') return text.toLowerCase();
  if (caseType === 'title') return toTitleCase_(text);
  if (caseType === 'sentence') return toSentenceCase_(text);
  if (caseType === 'camel') return toCamelCase_(text, false);
  if (caseType === 'pascal') return toCamelCase_(text, true);
  return text;
}

/** "mary-jane o'neil" -> "Mary-Jane O'Neil"; "don't" stays "Don't". */
function toTitleCase_(text) {
  return text.toLowerCase()
    .replace(/(^|[\s\-\/(\[{"“])(\p{L})/gu, (match, before, letter) => before + letter.toUpperCase())
    .replace(/(^|[\s\-\/(])(\p{L})(['’])(\p{L})/gu, (match, before, first, apostrophe, next) => before + first.toUpperCase() + apostrophe + next.toUpperCase());
}

function toSentenceCase_(text) {
  return text.toLowerCase().replace(/(^[\s"“'‘(\[]*|[.!?]\s+[\s"“'‘(\[]*)(\p{L})/gu, (match, before, letter) => before + letter.toUpperCase());
}

function toCamelCase_(text, pascal) {
  const words = text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').match(/[\p{L}\p{N}]+/gu);
  if (!words) return text;
  return words.map((word, i) => {
    const lower = word.toLowerCase();
    return i === 0 && !pascal ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
  }).join('');
}

function isEmail_(text) {
  return /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(text);
}

function isUrl_(text) {
  return /^(https?:\/\/|www\.)\S+$/i.test(text);
}

function isPhoneText_(text) {
  if (!/^\+?[\d\s().\-\/]+$/.test(text)) return false;
  const digits = text.replace(/\D/g, '').length;
  return digits >= 10 && digits <= 15 && /[\s().\-\/+]/.test(text);
}

function isPhoneDigits_(digits) {
  return (digits.length === 10 && /^[2-9]/.test(digits)) || (digits.length === 11 && /^1[2-9]/.test(digits));
}

/** North American numbers as (555) 123-4567 or +1 (555) 123-4567; anything else returns null. */
function formatPhone_(text) {
  if (!/^\+?[\d\s().\-\/]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, '');
  if (text.charAt(0) === '+' && digits.charAt(0) !== '1') return null;
  if (digits.length === 10 && /^[2-9]/.test(digits)) {
    return '(' + digits.slice(0, 3) + ') ' + digits.slice(3, 6) + '-' + digits.slice(6);
  }
  if (digits.length === 11 && /^1[2-9]/.test(digits)) {
    return '+1 (' + digits.slice(1, 4) + ') ' + digits.slice(4, 7) + '-' + digits.slice(7);
  }
  return null;
}

/**
 * Reads a number typed as text: "1,250.50", "$980", "(45.10)", "12.5%", "1.234,56" (decimal comma).
 * Returns null when the text is not clearly a number.
 */
function parseNumberText_(text, decimalSeparator) {
  let s = String(text).replace(/[\u00A0\u202F\u2009]/g, ' ').trim();
  if (!s || s.length > 40) return null;
  let negative = false;
  let symbol = '';
  let symbolAfter = false;
  let percent = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (/^[+-]/.test(s)) {
    negative = negative !== (s.charAt(0) === '-');
    s = s.slice(1).trim();
  }
  const before = new RegExp('^([' + CURRENCY_SYMBOLS + '])\\s*').exec(s);
  const after = new RegExp('\\s*([' + CURRENCY_SYMBOLS + '])$').exec(s);
  if (before) {
    symbol = before[1];
    s = s.slice(before[0].length);
  } else if (after) {
    symbol = after[1];
    symbolAfter = true;
    s = s.slice(0, s.length - after[0].length);
  }
  if (symbol && /^[+-]/.test(s)) {
    negative = negative !== (s.charAt(0) === '-');
    s = s.slice(1).trim();
  }
  if (!symbol && /%$/.test(s)) {
    percent = true;
    s = s.slice(0, -1).trim();
  }
  const pattern = decimalSeparator === ',' ?
    /^(\d{1,3}(?:[.\s]\d{3})+|\d+)?(?:,(\d+))?$/ :
    /^(\d{1,3}(?:[,\s]\d{3})+|\d+)?(?:\.(\d+))?$/;
  const match = pattern.exec(s);
  if (!s || !match || (!match[1] && !match[2])) return null;
  const integerPart = (match[1] || '0').replace(/[.,\s]/g, '');
  const fraction = match[2] || '';
  const grouped = !!match[1] && /[.,\s]/.test(match[1]);
  if (integerPart.replace(/^0+/, '').length + fraction.length > 15) return { tooLong: true };
  let value = Number(integerPart + (fraction ? '.' + fraction : ''));
  if (negative) value = -value;
  if (percent) value = Number((value / 100).toPrecision(15));
  return {
    value: value,
    leadingZero: integerPart.length > 1 && integerPart.charAt(0) === '0',
    symbol: symbol,
    symbolAfter: symbolAfter,
    percent: percent,
    grouped: grouped,
    decimals: fraction.length,
    fraction: fraction
  };
}

/** Number format for a converted cell, so it looks like the text did (or uses the chosen decimals). */
function numberFormatFor_(existing, parsed, decimals) {
  const places = decimals === null ? parsed.decimals : decimals;
  const fraction = places > 0 ? '.' + new Array(places + 1).join('0') : '';
  if (parsed.percent) return '0' + fraction + '%';
  if (parsed.symbol) return currencyFormat_(parsed.symbol, fraction, parsed.symbolAfter);
  if (decimals !== null) return '#,##0' + fraction;
  if (existing === '@' || parsed.grouped || /0$/.test(parsed.fraction)) return (parsed.grouped ? '#,##0' : '0') + fraction;
  return null;
}

function numberFormatWithDecimals_(existing, decimals) {
  const fraction = decimals > 0 ? '.' + new Array(decimals + 1).join('0') : '';
  const format = String(existing || '');
  if (format.indexOf('%') >= 0) return '0' + fraction + '%';
  const symbol = new RegExp('[' + CURRENCY_SYMBOLS + ']').exec(format);
  if (symbol) return currencyFormat_(symbol[0], fraction, format.indexOf(symbol[0]) > format.search(/[0#]/));
  return '#,##0' + fraction;
}

function currencyFormat_(symbol, fraction, after) {
  const quoted = symbol === '$' ? '$' : '"' + symbol + '"';
  return after ? '#,##0' + fraction + ' ' + quoted : quoted + '#,##0' + fraction;
}

/**
 * Reads a date typed as text: 2024-06-15, 6/15/2024, 15.06.2024, June 15, 2024, 15 Jun 2024,
 * optionally followed by a time. Ambiguous day/month numbers use the given order (MDY or DMY).
 */
function parseDateText_(text, order) {
  const s = String(text).trim();
  if (!s || s.length > 40 || !/\d/.test(s)) return null;
  let datePart = s;
  let hours = 0;
  let minutes = 0;
  let seconds = 0;
  let hasTime = false;
  const time = /^(.*?\d)(?:,?\s+|T)(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp])?\.?[Mm]?\.?$/.exec(s);
  if (time) {
    datePart = time[1];
    hours = Number(time[2]);
    minutes = Number(time[3]);
    seconds = Number(time[4] || 0);
    if (time[5]) {
      if (hours < 1 || hours > 12) return null;
      if (/p/i.test(time[5]) && hours < 12) hours += 12;
      if (/a/i.test(time[5]) && hours === 12) hours = 0;
    }
    if (hours > 23 || minutes > 59 || seconds > 59) return null;
    hasTime = true;
  }
  let year;
  let month;
  let day;
  let match;
  if ((match = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/.exec(datePart))) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else if ((match = /^(\d{1,2})([-\/.])(\d{1,2})\2(\d{4}|\d{2})$/.exec(datePart))) {
    const a = Number(match[1]);
    const b = Number(match[3]);
    year = expandYear_(match[4]);
    if (a > 12 && b <= 12) {
      day = a;
      month = b;
    } else if (b > 12 && a <= 12) {
      month = a;
      day = b;
    } else if (order === 'DMY') {
      day = a;
      month = b;
    } else {
      month = a;
      day = b;
    }
  } else if ((match = /^(\d{1,2})(?:st|nd|rd|th)?[\s\-.]+([A-Za-z]{3,9})\.?,?[\s\-.]+(\d{4}|\d{2})$/.exec(datePart))) {
    day = Number(match[1]);
    month = MONTH_NUMBERS[match[2].toLowerCase()];
    year = expandYear_(match[3]);
  } else if ((match = /^(?:[A-Za-z]{3,9},?\s+)?([A-Za-z]{3,9})\.?[\s\-]+(\d{1,2})(?:st|nd|rd|th)?,?[\s\-]+(\d{4})$/.exec(datePart))) {
    month = MONTH_NUMBERS[match[1].toLowerCase()];
    day = Number(match[2]);
    year = Number(match[3]);
  } else {
    return null;
  }
  if (!month || month < 1 || month > 12 || year < 1900 || year > 2200 || day < 1 || day > daysInMonth_(year, month)) return null;
  return { year: year, month: month, day: day, hours: hours, minutes: minutes, seconds: seconds, hasTime: hasTime };
}

function expandYear_(text) {
  const year = Number(text);
  if (text.length === 4) return year;
  return year < 50 ? 2000 + year : 1900 + year;
}

function daysInMonth_(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The moment that shows as the given local date and time in the spreadsheet's time zone. */
function zonedDate_(parts, timeZone) {
  const utc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hours, parts.minutes, parts.seconds);
  let date = new Date(utc - offsetMinutes_(new Date(utc), timeZone) * 60000);
  date = new Date(utc - offsetMinutes_(date, timeZone) * 60000);
  return date;
}

function offsetMinutes_(date, timeZone) {
  const zone = Utilities.formatDate(date, timeZone, 'Z');
  const sign = zone.charAt(0) === '-' ? -1 : 1;
  return sign * (Number(zone.substr(1, 2)) * 60 + Number(zone.substr(3, 2)));
}

function hasTimeOfDay_(date, timeZone) {
  return Utilities.formatDate(date, timeZone, 'HH:mm:ss') !== '00:00:00';
}

function isDate_(value) {
  return Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime());
}

function isBlankCell_(value, formula) {
  if (formula) return false;
  return value === '' || value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

/** Text shown for a value in previews (dates in the spreadsheet's time zone). */
function displayOf_(model, value, format) {
  if (value === '' || value === null || value === undefined) return '';
  if (isDate_(value)) {
    const pattern = sheetsToJavaDatePattern_(format) || (hasTimeOfDay_(value, model.timeZone) ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd');
    try {
      return Utilities.formatDate(value, model.timeZone, pattern);
    } catch (error) {
      return Utilities.formatDate(value, model.timeZone, 'yyyy-MM-dd');
    }
  }
  if (typeof value === 'number') return formatNumberForDisplay_(value, format);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return String(value);
}

function formatNumberForDisplay_(value, format) {
  const f = String(format || '');
  if (!/[0#]/.test(f)) return String(value);
  const fractionMatch = /\.([0#]+)/.exec(f);
  const places = fractionMatch ? fractionMatch[1].length : 0;
  const optional = fractionMatch ? (fractionMatch[1].match(/#/g) || []).length : 0;
  const percent = f.indexOf('%') >= 0;
  let text = Math.abs(percent ? value * 100 : value).toFixed(places);
  if (optional) text = text.replace(new RegExp('0{1,' + optional + '}$'), '').replace(/\.$/, '');
  if (/,/.test(f.split('.')[0])) {
    const pieces = text.split('.');
    text = pieces[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (pieces[1] ? '.' + pieces[1] : '');
  }
  const symbol = new RegExp('[' + CURRENCY_SYMBOLS + ']').exec(f);
  const symbolAfter = symbol && f.indexOf(symbol[0]) > f.search(/[0#]/);
  return (value < 0 ? '-' : '') + (symbol && !symbolAfter ? symbol[0] : '') + text + (percent ? '%' : '') + (symbolAfter ? ' ' + symbol[0] : '');
}

/** Converts a Sheets date format (mm/dd/yyyy hh:mm) to a Utilities.formatDate pattern. */
function sheetsToJavaDatePattern_(format) {
  const f = String(format || '');
  if (!/[yd]/i.test(f) || /[0#?]/.test(f)) return null;
  const hasAmPm = /am\/pm|a\/p/i.test(f);
  const tokens = f.match(/"[^"]*"|\\.|am\/pm|a\/p|y+|m+|d+|h+|s+|[^ymdhs"\\]+/gi) || [];
  let out = '';
  tokens.forEach((token, i) => {
    const lower = token.toLowerCase();
    const first = lower.charAt(0);
    if (first === '"') out += '\'' + token.slice(1, -1).replace(/'/g, '\'\'') + '\'';
    else if (first === '\\') out += '\'' + token.slice(1).replace(/'/g, '\'\'') + '\'';
    else if (lower === 'am/pm' || lower === 'a/p') out += 'a';
    else if (first === 'y') out += lower.length <= 2 ? 'yy' : 'yyyy';
    else if (first === 'd') out += lower.length >= 4 ? 'EEEE' : lower.length === 3 ? 'EEE' : lower;
    else if (first === 'h') out += hasAmPm ? lower : lower.toUpperCase();
    else if (first === 's') out += lower;
    else if (first === 'm') {
      const previous = tokens.slice(0, i).reverse().find(t => /^[ymdhs]/i.test(t));
      const next = tokens.slice(i + 1).find(t => /^[ymdhs]/i.test(t));
      const minutes = (previous && /^h/i.test(previous)) || (next && /^s/i.test(next));
      out += minutes ? lower : lower.length >= 4 ? 'MMMM' : lower.toUpperCase();
    } else {
      out += token.replace(/[A-Za-z]+/g, word => '\'' + word + '\'');
    }
  });
  return out;
}
