"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const FinanceCore = require("../finance-core.js");

test("parses quoted CSV fields and European decimal amounts", () => {
  const result = FinanceCore.parseImport(
    'Datum;Omschrijving;Bedrag;Categorie\r\n31/12/2026;"Koffie; met melk";-12,50;Food\r\n',
    "statement.csv",
  );
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.transactions, [
    {
      date: "2026-12-31",
      description: "Koffie; met melk",
      amount: -12.5,
      category: "Food",
      importedCategory: "Food",
      subcategory: "",
      accountNumber: "",
      destinationAccountNumber: "",
      destinationAccountName: "",
      transfer: false,
    },
  ]);
});

test("imports Excel worksheet rows with automatic column mapping", () => {
  const rows = [
    ["Datum", "Omschrijving", "Bedrag", "Categorie"],
    [new Date(Date.UTC(2026, 4, 1)), "Groceries", -25.5, "Food"],
    ["02/05/2026", "Salary", "1.234,50", "Income"],
  ];
  const inspection = FinanceCore.inspectImport(rows, "statement.xls");
  assert.equal(inspection.format, "xls");
  assert.deepEqual(inspection.suggestedMapping, ["date", "description", "amount", "category"]);

  const result = FinanceCore.parseImport(rows, "statement.xls");
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.transactions.map(({ date, description, amount }) => ({ date, description, amount })), [
    { date: "2026-05-01", description: "Groceries", amount: -25.5 },
    { date: "2026-05-02", description: "Salary", amount: 1234.5 },
  ]);
});

test("maps custom Excel columns and retains worksheet row numbers", () => {
  const rows = [
    ["Booking", "Counterparty", "Value"],
    ["2026-05-01", "Transfer", -25],
    ["invalid", "Invalid", -4],
  ];
  const inspection = FinanceCore.inspectImport(rows, "bank.xlsx");
  assert.equal(inspection.format, "xlsx");

  const result = FinanceCore.parseImport(rows, "bank.xlsx", ["date", "description", "amount"]);
  assert.equal(result.transactions.length, 1);
  assert.equal(result.transactions[0].description, "Transfer");
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].line, 3);
});

test("imports XLS and XLSX workbook bytes", () => {
  const XLSX = require("../vendor/xlsx.full.min.js");
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ["date", "description", "amount"],
    [new Date(Date.UTC(2026, 4, 1)), "Groceries", -25.5],
  ]), "Transactions");

  for (const bookType of ["xls", "xlsx"]) {
    const bytes = new Uint8Array(XLSX.write(workbook, { type: "buffer", bookType, cellDates: true }));
    const inspection = FinanceCore.inspectImport(bytes.buffer, `statement.${bookType}`);
    assert.equal(inspection.format, bookType, bookType);
    assert.deepEqual(inspection.headers, ["date", "description", "amount"], bookType);
    const result = FinanceCore.parseImport(bytes.buffer, `statement.${bookType}`);
    assert.deepEqual(result.errors, [], bookType);
    assert.equal(result.transactions.length, 1, bookType);
    assert.equal(result.transactions[0].date, "2026-05-01", bookType);
    assert.equal(result.transactions[0].amount, -25.5, bookType);
  }
});

test("exports semicolon transaction CSV and round-trips delimited values", () => {
  const transaction = {
    date: "2026-05-01",
    description: 'Transfer; "weekend"',
    amount: -12.5,
    category: "Household",
    subcategory: "Shared; home",
    accountNumber: "NL00FROM",
    destinationAccountNumber: "NL00TO",
    destinationAccountName: "Savings; shared",
    transfer: true,
  };
  const csv = FinanceCore.transactionsToCsv([transaction]);
  assert.match(csv, /^\uFEFFdate;description;amount;category;subcategory;accountNumber;destinationAccountNumber;destinationAccountName;transfer\r\n/);
  const result = FinanceCore.parseImport(csv, "transactions.csv");
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.transactions, [{
    ...transaction,
    importedCategory: transaction.category,
  }]);

  const commaImport = FinanceCore.parseImport(
    "date,description,amount\n2026-05-02,Existing comma export,-3\n",
    "older-transactions.csv",
  );
  assert.deepEqual(commaImport.errors, []);
  assert.equal(commaImport.transactions[0].description, "Existing comma export");
});

