# Changelog

## 1.1.0 - 2026-12-08

### Fixed

- The sidebar crashed on load whenever the sheet contained a date (dates cannot be sent to the sidebar), and the preview crashed the same way.
- **Settings** opened a dialog that did not exist.
- Standardizing dates failed with an error (`Session.getActiveUser().getTimeZone()` does not exist), so the Financial Data Cleanup template never worked.
- Every cleaning operation rewrote the whole sheet: formulas were replaced by their values, codes with leading zeros lost them (`02134` became `2134`) and text dates and numbers changed type. Now only the cells that change are written, formulas and array-formula results are never touched, and text stays text.
- Removing duplicates with the custom option cleared all formatting of the sheet.
- The quick action, the custom option and the analysis used three different definitions of a duplicate, so the counts did not match what was removed.
- Standardize Data destroyed data: numbers and text such as "Version 2" or "Room 101" were turned into dates, "123 Main St" and "555-123-4567" into "123.00" and "555.00", and any text with ten digits (order numbers, addresses) into a phone number. Real dates were turned into text.
- Email standardization lowercased any text containing "@".
- Title Case (including the Fix Case quick action on the whole sheet) changed email addresses and links, and mishandled apostrophes, hyphens and accented letters; camelCase and PascalCase produced text like "hELLOWORLD"; Sentence case only capitalized the first sentence.
- New rules in the sidebar did nothing until an option was ticked (Trim) or did nothing at all (Convert Case showed Title Case but sent no choice; the date format could not be chosen).
- Clicking a saved template only showed "Applied user template".
- An empty sheet was reported as one row with one empty row instead of a message.
- "Format issues" was always 0, and case inconsistencies such as "Sales"/"SALES" were not counted; column types were guessed with `parseFloat` (addresses and ZIP codes counted as numbers).
- The "log operations" setting was ignored; the history could outgrow the property size limit and silently stop; times were shown in the browser's time zone.
- Tabs depended on the browser's global `event` object; sheet values, rule names, template names and history entries were inserted into the page without escaping.
- Removing empty rows deleted one row per call and kept rows that only contained spaces.
- Trimming or casing a range wrote it back in one piece, so a text ZIP code `02134` became the number 2134 and a cell filled by an array formula was overwritten by its own result (breaking the formula).
- The undo sheet created by the first undoable change became the active sheet, so the next action worked on it instead of the user's sheet.
- Standardising numbers across a sheet turned phone numbers (`555-123-4567`), ISO dates and codes into numbers; a percentage was rounded after dividing (12.5% became 0.13); dates were created at 12:00 in the script's time zone (a time of day in the cell, and the wrong day for spreadsheets 12 or more hours ahead of UTC).
- Split column dropped the text beyond the chosen number of columns without saying so, cleared formulas in the original column, wrote pieces such as `007`, `1/2` or `=1+1` as numbers, dates or formulas and made empty pieces when splitting on spaces. Merge columns cleared and rewrote the columns between the sources, losing their formulas, and wrote merged text as numbers or formulas.
- Undo of a Tools change restored text as numbers or formulas (`02134`, `=1+1`) and overwrote array-formula results.
- The Near Duplicates and Data Issues reports erased any sheet that already had that name, and "Should be a number but is not" never fired for words (an empty string reads as 0).
- Find and replace wrote the replacement text as a formula when it began with `=`.
- "Ask before changing data", "Keep a history" and "Save a backup" in Settings were ignored by the Tools tab; Tools changes were not in the history.

### Added

- Settings dialog: backups before changes (and how many to keep), confirmation before changes, history, number of preview examples.
- Undo last cleaning (sidebar and menu), backed by hidden backup copies of the sheet; Delete backups.
- Help dialog with instructions for every rule.
- Conversion of numbers stored as text (thousands separators, currency, percentages, negative numbers in parentheses, decimal comma) and of dates stored as text (ISO, numeric, month names, optional times) into real values, with day/month order and decimal separator options that default to the spreadsheet locale.
- Column picker for each rule; duplicates by chosen columns; options to ignore case and extra spaces.
- Previews that run the real rules and show before/after examples for every rule, including removed rows.
- Analysis of column types, codes with leading zeros, numbers and dates stored as text, case variants, empty columns, formulas and array formulas.
- Remove Empty Rows in the Quick Clean menu, a Convert text to numbers & dates quick fix, Clear history.
- `appsscript.json` with the narrowest scopes, unit tests and browser tests.
- The Tools tab: scope (selection, sheet or every sheet), preview and undo for Change case, Standardise dates and numbers by locale (you choose the order and separators; ambiguous dates are reported), Find and replace (match case, whole words, regular expressions), Split a column and Merge columns; Find near duplicates (Levenshtein, Jaro-Winkler, token set and token sort, with a box to compare two values) and Check data quality, which write a report sheet and change nothing; an undo list. The menu has Find Near Duplicates, Check Data Quality and Undo Last Clean.
- One undo for everything: Undo Last Clean (menu) and Undo last cleaning (History tab) undo the newest change whether it was made with a backup copy (Clean tab, quick actions) or with stored values (Tools).

### Changed

- Quick actions (menu and sidebar) show what will change, with examples, and ask before changing anything; menu Trim Whitespace and Fix Case work on the selected cells.
- The header row is never changed or removed; blank rows and columns above or left of the table are left alone.
- Date standardization keeps dates as real dates and changes their display format; by default it keeps each column's existing format.
- Decimal places are applied as a number format instead of rounding values into text.
- Templates are stored one per document property (with size checks); saving under an existing name replaces that template. Templates saved by version 1.0 are still listed.
- About CleanSheet is now Help; the sidebar uses system fonts and loads nothing from external servers.
- The `userinfo.email` scope is no longer requested, and the manifest time zone is `Etc/UTC`; dates are shown and created in the spreadsheet's own time zone.
- Tools writes only the cells that change (text stays text), skips formula cells and array-formula output, follows the Settings (confirmation, backup, history) and fails closed: if the undo point cannot be stored, nothing is changed.
- Title Case in the Tools tab uses the same rules as the Clean tab ("Mary-Jane O'Neil").
- Split on a space means words (no empty pieces); clearing the original or the source columns is refused when they hold formulas or when text would be lost.
- The Near Duplicates and Data Issues reports are refreshed in place, written as text, and go to a numbered sheet when a sheet of that name is not CleanSheet's own.

### Removed

- The "use built-in duplicate removal" option: CleanSheet always uses its own matching so the preview, the analysis and the result agree.

## 1.0.0

- Original release: sidebar with sheet analysis, quick actions, custom cleaning rules (trim whitespace, remove duplicates, convert case, standardize data, remove empty rows/columns), templates and history; Quick Clean menu.
