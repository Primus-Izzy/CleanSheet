# CleanSheet

**Clean and standardize messy data in Google Sheets: duplicates, extra spaces, inconsistent capitalization, phone numbers, and numbers or dates stored as text, with a preview and one-click undo.**

**Author:** [Isreal Oyarinde](https://github.com/Primus-Izzy)
Repository: <https://github.com/Primus-Izzy/CleanSheet> · Website: <https://primus-izzy.github.io/CleanSheet/>

## Features

- **Analysis**: counts duplicate rows, empty rows, cells with extra spaces, text with inconsistent capitalization ("Sales", "sales", "SALES"), numbers and dates stored as text, empty columns and blank cells, and shows what each column contains (numbers, dates, phone numbers, email addresses, codes with leading zeros, text...).
- **Trim whitespace**: removes spaces at the start and end of text, repeated spaces and invisible characters (non-breaking and zero-width spaces). Line breaks inside a cell are kept.
- **Remove duplicate rows**: keeps the first row of each group. By default it ignores capitalization and extra spaces, and the text "980" matches the number 980. Compare all columns or only the ones you pick (for example just Email). Rows with nothing in the compared columns are never treated as duplicates.
- **Convert case**: UPPERCASE, lowercase, Title Case ("mary-jane o'neil" → "Mary-Jane O'Neil", accented letters included), Sentence case, camelCase and PascalCase. Email addresses and links are left as they are.
- **Standardize data**:
  - phone numbers: 10-digit North American numbers become `(555) 123-4567`, 11-digit numbers starting with 1 become `+1 (555) 123-4567`;
  - email addresses: trimmed and lowercased;
  - numbers stored as text (`1,250.50`, `$980`, `(45.10)`, `12.5%`, `1.234,56` with a decimal comma) become real numbers that add up, formatted to look the same; optional fixed decimal places;
  - dates stored as text (`2024-02-03`, `6/15/2024`, `15.06.2024`, `March 8, 2024`, `15 Jun 2024`, with or without a time) become real dates in the spreadsheet's time zone, in the column's date format or one you choose.
  With all columns selected, only columns that look like phone numbers, numbers or dates are changed; pick columns to choose exactly where.
- **Remove empty rows and columns** inside your data.
- **Tools tab** (works on the cells you selected, the whole sheet or every sheet in the file; every tool has a preview that changes nothing):
  - **Change case**: UPPER, lower, Title or Sentence case; email addresses are lower-cased and web addresses left alone;
  - **Standardise dates and numbers by locale**: you say how your data is written (day or month first, decimal point or comma, digit grouping); a date that could be read two ways is left alone and reported, never guessed. Phone numbers, ISO-style dates and codes with leading zeros are not mistaken for numbers;
  - **Find and replace** across the selection, the sheet or all sheets (match case, whole words, regular expressions);
  - **Split a column** (separator, regular expression or fixed widths) and **merge columns**, inserting new columns beside the originals;
  - **Find near duplicates** ("Acme Ltd" and "Acme Limited", with four similarity measures and a box to try two values) and **Check data quality** (an email with no @, an impossible date, a negative quantity, an invisible space), each written to a sheet of its own without changing your data;
  - **Undo history** for everything done from this tab.
- **Rules and templates**: combine several rules that run in order, preview them, and save them as a template in the spreadsheet. Four built-in templates: Basic Data Cleanup, Text Standardization, Contact List Cleanup and Financial Data Cleanup.
- **Safe by design**:
  - you see how many cells will change, with examples, before anything is applied;
  - formulas, cells filled by array formulas and the header row are never changed;
  - only the cells that change are written, and text stays text (a ZIP code like `02134` keeps its zero);
  - a hidden backup copy of the sheet is saved before each change from the Clean tab or the menu, and the values a Tools change replaces are stored too, so **Undo** puts them back. If an undo point cannot be saved, nothing is changed.
- **Menu**: **Quick Clean** (remove duplicates, trim whitespace, fix case or remove empty rows, after a summary of what will change; trim and case work on the selected cells when you select more than one cell), **Find Near Duplicates**, **Check Data Quality** and **Undo Last Clean**.
- **History** of recent changes, and **Settings** for backups, confirmations, history and preview size.

## Install

**Google Workspace Marketplace:** coming soon.

### Try it from source

**(a) Without any tools**

1. Create a new Google Sheets spreadsheet.
2. Open **Extensions > Apps Script**.
3. In **Project Settings** (gear icon), tick **Show "appsscript.json" manifest file in editor**.
4. For every file in [`src/`](src/), create a file with the same name in the editor and paste its contents:
   - script files (**+ > Script**, enter the name without `.gs`): `Code`, `Engine`, `Values`, `Backups`, `Templates`, `CleanOps`, `DataOps`, `Match`;
   - HTML files (**+ > HTML**, enter the name without `.html`): `Sidebar`, `Settings`, `Help`, `Styles`;
   - `appsscript.json`: replace the existing content.
5. Save, then reload the spreadsheet. The menu appears under **Extensions** (as **CleanSheet** once installed as an add-on; a script added this way may show it under the project's name).
6. The first time you use a menu item, Google asks you to authorize the script.

**(b) With [clasp](https://github.com/google/clasp)** (Node.js 20 or later)

1. Turn on the Apps Script API at <https://script.google.com/home/usersettings>.
2. In this folder run:
   ```bash
   npm install
   npm run deploy -- login
   npm run deploy -- setup
   npm run deploy -- push
   ```
3. Open the project (`npm run deploy -- open`, or <https://script.google.com>) and choose **Deploy > Test deployments > Install**, then open a spreadsheet and use **Extensions > CleanSheet**.

## Usage

1. Open the sheet you want to clean and choose **Extensions > CleanSheet > Open Data Cleaner**.
2. The **Analyze** tab shows the issues it found and what each column contains. Check **First row is a header**: when ticked, the first row is never changed or removed.
3. Click a **quick fix** (remove duplicate rows, trim whitespace, fix case, remove empty rows and columns, convert text to numbers and dates). A card shows how many cells will change, with before/after examples. Click **Apply** or **Cancel**.
4. For more control, open the **Clean** tab:
   - **Add rule**, choose its type and options, and optionally the columns it applies to (**Columns: all** opens the list);
   - add more rules: they run from top to bottom;
   - **Preview changes** shows the examples for each rule; **Apply rules** asks once more and then cleans the sheet.
5. The **Tools** tab: choose the cells to work on (selection, active sheet or every sheet), pick a tool, set its options and click **Preview**; **Apply** asks once more before it overwrites anything. **Find near duplicates** and **Check data quality** write a report sheet (Near Duplicates, Data Issues) and change nothing; a sheet with that name that is not CleanSheet's own report is never replaced.
6. The **Templates** tab loads a built-in template or one you saved, and saves the current rules under a name.
7. The **History** tab lists recent changes. **Undo last cleaning** undoes the newest change, whichever tab it came from: a Clean tab or menu change is restored from the hidden backup copy of the sheet (edits made to that sheet after the cleaning are replaced), a Tools change by writing back the values it replaced (number formats, notes and validation rules are not part of that). **Delete backups** removes the hidden backup sheets.
8. From the menu, **Quick Clean** runs a single fix, **Find Near Duplicates** and **Check Data Quality** write their reports, **Undo Last Clean** undoes the last change, **Settings** turns backups (and how many to keep), confirmations and history on or off, and **Help** explains every tool.

Dates use the spreadsheet's time zone (**File > Settings**); the Clean tab follows the spreadsheet's locale for number and date conventions, and the Tools tab asks you.

## Permissions

| Scope | Why |
|---|---|
| `https://www.googleapis.com/auth/script.container.ui` | Show the CleanSheet menu, sidebar, dialogs and messages inside Google Sheets. |
| `https://www.googleapis.com/auth/spreadsheets.currentonly` | Read and clean the data in the spreadsheet where you use the add-on, and keep its backup copies there. No other files. |

## Privacy

CleanSheet works only with the spreadsheet you use it in. Settings, saved templates, the history of changes and backup copies are stored in that spreadsheet (backups as hidden sheets named "CleanSheet backup…", Tools undo points in a hidden sheet named "__CleanSheet_Undo" (it holds a copy of the values a change replaced), the rest as document properties). The add-on calls no external services, sends no data outside your Google account and its sidebar loads no third-party resources.

## Development

```bash
npm install
npm test          # static checks, runtime smoke tests and unit tests (node:test)
npm run test:ui   # renders the sidebar and dialogs in headless Chromium and clicks through them
npm run check     # readable static-check report
```

`npm run test:ui` needs Chromium for Playwright: `npx playwright install chromium`.

Layout:

- `src/` - the add-on: `Code.gs` (menu, dialogs, settings and the functions the sidebar calls), `Engine.gs` (reads the sheet, runs the rules, writes only changed cells), `Values.gs` (text, number, date and phone helpers), `Backups.gs` (backups, undo, history), `Templates.gs`, `CleanOps.gs` (the Tools tab: case, dates, numbers, find and replace, split, merge), `DataOps.gs` (scope, preview and undo snapshots for the Tools tab), `Match.gs` (near duplicates and data quality), the HTML files (`Sidebar`, `Settings`, `Help`, shared `Styles`) and `appsscript.json`.
- `test/` - static, smoke and unit tests (`cleansheet.test.mjs` for the Clean tab and menu, `cleansheet-tools.test.mjs` for the Tools tab), run against an in-memory Apps Script mock with messy example data.
- `test-ui/` - browser tests, including full analyze/clean/template/undo and Tools tab flows (`cleansheet-flows.test.mjs`).
- `tools/` - the Apps Script mock (`gas-mock`), the static checker, the browser harness and the clasp deploy helper.
- `specs/` - the original design documents. They describe a much larger long-term vision; this README describes what the add-on does today.

See [TESTING.md](TESTING.md) for the test report and [CHANGELOG.md](CHANGELOG.md) for changes.

## Contributing

Issues and pull requests are welcome on GitHub: <https://github.com/Primus-Izzy/CleanSheet/issues>. Please run `npm test` and `npm run test:ui` before opening a pull request.

## License

MIT - see [LICENSE](LICENSE).