test("imports subcategory, source/destination accounts, and transfer marker", () => {
  const result = FinanceCore.parseImport(
    "date,description,amount,category,subcategory,IBAN,destinationAccountNumber,internal transfer\n2026-05-01,Move,-25,Hobbies,Me,NL00TEST123,NL00SAV456,true\n",
    "accounts.csv",
  );
  assert.equal(result.transactions[0].category, "Hobbies");
  assert.equal(result.transactions[0].subcategory, "Me");
  assert.equal(result.transactions[0].accountNumber, "NL00TEST123");
  assert.equal(result.transactions[0].destinationAccountNumber, "NL00SAV456");
  assert.equal(result.transactions[0].destinationAccountName, "");
  assert.equal(result.transactions[0].transfer, true);
});

test("suggests known CSV columns and leaves unrecognized columns unmapped", () => {
  const inspection = FinanceCore.inspectImport(
    "date,description,amount,Merchant reference\n2026-05-01,Groceries,-25,ABC123\n",
    "bank.csv",
  );
  assert.deepEqual(inspection.headers, ["date", "description", "amount", "Merchant reference"]);
  assert.deepEqual(inspection.suggestedMapping, ["date", "description", "amount", ""]);
  assert.deepEqual(inspection.sampleRows[0], ["2026-05-01", "Groceries", "-25", "ABC123"]);
});

test("maps custom CSV headers to transaction fields", () => {
  const result = FinanceCore.parseImport(
    "Booking,Counterparty,Debit or credit,Reference,Source account,To account number,Beneficiary name\n2026-05-01,Transfer,-25,REF7,NL00FROM,NL00TO,Savings\n",
    "bank.csv",
    ["date", "description", "amount", "", "accountNumber", "destinationAccountNumber", "destinationAccountName"],
  );
  assert.deepEqual(result.errors, []);
  assert.equal(result.transactions[0].date, "2026-05-01");
  assert.equal(result.transactions[0].description, "Transfer");
  assert.equal(result.transactions[0].amount, -25);
  assert.equal(result.transactions[0].accountNumber, "NL00FROM");
  assert.equal(result.transactions[0].destinationAccountNumber, "NL00TO");
  assert.equal(result.transactions[0].destinationAccountName, "Savings");
});

test("keeps transfer-to names separate from destination account numbers", () => {
  const result = FinanceCore.parseImport(
    "date,description,amount,transferTo,destinationAccountNumber,transfer\n2026-05-01,Move,-25,  Savings account  ,NL00SAV456,true\n",
    "transfers.csv",
  );
  assert.equal(result.transactions[0].destinationAccountName, "  Savings account  ");
  assert.equal(result.transactions[0].destinationAccountNumber, "NL00SAV456");
});

test("maps custom JSON transaction properties while retaining backup master data", () => {
  const text = JSON.stringify({
    categories: [{ name: "Travel", subcategories: ["Bus"] }],
    accounts: [{ number: "NL00BANK", name: "Everyday" }],
    transactions: [{ Booked: "2026-06-01", Party: "Bus", Net: -4, Source: "NL00BANK" }],
  });
  const inspection = FinanceCore.inspectImport(text, "custom.json");
  const result = FinanceCore.parseImport(text, "custom.json", ["date", "description", "amount", "accountNumber"]);
  assert.deepEqual(inspection.suggestedMapping, ["", "", "", ""]);
  assert.equal(result.transactions[0].description, "Bus");
  assert.equal(result.transactions[0].amount, -4);
  assert.equal(result.transactions[0].accountNumber, "NL00BANK");
  assert.deepEqual(result.categories, [{ name: "Travel", subcategories: ["Bus"] }]);
  assert.deepEqual(result.accounts, [{ number: "NL00BANK", name: "Everyday" }]);
});

