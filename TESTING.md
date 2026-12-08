# CleanSheet test report

Version 1.1.0, tested 2026-12-08. This version starts from the owner's August 2026 version (`/home/user/gsheet/CleanSheet`) and adds what our review of the January code found.

## How it was tested

| Suite | Command | Result |
|---|---|---|
| Static checks (syntax, sidebar/server wiring, menu handlers, Apps Script API typecheck, manifest scopes, XSS heuristics) | `npm run check` | 0 errors, 0 warnings |
| Static + runtime smoke + unit tests | `npm test` | 51 tests, 51 pass, 0 fail |
| Browser tests (headless Chromium) | `npm run test:ui` | 7 tests, 7 pass, 0 fail |

- **Runtime smoke tests** (`test/smoke.test.mjs`) load the server code in the gas-mock Apps Script runtime, build the menu in `AuthMode.NONE` and `FULL`, run `onInstall`, and run every menu item on a sample spreadsheet, alone and one after another.
- **Browser tests** (`test-ui/ui.test.mjs`) open the sidebar, Settings and Help in Chromium at 300 px with `google.script.run` wired to the server code, fill the forms and click every button.
- **Flow tests** (`test-ui/cleansheet-flows.test.mjs`): (1) a messy contact list (numbers and dates stored as text, ZIP codes, formulas, a blank row, a near-duplicate, markup in a name): analysis, trim whitespace through the confirmation card (formulas and ZIP codes intact), convert text to numbers and dates, cancel and then confirm duplicate removal, a rule limited to one column, a built-in template, saving and deleting a template whose name contains markup, undo from the History tab; (2) Settings saved in the dialog are followed by the sidebar; (3) the **Tools tab**: five tabs fit at 300 px, case preview (cell text shown as text) and apply with undo point, dates with an ambiguous value then a chosen order, numbers, find and replace with a bad pattern, split (the regular-expression field appears), merge, near duplicates (compare box, report sheet, scope follows the sheet the report opened), data quality, the undo list, "Undo last" and clearing the history.
- Screenshots of the sidebar states were reviewed for layout at the 300 px sidebar width.
- **Unit tests** (`test/cleansheet.test.mjs`, 18 tests, the Clean tab, menu and Settings) cover:
  - the menu in `AuthMode.NONE`, every item's handler, onInstall, and that Settings, Help and the sidebar render (evaluated templates, no literal `\n`);
  - the analysis of a messy contact list returned as plain data (`google.script.run` safe): duplicate, empty-row, whitespace, case-variant, number-as-text and date-as-text counts, column types including phone numbers and codes with leading zeros;
  - empty sheets, header-only sheets, headerless number tables, frozen header rows, and tables that start below row 1 or right of column A;
  - trim whitespace: leading/trailing/repeated/non-breaking/zero-width spaces, line breaks kept, whitespace-only cells cleared, header and formulas untouched, `'02134` keeps its zero, text that starts with `=` or `+` stays text, per-column options;
  - case conversion: Title Case with hyphens, apostrophes and accents, emails and links skipped (lowercase allowed for emails), Sentence case, UPPERCASE, camelCase, PascalCase, column filter;
  - numbers stored as text: grouping, currency, percentages, parentheses, decimal comma (de_DE), formats that keep the original look, fixed decimal places, ZIP codes kept as text with a note;
  - dates stored as text in the Tokyo and Los Angeles time zones: midnight in the spreadsheet time zone, times kept, day/month order, impossible dates and numbers left alone, real dates reformatted not converted, "keep the column's format";
  - phone numbers (10 and 11 digits, stored as numbers or text; international and short numbers left alone; `+1 (...)` stored as text) and email addresses, only in the right columns;
  - duplicates: loose matching by default, exact matching, chosen key columns, blank keys never matched, preview examples;
  - empty rows and columns, rows of spaces, rows with formulas kept, and the Remove Empty Rows menu item;
  - previews change nothing, create no backup or history, and report exactly what apply then does;
  - backups and undo: hidden backup sheet, cleaned sheet stays active, undo restores values, formulas, number formats and removed rows, nothing left to undo, backup count limit, restoring when the source sheet was deleted;
  - settings: defaults, validation messages, backups/history/confirmation turned off, preview example count;
  - menu quick actions: summary with examples, "No" changes nothing, selection scope, undo from the menu, nothing-to-change and empty-sheet messages;
  - templates: every built-in template runs on the messy data and keeps formulas, save/replace/list/delete, validation, templates saved by version 1.0;
  - formula cells and array-formula output are never written;
  - rule validation (empty, disabled, unknown types and options, missing columns, too many rules, sheet changed since the preview);
  - history entries in the spreadsheet time zone, capped below the 9 KB property limit with non-ASCII sheet names, Clear history.
