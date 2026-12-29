# FinOverzicht

FinOverzicht is a small personal-finance overview that runs entirely in your browser. It has no server, accounts, bank connections, analytics, telemetry, or external service calls. It does not connect to a bank; you select an export file yourself.

## Start the app

Open `index.html` in a modern browser. For folder access, use a secure browser context such as `localhost` or HTTPS; support varies by browser. The app itself uses only local files and continues to work without an internet connection after it has loaded.

## Import and data storage

- Select a CSV or JSON transaction file to open a column-mapping step. Known column names are suggested automatically; unknown columns default to **Ignore this column**. Map the required Date and Amount fields; Description is optional and may be left unmapped or blank (as are other optional fields such as category, source account, destination account number/name, and transfer marker). Preview the mapped rows, then explicitly choose **Import transactions** to add them. You can return to mapping from the preview to correct a choice. Transaction CSV downloads use semicolons; imports continue to detect comma, semicolon, and tab separators. Quoted fields are supported, and common Dutch headers such as `datum`, `omschrijving`, and `bedrag` are recognized.
- Optional columns include `subcategory`, `accountNumber` / `IBAN`, `destinationAccountNumber`, `destinationAccountName` (also recognizes the older `transferTo` header), and `transfer`. Source account numbers are retained and resolve to friendly names when configured. Destination number and name are separate: a known destination number can identify an internal transfer, while only the imported destination name is shown in transaction rows.
- Imported category and subcategory values are matched against the app's saved category list. Unknown or missing categories become **Uncategorized**; unknown subcategories are left blank. Transaction imports never add categories to the master list.
- JSON transaction arrays and FinOverzicht backup files containing a `transactions` array are supported. Transaction imports do not change the saved category master. Dates can be `YYYY-MM-DD` or day-first `DD/MM/YYYY` / `DD-MM-YYYY`; amounts may use a decimal point or comma, with leading or trailing negative signs. Positive amounts count as income and negative amounts as spending.
- Review valid rows and any row-specific issues before adding transactions. Unsupported formats and invalid data are reported; malformed rows are not added.
- Categories can have subcategories, such as `Hobbies` > `Me` and `Wife`. The category overview combines spending under the parent and shows each subcategory separately; filtering a parent includes all its subcategories.
- **Yearly overview** shows a selectable year (latest year with transactions or starting balances by default) as a January–December category/subcategory matrix with annual totals. Income and spending are separate positive amounts; marked internal transfers are excluded from income, spending, and category totals, but their effects are included in current balances. The local SVG pie chart shows whole-year spending by top-level category, immediately shows each slice's category on hover, and drills into a category's subcategory spending when selected.
- **Starting balances** can be entered for each own bank account for the selected year in **Yearly overview**. They are stored in each account's `startingBalances` object, keyed by four-digit year, in `accounts.json` and JSON backups. The yearly current balance and per-account balances include these opening amounts, non-transfer income minus spending, and internal transfer effects. A transfer to an own bank account never counts as spending. When both statements contain mirrored rows (same date, reversed accounts, and equal/opposite amounts), only the negative row is counted.
- Add bank account numbers and friendly names under **Bank accounts**. Unknown imported account numbers are retained and initially shown with a masked default name, which you can replace with a friendly name.
- If an imported destination account number exactly matches an account in saved `accounts.json` (ignoring spaces and letter case), the row is automatically marked as an internal transfer. Unknown destination numbers keep their imported name but do not trigger automatic transfer marking. Explicit transfer markers are retained. Destination numbers are stored for matching and rules, but the transaction UI displays only the imported destination name. Transfers remain editable and excluded from income, spending, and category totals; in the yearly overview, their effects are included in account and current balances.
- Configure ordered rules in the separate **Category rules** view. The first matching exact destination-account-number rule, case-insensitive destination-name-contains rule (with rule text trimmed), description-contains rule, or imported-category-contains rule overrides the imported category. Destination-name matching uses the imported name field, not the destination account number. Otherwise, the saved-category match and Uncategorized fallback apply. Rules apply automatically to future imports; use **Apply rules to Uncategorized transactions** to run them on existing Uncategorized transactions. Transactions that already have a category and internal transfers are left unchanged. Reorder rules by dragging or with the keyboard-accessible move buttons.
- Imported source files are read-only to the app. Changes remain in the current page until you explicitly save or download them.
- Where supported, choose a data folder and explicitly save `transactions.csv`, `categories.json`, `accounts.json`, and `rules.json` inside its `FinOverzicht` subfolder. Older folders without `rules.json` load with no rules. This keeps normalized files separate from source exports in the selected folder. On a later visit, choose that folder again to load those files. The browser does not silently write to disk.
- If folder access is unavailable, use **Download transactions CSV** and **Download backup JSON**, then keep the downloaded files in your chosen folder. The JSON backup includes the category hierarchy, named accounts, ordered rules, and transactions with separate source/destination identities.

All calculations and edits happen locally in the page. No persistence is automatic: save to a selected folder or download a backup before closing if you want to keep changes. Summary amounts are not currency-converted and assume all imported transactions use the same currency.

## Tests

The data core has no dependencies. With Node.js installed, run:

```text
node --test tests/finance-core.test.js
```