test("requires mapped date and amount fields and rejects duplicate field mappings", () => {
  const text = "Posting,Details,Value\n2026-05-01,Groceries,-25\n";
  const missingRequired = FinanceCore.parseImport(text, "bank.csv", ["", "", ""]);
  assert.equal(missingRequired.transactions.length, 0);
  assert.match(missingRequired.errors[0].message, /Missing required CSV columns: date, amount/);

  const duplicate = FinanceCore.parseImport(text, "bank.csv", ["date", "date", "amount"]);
  assert.equal(duplicate.transactions.length, 0);
  assert.match(duplicate.errors[0].message, /More than one column is mapped to date/);
});

test("imports blank or unmapped descriptions while still requiring date and amount", () => {
  const blankDescription = FinanceCore.parseImport(
    "date,description,amount\n2026-05-01,,-25\n",
    "blank-description.csv",
  );
  assert.deepEqual(blankDescription.errors, []);
  assert.equal(blankDescription.transactions[0].description, "");

  const unmappedDescription = FinanceCore.parseImport(
    "date,amount\n2026-05-02,-3\n",
    "missing-description-column.csv",
  );
  assert.deepEqual(unmappedDescription.errors, []);
  assert.equal(unmappedDescription.transactions[0].description, "");

  const missingDate = FinanceCore.parseImport(
    "description,amount\nGroceries,-25\n",
    "missing-date.csv",
  );
  assert.match(missingDate.errors[0].message, /Missing required CSV columns: date/);

  const missingAmount = FinanceCore.parseImport(
    "date,description\n2026-05-01,Groceries\n",
    "missing-amount.csv",
  );
  assert.match(missingAmount.errors[0].message, /Missing required CSV columns: amount/);
});

test("matches imported categories to the saved master and defaults unknown or missing values", () => {
  const categories = [
    { name: "Uncategorized", subcategories: [] },
    { name: "Food", subcategories: ["Groceries"] },
  ];
  assert.deepEqual(FinanceCore.resolveCategory("food", "groceries", categories), {
    category: "Food",
    subcategory: "Groceries",
  });
  assert.deepEqual(FinanceCore.resolveCategory("Travel", "Bus", categories), {
    category: "Uncategorized",
    subcategory: "",
  });
  assert.deepEqual(FinanceCore.resolveCategory("", "", categories), {
    category: "Uncategorized",
    subcategory: "",
  });
  assert.deepEqual(FinanceCore.resolveCategory("Food", "Dining", categories), {
    category: "Food",
    subcategory: "",
  });
});

test("applies the first matching category rule across all supported conditions", () => {
  const categories = [
    { name: "Uncategorized", subcategories: [] },
    { name: "Food", subcategories: ["Groceries"] },
    { name: "Travel", subcategories: [] },
    { name: "Household", subcategories: [] },
  ];
  const transaction = {
    description: "Online Grocery Store",
    category: "Retail",
    importedCategory: "Retail",
    subcategory: "",
    destinationAccountNumber: "NL00 42",
  };
  const rules = [
    { type: "descriptionContains", value: "grocery", category: "Travel", subcategory: "" },
    { type: "destinationAccountNumber", value: "nl0042", category: "Food", subcategory: "Groceries" },
    { type: "importedCategoryContains", value: "retail", category: "Household", subcategory: "" },
  ];
  assert.deepEqual(FinanceCore.applyCategoryRules(transaction, rules, categories), {
    ...transaction,
    category: "Travel",
    subcategory: "",
  });
  assert.equal(FinanceCore.applyCategoryRules(
    transaction,
    [rules[1]],
    categories,
  ).category, "Food");
  assert.equal(FinanceCore.applyCategoryRules(
    transaction,
    [rules[2]],
    categories,
  ).category, "Household");
});

test("matches destination names with case-insensitive contains and trimmed rule text", () => {
  const categories = [
    { name: "Uncategorized", subcategories: [] },
    { name: "Transfers", subcategories: [] },
  ];
  const transaction = {
    category: "Uncategorized",
    importedCategory: "Unknown",
    destinationAccountName: "  Savings for Sam  ",
  };
  const nameRule = {
    type: "destinationAccountName",
    value: " savings for ",
    category: "Transfers",
    subcategory: "",
  };
  assert.equal(FinanceCore.applyCategoryRules(transaction, [nameRule], categories).category, "Transfers");
  assert.equal(FinanceCore.applyCategoryRules(
    transaction,
    [{ ...nameRule, value: "SAVINGS" }],
    categories,
  ).category, "Transfers");
  assert.equal(FinanceCore.applyCategoryRules(
    transaction,
    [{ ...nameRule, value: "Checking" }],
    categories,
  ).category, "Uncategorized");
});