- **Tools unit tests** (`test/cleansheet-tools.test.mjs`, 15 tests) cover:
  - scope (selection, sheet, every sheet; empty sheets skipped; CleanSheet's own hidden sheets never offered, refused when named; creating the undo sheet leaves the user on their sheet);
  - case: email and web-address rules, accents, header row, ZIP codes and formulas untouched, text-formatted cells, array-formula output left alone, previews write nothing and store no undo point;
  - dates in four time zones (UTC+14, UTC-8, UTC+5:30, UTC) as midnight in the spreadsheet time zone; day-first, month-first and "auto" with an ambiguous value reported; text output; real dates and formulas left alone; the date format set only on converted cells;
  - numbers: grouping, decimal comma, currency, percent (12.5% stays 12.5%), parentheses, rounding, leading-zero codes, phone numbers, ISO dates, `12-34`, `1.2.3` and words left alone, formatted-text output kept as text;
  - find and replace: every sheet, case, whole word, regular expressions, invalid and over-long patterns, a replacement starting with `=` stored as text, numbers kept numbers;
  - split (separator, space, regular expression, fixed widths; pieces `007`, `1/2`, `=1+1` stay text; the truncation warning and refusal to clear; formulas refused; undo) and merge (order, separators, blanks, dates, text, formulas refused, clearing only the source columns, undo restoring only those, invalid column lists);
  - undo: formulas restored as formulas, text restored as text, array-formula output never written, ids never reissued, only ten undo points kept, clearing asks first and can be declined; the newest change wins across the backup and snapshot stores, in the sidebar and the menu;
  - settings: confirmation on and off, declined confirmation stores nothing, backups off gives no undo point, an undo point that cannot be stored changes nothing, history entries for Tools changes, a held document lock;
  - near duplicates from the menu (default measure finds "Acme Ltd" and "Acme Limited"), the report refreshed in place, a sheet that is not the report left alone, cells written as text, the algorithms and the compare box scores, limits; data quality: each rule, formulas not judged, the report sheet protected the same way.

## What the owner's version had already fixed

The earlier review of the January code listed 29 bugs (numbered below). The owner's version fixed **5** of them (kept: their Settings dialog file, their time-zone helper, the in-place duplicate removal, the menu and manifest, the escaping) and left **24** in the legacy cleaning path (Clean tab, quick actions, analysis, templates, history, sidebar plumbing). Each was reproduced by running the owner's code in the mock. Line numbers are in the owner's files (`/home/user/gsheet/CleanSheet/`).

| # | Earlier bug | Owner's version |
|---|---|---|
| 1 | `getSheetInfo` returns `Date` objects; the sidebar gets `null` and crashes | Present: Code.gs:92 (`sampleData`) |
| 2 | Settings dialog missing | Fixed: `Settings.html` added (kept the idea, replaced by ours because it ignored four of its five settings, see #18) |
| 3 | `Session.getActiveUser().getTimeZone()` | Fixed: `userTimeZone_()` (spreadsheet time zone) |
| 4 | Whole range rewritten: zeros lost, array formulas broken | Partly fixed (formula cells keep their text, Code.gs:414-420); `'02134` still becomes 2134 (`setValues` at Code.gs:448, 531, 635), array output overwritten |
| 5 | Duplicate removal clears the sheet | Fixed: rows deleted in place (Code.gs:276-338) |
| 6 | Three definitions of a duplicate | Present: Code.gs:138 (analysis, exact), :294 (built-in), :316 (exact JSON) |
| 7 | `Date.parse` accepts "Version 2" and 1250.5 | Present: Code.gs:194, 598 (reproduced: "Version 2" became 2001-01-31) |
| 8 | Dates converted to text and re-parsed by Sheets | Present: Code.gs:598-617 |
| 9 | `parseFloat` numbers ("123 Main St" to 123) | Present: Code.gs:192, 620 (reproduced) |
| 10 | Any ten digits become a phone number | Present: Code.gs:580 (reproduced) |
| 11 | Any text with "@" lowercased | Present: Code.gs:592 |
| 12 | Title Case mangles emails, apostrophes, hyphens | Present in the Clean tab and Quick Clean (Code.gs:499-505, reproduced: `Bob@example.com`); the new Tools case tool handles emails |
| 13 | Sentence/camel/Pascal case wrong | Present: Code.gs:503-514 (reproduced: `hELLOWORLD`) |
| 14 | Empty rows: per-row deletes, space-only rows kept | Batching fixed (Code.gs:218-250, 684); space-only rows and rows whose formulas return "" (Code.gs:674) still wrong |
| 15 | Empty sheet analysed as 1 row | Present: Code.gs:69-100 (reproduced) |
| 16 | "Format issues" always 0; case variants not counted | Present: Code.gs:104-175 |
| 17 | Column types by `parseFloat`/`Date.parse`; header detection | Present: Code.gs:180-215 |
| 18 | Settings ignored (log, backup flag, confirm, sample size) | Present: Code.gs:887-906, 1115-1140 (reproduced: history written with logging off); `previewCleaning(enabledRules, 5)` Sidebar.html:1204 |
| 19 | History in one property; browser time zone | Present: Code.gs:887-906, Sidebar.html:1452 |
| 20 | Preview simulates only trim and case | Partly: honest "not previewed" for three rules (Code.gs:1017-1060), trim preview ignores its options |
| 21 | Quick actions: no warning, no way back | Partly: undo for trim/case/standardize; none for duplicates (Code.gs:831-843, reproduced), no confirmation |
| 22 | One property for all templates; timestamp ids | Present: Code.gs:918-924 (reproduced: two templates saved together got the same id) |
| 23 | `createMenu`, no `onInstall`, no manifest | Fixed: `createAddonMenu`, `onInstall`, manifest (time zone later changed to `Etc/UTC`) |
| 24 | Tabs use the global `event` | Present: Sidebar.html:913 (after "Apply template" the wrong element is highlighted) |
| 25 | Saved template click does nothing | Present: Sidebar.html:1368 |
| 26 | New rules have empty settings | Present: Sidebar.html:1018 (reproduced: a new Trim rule changes nothing) |
| 27 | Unescaped `innerHTML` | Fixed: `escapeHtml` everywhere (the XSS checker agrees) |
| 28 | Computed `google.script.run` name; generic `confirm()`; analysis not refreshed | Present: Sidebar.html:997 (the static checker's `RUN_TARGET_DYNAMIC`), :1282 |
| 29 | Fonts and icons from Google; messages vanish after 5 s | Present: Sidebar.html:8-9, 1465 |

All 24 were fixed by replacing the owner's legacy implementation of the cleaning path with the reviewed engine (`Engine.gs`, `Values.gs`, `Backups.gs`, `Templates.gs` and the matching parts of `Code.gs` and `Sidebar.html`), keeping the owner's function names and arguments (`getSheetInfo`, `previewCleaning`, `applyCleaningRules`, `removeDuplicates`, `trimWhitespace`, `convertCase`, `standardizeData`, `removeEmptyRowsColumns`, the quick actions, `getSettings`, `saveSettings`, templates and history), so the sidebar and menu keep working unchanged. The earlier report's fix descriptions apply to each row.

## Bugs found in the owner's new code (the Tools tab, `CleanOps.gs`, `DataOps.gs`, `Match.gs`)

All reproduced in the mock; all fixed and covered by `test/cleansheet-tools.test.mjs`.

| # | Owner's file:line | Symptom | Fix |
|---|---|---|---|
| N1 | CleanOps.gs:481 (`setValues(block.after)`) | A whole block was written back with one `setValues`: text codes (`'02134`) became numbers, and cells filled by an array formula (FILTER, QUERY, SPLIT...) were overwritten with their own result, breaking the formula | Only changed cells are written, in runs; text is kept as text; array-output cells are skipped and recorded so undo skips them too |
| N2 | DataOps.gs:213-221 (`dataOpsUndoSheet_`) | The first undoable change inserted the hidden undo sheet, which became the active sheet; every later action (and the history entries) used it | The previously active sheet is activated again |
| N3 | DataOps.gs:610 (`setValues(payload)`) | Undo wrote text back as numbers or formulas (`02134`, `=1+1`) and formulas as their result | Formulas are recorded as `{f: ...}`; strings that Sheets would reinterpret are written as text; text-formatted cells are written plainly; spilled cells are skipped |
| N4 | CleanOps.gs:92 | Dates built with `new Date(y, m, d, 12)` in the **script** time zone: a cell with 12:00 as time of day (so `=A2=DATE(2026,4,3)` is false) and, with a UTC manifest, the wrong day for spreadsheets 12 or more hours ahead of UTC | Midnight in the spreadsheet's time zone (`Utilities.parseDate`) |
| N5 | CleanOps.gs:202-250 (`cleanOpsParseNumber_`) | Any non-letter character was ignored: `555-123-4567` became 5551234567, `2024-06-15` became 20240615, `12-34` became 1234; `02134` lost its zero; a percentage was rounded after dividing (12.5% became 0.13); formatted text output was re-read as a number | Strict parser (digits, chosen separators, sign, currency, percent); leading-zero codes left alone with a note; percentages keep two more decimals; number format set on converted text; text output written as text |
| N6 | CleanOps.gs:818 | Split: text beyond "most columns to create" dropped silently, also when clearing the original; space splitting made empty pieces; pieces such as `007`, `1/2`, `=1+1` stored as numbers, dates or formulas; dates split as `Mon Jun 15 2026 00:00:00 GMT...`; clearing deleted formulas (undo could not restore them) | Warning in the preview, clearing refused when text would be lost or formulas exist, space means words, pieces written as text, dates shown as dates |
| N7 | CleanOps.gs:1043-1100 | Merge with "clear the sources" rewrote every column between the sources from values (losing their formulas, re-parsing text) and undo did the same; merged text could become numbers or formulas; invalid or repeated column numbers were not checked | Only the source columns are cleared (`clearContent`), undo restores one block per source column, text written as text, columns validated, clearing refused when sources hold formulas |
| N8 | Match.gs:364, 522 | The reports called `clear()` on any sheet named "Near Duplicates" or "Data Issues": a user's sheet of that name was erased without a word | A report written by CleanSheet (same title row) is refreshed; any other sheet is left alone and the report goes to "Near Duplicates (2)" |
| N9 | Match.gs:491 | "Should be a number but is not" never fired for words: stripping non-digits leaves `''`, and `Number('')` is 0 | Numeric-looking check; parentheses read as negative |
| N10 | CleanOps.gs:446-500 | The Tools tab ignored the Settings (confirmation, backups, history); when the undo point could not be stored it wrote anyway after the user had agreed to a prompt that said nothing about it; the undo counter was read and written without the document lock | Follows the settings; with backups on and no undo point possible, nothing is changed and the message says how to proceed; document lock around each change |
| N11 | CleanOps.gs:785 | Find and replace: the replacement text was typed into the sheet as typed (a replacement starting with `=` became a formula); no limit on a regular expression's length | Text kept as text; 200-character limit |
| N12 | DataOps.gs:59 | Integration issue, not a bug in their code alone: "every sheet" (and a named sheet) would include the hidden backup copies the ported Clean tab saves (names starting `CleanSheet backup`) | Those sheets are internal like `__CleanSheet_Undo`: never scanned, edited or accepted as a target |
| N13 | Match.gs, Code.gs:1230-1270 | Near duplicates compared only the first selected column without saying so; "every sheet" silently used only the first sheet; the near-duplicate and quality tools had no sidebar entry and `compareAlgorithms`, `clearUndoHistory` were reachable from nothing | Message names the column; an error for several sheets; tools in the sidebar with the compare box and "Clear undo history" |
| N14 | CleanOps.gs:280 | Two Title Case implementations gave different results for the same text ("o'neil") | The Tools tab uses the Clean tab's rules |

## Features: kept, ported, replaced

**Kept from the owner's version (all intact):** Tools tab with scope (selection, sheet, every sheet), preview, confirmation and undo for case, dates, numbers, find and replace, split, merge (`CleanOps.gs`, `DataOps.gs`); locale options (date order, decimal and grouping separators; ambiguous dates are reported, not guessed); email and web-address rules in the case tool; near-duplicate finder with four similarity measures and the Jaro-Winkler default of the menu; data-quality check; their menu items (Find Near Duplicates, Check Data Quality, Undo Last Clean) and the "Quick Clean" submenu; formula-preserving writes; the snapshot sheet `__CleanSheet_Undo`; `userTimeZone_`-style fallback to the script zone only when there is no active spreadsheet.

**Ported from our review:** the analysis with column types, the rule engine and previews, writing only changed cells, strict number/date/phone/email parsing, Help and Settings dialogs that are real, hidden backup copies with undo, saved templates (one property each, UUIDs), a history in the spreadsheet time zone, escaping and event delegation in the sidebar, no external fonts or icons, the document lock, the narrow manifest.

**Joined together:** one undo for both stores (`newestUndo_`): the menu **Undo Last Clean** and the **Undo last cleaning** button undo the newest change, whether it was made with a backup copy (Clean tab, quick actions) or with stored values (Tools tab). The Tools tab was added to the sidebar next to the Clean tab, with a Settings link, the History list and the Settings dialog shared by both.

**Replaced (owner's legacy implementations, same public names):** `getSheetInfo`/`analyzeDataQuality`/`analyzeColumnType`, `removeDuplicates` (including the `useBuiltIn` option, now removed: CleanSheet always uses its own matching so the analysis, the preview and the result agree), `trimWhitespace`, `convertCase`, `standardizeData`, `removeEmptyRowsColumns`, `applyCleaningRules`, `previewCleaning`, the quick actions, templates, logs, settings; helpers `cleanSheetTargetRange_`, `cleanSheetSaveUndo_`, `cleanSheetFormulaNote_`, `cleanSheetUndoNote_`, `deleteRowsBottomUp_`, `deleteColumnsRightToLeft_`, `logCleaningOperation`, `sanitizeCellValue_`, `sanitizeRowValues_`, `userTimeZone_` (their jobs are done by `openTarget_`, the backup undo, `toCellInput_` and the spreadsheet time zone). "About CleanSheet" became "Help" with real instructions. **Removed:** nothing the owner added was removed.

## Owner's checkers

Run on the final `src/` in a scratch layout with a copy of `/home/user/gsheet/tools`: wiring, smoke, ux, xss, honesty, callgraph, scopes, apisig, run, idtest, crud, formula, injection, undo, finance, logic, tz, locale, silent, stub, dead, blast. All report 0 findings. Where their harness could not exercise the code, this is a gap in `gasmock.js`, not in the add-on:

- `gasmock.js` has **no `Range.getNumberFormats`**, **no `Utilities.parseDate`**, and its `Utilities.formatDate` ignores the time zone argument (it formats in the process's zone). Against the unpatched mock `locale.js` reports 6 wrong (every Tools write fails on `getNumberFormats`) and `undo.js` reports "not exercised"; the same checkers on the owner's own code passed because their code did not read number formats. With `getNumberFormats` and `parseDate` added to the scratch copy of the mock, and the process time zone set to the mock's spreadsheet zone (`TZ=Africa/Lagos`), `locale.js` passes 11/11, `undo.js` restores the sheet exactly, and `formula.js` (21 transforms) and `blast.js` (14 transforms) report 0 problems. The unit tests here cover the same cases with a mock that has these methods and real time zones.
- `locale.js` compares dates with the process's local time zone, so it can only agree with a date at 12:00 local; our dates are midnight in the spreadsheet time zone, which is what Google Sheets needs for a date-only cell (a 12:00 time of day makes `=A2=DATE(2026,4,3)` false; see N4).
- `formula.js`, `blast.js` and `undo.js` report some functions "not callable" because their arguments differ from the owner's old signatures (`trimWhitespace({range, trimAll})`); the same behaviour is covered by `cleansheet.test.mjs` tests 4, 11, 12 and 16.
- `gasmock.js` does not re-point formulas when columns are inserted (real Sheets does); the merge and split tests only check that the formula cells survive.
- `dead.js` first reported `clearUndoHistory`, `compareAlgorithms` and `fuzzyTokens_` as unreachable (in the owner's version too). The first two are now in the sidebar (Tools > Undo history, Tools > Find near duplicates); `fuzzyTokens_` was unused and is removed.
- The scope checker accepts our two scopes; no restricted scope is requested.

## Known limitations

- Phone formatting covers North American numbers only; other numbers are left as typed and reported as "not recognized".
- Dates in words are read in English ("March", "Jun"); years must be between 1900 and 2200.
- CleanSheet expects a table whose first non-empty row holds the column names (or no header at all). Title rows above the header are not recognized; untick or tick **First row is a header** as needed.
- Cells next to formulas that can return several values (ARRAYFORMULA, FILTER, QUERY, SORT, UNIQUE, SPLIT, IMPORTRANGE...) are treated as array-formula output and never changed, even when the formula returns a single value.
- Hidden and filtered rows are included when removing duplicates and empty rows.
- Changing a cell's text removes links or mixed formatting inside that cell (only cells that actually change are written).
- Undo restores the sheet's values, formulas and formatting from the backup copy and replaces edits made to that sheet after the cleaning. Formulas in other sheets that pointed at removed rows are not re-pointed by undo.
- Backups are full copies of the sheet stored as hidden sheets; they count towards the spreadsheet's size limit. Turn them off or lower the number kept in Settings for very large sheets.
- Very large sheets with scattered changes take longer, because each run of adjacent changed cells is one write.
- Tools: regular expressions typed by the user run on the server; a pattern that backtracks badly on very long text can run until Apps Script's time limit (patterns are capped at 200 characters). The near-duplicate search compares every row with every other and is capped at 2,000 filled rows.
- Tools undo restores values, formulas and text, not number formats, notes or validation rules; dates converted by the date tool keep the format that was set on them after an undo.
- The first change from the Tools tab creates the hidden sheet `__CleanSheet_Undo` (a copy of the values it replaced); delete it from the sheet list when you no longer need undo.

## Manual checklist for real Google Sheets

1. Install the test deployment, open a new spreadsheet, and check **Extensions > CleanSheet** shows all menu items (Open Data Cleaner, Quick Clean, Find Near Duplicates, Check Data Quality, Undo Last Clean, Settings, Help) before authorizing, and that the authorization asks for two scopes only.
2. Paste a messy list: names with extra spaces and mixed case, emails with capitals, phone numbers in several formats, a date column with some dates typed as text (`'2024-02-03`), an amount column with some numbers typed as text (`'1,250.50`), ZIP codes formatted as plain text (`02134`), a formula column (`=E2*2`), a blank row and a near-duplicate row. Add a column with `=ARRAYFORMULA(UPPER(A2:A20))`.
3. Open the sidebar: the issue counts and column types match the data; **Zip** shows as "Codes (leading zeros)". Count whitespace-dirty cells independently (`=SUMPRODUCT(--(TRIM(A1:D5)<>A1:D5))`) and compare with **Trim whitespace** (`LIVE_TEST_FINDINGS.md`: the earlier live test matched exactly, 13 of 13 cells).
4. **Trim whitespace**: the card shows examples; after Apply the spaces are gone, formulas (including any in cells outside the selection, as in the earlier live test of a SUMPRODUCT column) are still formulas, ZIP codes keep their zeros and the ARRAYFORMULA column still spills.
5. **Convert text to numbers & dates**: amounts become right-aligned numbers that the formula column adds up; text dates are real dates (check `=ISNUMBER(D2)` and `=D2=DATE(2024,2,3)`) in the spreadsheet time zone, with no time of day.
6. **Remove duplicate rows**, then **History > Undo last cleaning**: the removed row is back with its formatting; **View > Hidden sheets** no longer lists that backup.
7. Select a few name cells only and run **Quick Clean > Fix Case**: only the selection changes (earlier live finding: Quick Clean once ignored the selection); the dialog names the range; answer **No** once to confirm nothing changes; then **Undo Last Clean**.
8. **Tools > Change case** on the whole sheet: the preview lists emails as lower-cased and links as left alone; apply; **Undo Last Clean** puts the values back; ZIP codes are still text, the formulas are still formulas and the array formula still spills.
9. **Tools > Dates**: with `03/04/2024` in the column, "Detect" leaves it and reports it; day first gives 3 April, month first 4 March; real date cells display in the chosen format. Change the spreadsheet time zone (File > Settings) to one far from UTC (for example Pacific/Auckland) and repeat: the day must not shift. Check the pattern `dd/MM/yyyy` displays correctly as a number format (the code uses the same pattern for `Utilities.formatDate` and `setNumberFormat`).
10. **Tools > Numbers** with a German-style column (`1.234,56`, decimal comma, grouping point): values become 1234.56; phone numbers and ISO dates are left alone.
11. **Tools > Find and replace** across all sheets with a replacement starting with `=`: it is stored as text.
12. **Tools > Split / Merge** on a column with `007-1/2` pieces and a column with formulas: pieces stay text; clearing a formula column is refused; undo after each.
13. **Find Near Duplicates** with a column highlighted (menu and Tools): "Acme Ltd" and "Acme Limited" are listed on **Near Duplicates**; create your own sheet named "Data Issues" first and run **Check Data Quality**: yours is untouched and the report goes to "Data Issues (2)".
14. In **Settings**, turn off backups and confirmations: Tools and quick fixes apply directly; the History tab says no undo is available. Turn them on again and confirm that a very large range (over about 1.2 million characters of values) refuses with a message instead of changing data.
15. Open the sidebar in two browser tabs and apply different Tools changes at once: one waits or reports "Another CleanSheet change is running".
