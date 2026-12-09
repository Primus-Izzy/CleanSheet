# Publishing CleanSheet on the Google Workspace Marketplace

This guide takes CleanSheet from this repository to a public listing on the
[Google Workspace Marketplace](https://workspace.google.com/marketplace). Steps 1 to 3 are done once
per Google account; the rest once per add-on. Google's reference:
[Publish an add-on](https://developers.google.com/workspace/add-ons/how-tos/publish-add-on-overview),
[Configure the Marketplace SDK](https://developers.google.com/workspace/marketplace/enable-configure-sdk),
[Create a store listing](https://developers.google.com/workspace/marketplace/create-listing).

**OAuth verification needed:** yes, sensitive-scope verification (free; Google asks for a demo video and it typically takes up to about 10 days).
Check the classification Google shows for each scope on the consent screen's Data Access page; it is authoritative.

## 1. Prepare your computer (once)

1. Install [Node.js](https://nodejs.org) 22 or later and [Git](https://git-scm.com).
2. Turn on the Apps Script API for your Google account: <https://script.google.com/home/usersettings>.
3. In this folder: `npm install`, then `npm run deploy -- login` (opens a browser to sign in).

## 2. Website and domain (once for all add-ons)

The listing needs a homepage, privacy policy, terms of service and support URL. They are already
written for CleanSheet and served by GitHub Pages:

| Page | URL |
|---|---|
| Homepage | https://primus-izzy.github.io/CleanSheet/ |
| Privacy policy | https://primus-izzy.github.io/CleanSheet/privacy.html |
| Terms of service | https://primus-izzy.github.io/CleanSheet/terms.html |
| Support | https://github.com/Primus-Izzy/CleanSheet/issues |

They are published from the `Primus-Izzy.github.io` repository (Settings > Pages > Deploy from
branch `main`, folder `/`). For the OAuth consent screen, Google must see that you own the domain:
in [Google Search Console](https://search.google.com/search-console) add the URL-prefix property
`https://primus-izzy.github.io/`, choose *HTML file* verification, and put the downloaded file in `publish/site-extra/` of
the GSheet-Addons repository (the website is rebuilt from that repository each time it is published,
so a file committed straight to `Primus-Izzy.github.io` would be removed). Once the website has been
published again with the file, press Verify. One verification covers all add-ons.

## 3. Create the Apps Script project

```bash
npm run deploy -- setup
npm run deploy -- push
```

`setup` creates a standalone Apps Script project called "CleanSheet" and writes `.clasp.json`
(keep it; it is ignored by git). To try the add-on before publishing: `npm run deploy -- open`, then
in the Apps Script editor **Deploy > Test deployments > Install**, open any spreadsheet and use
**Extensions > CleanSheet**.

## 4. Google Cloud project

1. In the [Google Cloud console](https://console.cloud.google.com/projectcreate) create a project
   named `cleansheet`. Note its **project number** (Dashboard).
   Publishing needs this *standard* project; the default one Apps Script creates cannot be used.
2. In the Apps Script editor: **Project Settings > Google Cloud Platform (GCP) Project > Change
   project**, paste the project number, and confirm.

## 5. OAuth consent screen (Google Auth Platform)

In the Cloud console open **Google Auth Platform** (formerly *OAuth consent screen*):

- **Branding**: App name `CleanSheet` (50 characters max, must not contain "Google"); user support
  email; app logo `docs/assets/logo-120.png`; app homepage, privacy policy and terms links from the
  table above; authorized domain `primus-izzy.github.io`; developer contact email.
- **Audience**: User type **External**, then **Publish app** so the status is *In production* (an app
  left in *Testing* or set to *Internal* is a common rejection reason).
- **Data access**: add exactly these scopes (the same list as `src/appsscript.json`):

| Scope | What users see | Justification to paste |
|---|---|---|
| `https://www.googleapis.com/auth/spreadsheets.currentonly` | View and manage the spreadsheet you use the add-on in | Reads and cleans the data in the spreadsheet where the add-on is used and stores its backup copies there. No other files are accessed. |
| `https://www.googleapis.com/auth/script.container.ui` | Display and run third-party web content in prompts and sidebars inside Google applications | Shows the CleanSheet menu, sidebar, dialogs and messages inside Google Sheets. |

- **Verification**: submit the app for verification. Record a short screen video (unlisted YouTube
  link) that shows installing CleanSheet, the consent screen with the scopes above, and each feature
  that uses them.
  You can configure the Marketplace listing while verification is pending, but cannot publish until
  it is approved.

## 6. Google Workspace Marketplace SDK

1. **APIs & Services > Library**: enable **Google Workspace Marketplace SDK**.
2. Create a version to publish:
   ```bash
   npm run deploy -- release "CleanSheet 1.1.0"
   ```
   It prints the **Script ID** and **version number**.
3. Marketplace SDK > **App Configuration**:
   - App visibility: **Public**. This choice is permanent.
   - Installation settings: Individual + Admin install.
   - App integration: **Google Workspace add-on > Editor add-on > Sheets add-on**: enter the Script
     ID and the version number.
   - OAuth scopes: the same scopes as in step 5.
   - Developer information: name, website `https://primus-izzy.github.io/CleanSheet/`, email.
4. Marketplace SDK > **Store Listing**:

| Field | Value |
|---|---|
| App name | CleanSheet |
| Short description (200 characters max) | Remove duplicates, trim spaces, fix capitalization, convert text to numbers and dates, split and merge columns and find near duplicates. Preview every change and undo it. |
| Detailed description | the `description` text in `marketplace.json` (copy below) |
| Category | Utilities |
| Application icon 128x128 | `docs/assets/icon-128.png` |
| Application icon 32x32 | `docs/assets/icon-32.png` |
| Card banner 220x140 | `docs/assets/banner-220x140.png` |
| Screenshots (1280x800) | `docs/assets/screenshot-1.png`; add real screenshots from your own spreadsheets too |
| Terms of service URL | https://primus-izzy.github.io/CleanSheet/terms.html |
| Privacy policy URL | https://primus-izzy.github.io/CleanSheet/privacy.html |
| Support URL | https://github.com/Primus-Izzy/CleanSheet/issues |

Detailed description to paste:

```text
CleanSheet finds and fixes the problems that make imported and hand-typed data hard to use. Open it on any sheet and it counts duplicate rows, empty rows, extra spaces, inconsistent capitalization and numbers or dates stored as text, and shows what each column contains.

Fix issues with one click or combine rules that run in order: trim whitespace, remove duplicate rows (ignoring capitalization and extra spaces, on all columns or the ones you pick), convert case (Title Case handles names like Mary-Jane O'Neil), standardize North American phone numbers and email addresses, turn numbers and dates stored as text into real numbers and dates, and remove empty rows and columns.

The Tools tab works on your selection, the active sheet or every sheet: change case, standardise dates and numbers for the way your data is written (day or month first, decimal point or comma; a date that could be read two ways is left alone and reported), find and replace with regular expressions, split a column into several, merge columns, find near duplicates such as "Acme Ltd" and "Acme Limited", and check data quality (an email with no @, an impossible date, a negative quantity).

Every change is shown first: how many cells will change, with before and after examples. Formulas, cells filled by array formulas and the header row are never changed, only the cells that change are written, and text stays text, so ZIP codes keep their leading zeros. Dates are created in the spreadsheet's time zone.

Before each change CleanSheet saves a hidden backup copy of the sheet or the values it replaces, so Undo puts everything back; if that cannot be saved, nothing is changed. Save your own rules as templates, start from four built-in templates, and review recent changes in the history. Everything stays in your spreadsheet: CleanSheet only accesses the file you use it in and sends nothing outside your Google account.

Features:
- Analysis of duplicates, empty rows, extra spaces, inconsistent capitalization and numbers or dates stored as text
- Trim leading, trailing, repeated and invisible spaces
- Remove duplicate rows by all or chosen columns, ignoring case and extra spaces
- Title Case, Sentence case, UPPERCASE, lowercase, camelCase and PascalCase that leave emails and links alone
- Format North American phone numbers and lowercase email addresses
- Turn numbers and dates stored as text into real values in the spreadsheet's time zone
- Tools tab: dates and numbers by locale, find and replace, split and merge columns across the selection, a sheet or all sheets
- Find near duplicates and check data quality, written to report sheets without changing your data
- Preview with before and after examples before anything changes
- Formulas, array-formula results, header rows and leading zeros are always preserved
- Automatic backup and one-click undo for every change; nothing is changed if an undo point cannot be saved
- Reusable rule templates, history and quick actions in the menu

How to use:
1. Open the sheet to clean and choose Extensions > CleanSheet > Open Data Cleaner.
2. Review the issues and column types in the Analyze tab and check whether the first row is a header.
3. Click a quick fix, check the preview card and click Apply.
4. For more control, add rules in the Clean tab, or use the Tools tab to work on a selection or every sheet, then preview and apply.
5. Use Find Near Duplicates and Check Data Quality (Tools tab or menu) to list problems on a report sheet.
6. Undo the last change from the History tab or Extensions > CleanSheet > Undo Last Clean.
7. Save your rules as a template to reuse them, and adjust backups and confirmations in Settings.

CleanSheet is free and open source: https://github.com/Primus-Izzy/CleanSheet
```

5. Press **Publish**. Google reviews the listing (and the OAuth verification if needed) and emails
   you the result.

## 7. Releasing updates

```bash
npm test && npm run test:ui
npm run deploy -- release "What changed"
```

Then change the version number on the Marketplace SDK **App Configuration** page and save. Do not
create a new *deployment* for updates; editor add-ons are published by version number.