test("reapplies matching rules only to Uncategorized non-transfer transactions", () => {
  const categories = [
    { name: "Uncategorized", subcategories: [] },
    { name: "Food", subcategories: ["Groceries"] },
    { name: "Travel", subcategories: [] },
  ];
  const transactions = [
    { description: "Market", importedCategory: "Food", category: "Food", subcategory: "", transfer: false },
    { description: "Train", importedCategory: "Travel", category: "Travel", subcategory: "", transfer: false },
    { description: "Market transfer", importedCategory: "Food", category: "Uncategorized", subcategory: "", transfer: true },
    { description: "Market", importedCategory: "Food", category: "Uncategorized", subcategory: "", transfer: false },
    { description: "Train uncategorized", importedCategory: "Travel", category: "Uncategorized", subcategory: "", transfer: false },
    { description: "Market", importedCategory: "Food", category: "", subcategory: "", transfer: false },
  ];
  const rules = [{
    type: "descriptionContains",
    value: "market",
    category: "Food",
    subcategory: "Groceries",
  }];

  const result = FinanceCore.reapplyCategoryRules(transactions, rules, categories);

  assert.equal(result.appliedCount, 1);
  assert.equal(result.transactions[0], transactions[0]);
  assert.equal(result.transactions[1], transactions[1]);
  assert.equal(result.transactions[2], transactions[2]);
  assert.deepEqual(result.transactions[3], { ...transactions[3], category: "Food", subcategory: "Groceries" });
  assert.equal(result.transactions[4], transactions[4]);
  assert.equal(result.transactions[5], transactions[5]);
});

test("parses category and account metadata from JSON backups", () => {
  const result = FinanceCore.parseImport(
    JSON.stringify({
      categories: [{ name: "Hobbies", subcategories: ["Me", "Wife"] }],
      accounts: [{ number: "NL00TEST123", name: "Everyday" }],
      transactions: [{
        date: "2026-05-01",
        description: "Transfer",
        amount: -20,
        category: "Hobbies",
        subcategory: "Me",
        accountNumber: "NL00TEST123",
        destinationAccountNumber: "NL00SAV456",
        destinationAccountName: "Savings",
        transfer: true,
      }],
    }),
    "backup.json",
  );
  assert.deepEqual(result.categories, [{ name: "Hobbies", subcategories: ["Me", "Wife"] }]);
  assert.deepEqual(result.accounts, [{ number: "NL00TEST123", name: "Everyday" }]);
  assert.equal(result.transactions[0].subcategory, "Me");
  assert.equal(result.transactions[0].accountNumber, "NL00TEST123");
  assert.equal(result.transactions[0].destinationAccountNumber, "NL00SAV456");
  assert.equal(result.transactions[0].destinationAccountName, "Savings");
  assert.equal(result.transactions[0].transfer, true);
});

test("does not import malformed quoted CSV rows", () => {
  const result = FinanceCore.parseImport(
    'date,description,amount\n2026-03-01,"Broken"tail,-5\n2026-03-02,Valid,-8\n',
    "statement.csv",
  );
  assert.deepEqual(result.transactions.map((transaction) => transaction.description), ["Valid"]);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].line, 2);
});

test("imports YYYYMMDD dates and rejects invalid calendar dates", () => {
  const result = FinanceCore.parseImport(
    "date,description,amount\n20260102,Compact date,-9.75\n20260230,Invalid date,-4\n",
    "statement.csv",
  );
  assert.equal(result.transactions.length, 1);
  assert.equal(result.transactions[0].date, "2026-01-02");
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].line, 3);
  assert.match(result.errors[0].message, /YYYYMMDD/);
  assert.equal(FinanceCore.parseDate("20240229"), "2024-02-29");
  assert.equal(FinanceCore.parseDate("20260229"), null);
  assert.equal(FinanceCore.parseDate("2026010"), null);
});

