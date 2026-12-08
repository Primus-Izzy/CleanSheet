# CleanSheet

**Author:** [Isreal Oyarinde](https://github.com/Primus-Izzy)

## 1. Summary

CleanSheet is a Google Sheets add-on designed to help users quickly clean and standardize their data. It provides a suite of tools to find and remove duplicate rows, trim unnecessary spaces, change text case, and perform other common data cleaning tasks. This add-on is essential for anyone who works with messy datasets and needs to ensure data quality and consistency.

## 2. Core Features

*   **Duplicate Remover:**
    *   Find and remove duplicate rows based on all columns or selected columns.
*   **Whitespace Trimmer:**
    *   Remove leading, trailing, and excessive internal spaces from cells.
*   **Case Converter:**
    *   Change text to uppercase, lowercase, title case, or sentence case.
*   **Data Standardization:**
    *   Standardize data formats (e.g., dates, numbers).
*   **Empty Row/Column Remover:**
    *   Identify and remove entirely empty rows or columns.

*   **Near-Duplicate Finder:**
    *   Finds rows that are nearly, but not exactly, the same — "Acme Ltd" and
        "Acme Limited" survive an ordinary dedupe and go on being counted as two
        customers. Compares one column using four similarity metrics and writes
        the pairs to a sheet for review. It never deletes: which of two
        near-identical rows to keep is a judgement about the data.
*   **Data Quality Check:**
    *   Reports what cleaning cannot fix — an address with no @, a date that
        never existed, a negative quantity, an invisible space that survives
        every trim and still breaks lookups. Writes each one with its cell
        reference and the reason, and changes nothing.

## 3. Technical Stack

*   **Backend:** Google Apps Script, leveraging `SpreadsheetApp` methods like `removeDuplicates()` and custom functions for other cleaning tasks.
*   **Frontend:** A sidebar built with HTML Service for selecting cleaning options and previewing changes.
*   **Data Storage:** The add-on does not store any user data. All operations are performed directly on the Google Sheet.

## 4. Implementation Roadmap

### Phase 1: Core Cleaning Functions (MVP)
*   Implement the core functionality of duplicate removal, whitespace trimming, and case conversion.
*   Create a simple sidebar UI for selecting cleaning options.

### Phase 2: Data Standardization
*   Add features for standardizing data formats.

### Phase 3: Empty Row/Column Remover
*   Implement the empty row/column remover.

### Phase 4: Custom Cleaning Rules
*   Allow users to define and save their own custom cleaning rules.

## 5. Market and Competition

*   **Target Audience:** Data analysts, business users, and anyone who works with data in Google Sheets.
*   **Key Competitors:** Some features are available in larger tool suites like Ablebits Power Tools. Google Sheets has some built-in cleaning features, but CleanSheet provides a more comprehensive and automated solution.
*   **Competitive Advantage:**
    *   **Simplicity:** Easy to use, with a simple and intuitive interface.
    *   **Comprehensive:** Provides a wide range of data cleaning tools in one place.
    *   **Cost-Effective:** A free alternative to paid data cleaning tools.

## 6. Go-To-Market Strategy

*   **Positioning:** "Clean your data, effortlessly."
*   **Distribution:** Publish on the Google Workspace Marketplace.
*   **Content:** Create tutorials on data cleaning best practices and how CleanSheet can improve data quality.

## 7. Technical Feasibility and Quotas

*   The application is technically feasible using Google Apps Script.
*   **Quotas to consider:**
    *   **Script runtime:** Processing very large datasets could be slow.
*   **Important Considerations:**
    *   The add-on will need to handle a variety of data types and formats.
    *   The user interface should be designed to be as clear and simple as possible.