test("retains valid rows and reports malformed values with source line numbers", () => {
  const result = FinanceCore.parseImport(
    "date,description,amount\n2026-02-30,Invalid date,-4\n2026-02-28,Valid,-8.25\n",
    "statement.csv",
  );
  assert.equal(result.transactions.length, 1);
  assert.equal(result.transactions[0].description, "Valid");
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].line, 2);
});

test("rejects non-numeric amounts instead of coercing them", () => {
  const result = FinanceCore.parseImport(
    "date,description,amount\n2026-04-01,Invalid amount,not-money\n",
    "statement.csv",
  );
  assert.equal(result.transactions.length, 0);
  assert.match(result.errors[0].message, /Amount must be a valid number/);
});

test("reads trailing negative signs and rejects misplaced signs", () => {
  assert.equal(FinanceCore.parseAmount("1.234,50-"), -1234.5);
  assert.equal(FinanceCore.parseAmount("1-2"), null);
});

test("parses JSON snapshots and reports unsupported formats", () => {
  const snapshot = FinanceCore.parseImport(
    '{"categories":["Food"],"transactions":[{"date":"2026-01-02","description":"Groceries","amount":"-9.75"}]}',
    "backup.json",
  );
  assert.deepEqual(snapshot.categories, ["Food"]);
  assert.equal(snapshot.transactions[0].amount, -9.75);
  assert.match(FinanceCore.parseImport("", "statement.txt").errors[0].message, /Unsupported file format/);
  assert.match(FinanceCore.parseImport("", "statement.xlsx").errors[0].message, /Excel worksheet is empty/);
});

test("summarizes positive income, negative spending and category totals", () => {
  const summary = FinanceCore.summarize([
    { amount: 100, category: "Income" },
    { amount: -25, category: "Food" },
    { amount: -10, category: "Food" },
    { amount: -5, category: "Other" },
  ]);
  assert.equal(summary.income, 100);
  assert.equal(summary.spending, 40);
  assert.equal(summary.balance, 60);
  assert.equal(summary.transferCount, 0);
  assert.deepEqual(Object.fromEntries(Object.entries(summary.spendingByCategory)), { Food: 35, Other: 5 });
  assert.deepEqual(Object.fromEntries(Object.entries(summary.spendingBySubcategory)), {});
});

test("excludes marked internal transfers from totals and category breakdowns", () => {
  const summary = FinanceCore.summarize([
    { amount: 100, category: "Income" },
    { amount: -25, category: "Hobbies", subcategory: "Me" },
    { amount: -10, category: "Hobbies", subcategory: "Wife" },
    { amount: -100, category: "Uncategorized", transfer: true },
    { amount: 100, category: "Uncategorized", transfer: true },
  ]);
  assert.equal(summary.spending, 35);
  assert.equal(summary.balance, 65);
  assert.equal(summary.transferCount, 2);
  assert.equal(summary.spendingByCategory.Hobbies, 35);
  assert.equal(summary.spendingBySubcategory.Hobbies.Me, 25);
  assert.equal(summary.spendingBySubcategory.Hobbies.Wife, 10);
});

test("summarizes yearly income and spending by month and category hierarchy", () => {
  const summary = FinanceCore.summarizeYear([
    { date: "2025-01-02", amount: -5, category: "Food", subcategory: "Groceries" },
    { date: "2025-01-03", amount: 40, category: "Income" },
    { date: "2025-02-10", amount: -12, category: "Food", subcategory: "Dining" },
    { date: "2025-02-11", amount: 15, category: "Food", subcategory: "Dining" },
    { date: "2025-03-01", amount: -500, category: "Food", subcategory: "Groceries", transfer: true },
    { date: "2024-12-31", amount: -8, category: "Travel" },
  ], 2025, [
    { name: "Food", subcategories: ["Groceries", "Dining"] },
    { name: "Income", subcategories: [] },
    { name: "Unused", subcategories: ["Other"] },
  ]);
  assert.equal(summary.year, 2025);
  assert.equal(summary.transferCount, 1);
  const food = summary.categories.find((category) => category.name === "Food");
  assert.deepEqual(food.spending.monthly.slice(0, 3), [5, 12, 0]);
  assert.equal(food.spending.total, 17);
  assert.deepEqual(food.income.monthly.slice(0, 3), [0, 0, 0]);
  assert.equal(food.income.total, 15);
  assert.deepEqual(food.subcategories.find((item) => item.name === "Dining").income.monthly.slice(0, 3), [0, 15, 0]);
  assert.equal(food.subcategories.find((item) => item.name === "Groceries").spending.total, 5);
  assert.equal(summary.categories.find((category) => category.name === "Unused").spending.total, 0);
  assert.equal(summary.categories.some((category) => category.name === "Travel"), false);
});

test("yearly matrix rows omit categories and subcategories without activity", () => {
  const summary = FinanceCore.summarizeYear([
    { date: "2025-01-02", amount: -8, category: "Active", subcategory: "Used" },
    { date: "2025-01-03", amount: -20, category: "Transfer only", subcategory: "Moved", transfer: true },
  ], 2025, [
    { name: "Unused", subcategories: ["No activity"] },
    { name: "Active", subcategories: ["Used", "Unused child"] },
    { name: "Transfer only", subcategories: ["Moved"] },
  ]);
  const rows = FinanceCore.yearlyMatrixRows(summary.categories, ["Active"]);
  assert.deepEqual(rows.map((row) => [row.categoryName || "", row.label]), [
    ["Active", "Spending"],
    ["Active · Used", "Spending"],
  ]);
  assert.equal(rows[0].categoryRowSpan, 1);
  assert.equal(rows[1].categoryRowSpan, 1);
});

test("yearly matrix rows show only active income and spending measures", () => {
  const summary = FinanceCore.summarizeYear([
    { date: "2025-01-02", amount: 25, category: "Mixed", subcategory: "Income only" },
    { date: "2025-02-02", amount: -12, category: "Mixed", subcategory: "Spending only" },
  ], 2025, []);
  const rows = FinanceCore.yearlyMatrixRows(summary.categories, ["Mixed"]);
  assert.deepEqual(rows.map((row) => [row.categoryName || "", row.label]), [
    ["Mixed", "Income"],
    ["", "Spending"],
    ["Mixed · Income only", "Income"],
    ["Mixed · Spending only", "Spending"],
  ]);
  assert.equal(rows[0].categoryRowSpan, 2);
  assert.equal(rows[2].categoryRowSpan, 1);
  assert.equal(rows[3].categoryRowSpan, 1);
  assert.equal(summary.categories[0].income.total, 25);
  assert.equal(summary.categories[0].spending.total, 12);
});

test("yearly matrix subcategories are collapsed by default and expand per category", () => {
  const summary = FinanceCore.summarizeYear([
    { date: "2025-01-02", amount: -8, category: "Food", subcategory: "Groceries" },
    { date: "2025-02-02", amount: -12, category: "Travel", subcategory: "Trains" },
  ], 2025, [
    { name: "Food", subcategories: ["Groceries"] },
    { name: "Travel", subcategories: ["Trains"] },
  ]);
  const collapsedRows = FinanceCore.yearlyMatrixRows(summary.categories);
  assert.deepEqual(collapsedRows.map((row) => row.categoryName || ""), ["Food", "Travel"]);
  assert.equal(collapsedRows[0].hasSubcategories, true);

  const expandedRows = FinanceCore.yearlyMatrixRows(summary.categories, new Set(["Food"]));
  assert.deepEqual(expandedRows.map((row) => row.categoryName || ""), ["Food", "Food · Groceries", "Travel"]);
});

test("yearly pie tooltip percentages use the selected chart total", () => {
  assert.equal(FinanceCore.percentageOfTotal(25, 100), 25);
  assert.equal(FinanceCore.percentageOfTotal(1, 3).toFixed(1), "33.3");
  assert.equal(FinanceCore.percentageOfTotal(25, 0), 0);
});

test("monthly chart averages use all 12 displayed months", () => {
  assert.equal(FinanceCore.averageMonthlyAmount([12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 1);
  assert.equal(FinanceCore.averageMonthlyAmount([10, 20, 30]), 20);
  assert.equal(FinanceCore.averageMonthlyAmount([]), 0);
});

test("pie chart entries sort alphabetically or by amount with alphabetical ties", () => {
  const entries = [
    { name: "Travel", amount: 25 },
    { name: "Food", amount: 50 },
    { name: "Bills", amount: 25 },
  ];
  assert.deepEqual(FinanceCore.sortChartEntries(entries).map((entry) => entry.name), ["Bills", "Food", "Travel"]);
  assert.deepEqual(FinanceCore.sortChartEntries(entries, "amount").map((entry) => entry.name), ["Food", "Bills", "Travel"]);
  assert.deepEqual(entries.map((entry) => entry.name), ["Travel", "Food", "Bills"]);
});

test("yearly matrix excludes transfer-only activity without changing totals or transfer counts", () => {
  const summary = FinanceCore.summarizeYear([
    { date: "2025-01-02", amount: 40, category: "Income" },
    { date: "2025-01-03", amount: -15, category: "Food", transfer: true },
    { date: "2025-01-04", amount: 15, category: "Food", transfer: true },
  ], 2025, [{ name: "Food", subcategories: ["Moved"] }]);
  const rows = FinanceCore.yearlyMatrixRows(summary.categories);
  assert.deepEqual(rows.map((row) => [row.categoryName || "", row.measure, row.totals.total]), [
    ["Income", "Income", 40],
  ]);
  assert.equal(summary.categories.reduce((total, category) => total + category.income.total, 0), 40);
  assert.equal(summary.categories.reduce((total, category) => total + category.spending.total, 0), 0);
  assert.equal(summary.transferCount, 2);
});

test("normalizes yearly starting balances in account metadata", () => {
  assert.deepEqual(FinanceCore.normalizeStartingBalances({
    2026: "1.234,50",
    2027: "-250",
    2028: "not-money",
    20: "10",
  }), {
    2026: 1234.5,
    2027: -250,
  });
});

test("includes yearly account starting balances in overall and per-account balances", () => {
  const summary = FinanceCore.summarizeYear([
    { date: "2026-01-15", amount: 100, category: "Income", accountNumber: "nl 00a" },
    { date: "2026-02-01", amount: -30, category: "Food", accountNumber: "NL00A" },
    { date: "2026-02-02", amount: -20, category: "Food", accountNumber: "NL00B" },
    { date: "2026-03-01", amount: -50, category: "Food", accountNumber: "NL00A", destinationAccountNumber: "NL00B", transfer: true },
    { date: "2026-03-01", amount: 50, category: "Food", accountNumber: "NL00B", destinationAccountNumber: "NL00A", transfer: true },
    { date: "2025-12-31", amount: -999, category: "Food", accountNumber: "NL00A" },
  ], 2026, [], [
    { number: "NL00A", name: "Everyday", startingBalances: { 2026: 1000 } },
    { number: "NL00B", name: "Savings", startingBalances: { 2026: "200,50" } },
  ]);

  assert.equal(summary.startingBalance, 1200.5);
  assert.equal(summary.income, 100);
  assert.equal(summary.spending, 50);
  assert.equal(summary.balance, 1250.5);
  assert.equal(summary.transferCount, 1);
  const everyday = summary.accounts.find((account) => account.number === "NL00A");
  assert.equal(everyday.startingBalance, 1000);
  assert.equal(everyday.income, 100);
  assert.equal(everyday.spending, 30);
  assert.equal(everyday.balance, 1020);
  const savings = summary.accounts.find((account) => account.number === "NL00B");
  assert.equal(savings.balance, 230.5);
});

test("retains starting balances for a year without transactions", () => {
  const summary = FinanceCore.summarizeYear([], 2026, [], [
    { number: "NL00A", name: "Everyday", startingBalances: { 2026: 500 } },
  ]);
  assert.equal(summary.startingBalance, 500);
  assert.equal(summary.balance, 500);
  assert.equal(summary.accounts[0].balance, 500);
});
