(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.FinanceCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const HEADER_ALIASES = {
    date: ["date", "transaction date", "booking date", "booked date", "datum", "boekingsdatum"],
    description: ["description", "name", "payee", "merchant", "counterparty", "omschrijving", "tegenpartij"],
    amount: ["amount", "value", "bedrag", "Bedrag bij / af"],
    category: ["category", "categorie"],
    subcategory: ["subcategory", "sub category", "subcategorie", "sub categorie", "Je rekening"],
    accountNumber: ["account number", "accountnumber", "bank account", "bank account number", "iban", "rekeningnummer"],
    destinationAccountNumber: ["destination account number", "destinationaccountnumber", "to account number", "recipient account number", "destination iban", "to iban", "Van / naar"],
    destinationAccountName: ["destination account name", "destinationaccountname", "transfer to", "transferto", "transferred to", "destination account", "to account", "recipient name", "beneficiary name", "Naam"],
    transfer: ["transfer", "internal transfer", "is transfer", "istransfer"],
  };

  function delimiterFor(text) {
    const firstLine = String(text).split(/\r?\n/, 1)[0];
    let quoted = false;
    const counts = { ",": 0, ";": 0, "\t": 0 };
    for (let index = 0; index < firstLine.length; index += 1) {
      const character = firstLine[index];
      if (character === '"') {
        if (quoted && firstLine[index + 1] === '"') index += 1;
        else quoted = !quoted;
      } else if (!quoted && Object.prototype.hasOwnProperty.call(counts, character)) {
        counts[character] += 1;
      }
    }
    return Object.keys(counts).sort((left, right) => counts[right] - counts[left])[0];
  }

  function parseDelimited(text, delimiter) {
    const rows = [];
    const errors = [];
    const invalidLines = new Set();
    let row = [];
    let cell = "";
    let quoted = false;
    let afterQuote = false;
    let line = 1;
    let rowLine = 1;

    function finishCell() {
      row.push(cell);
      cell = "";
      afterQuote = false;
    }

    function finishRow() {
      finishCell();
      rows.push({ values: row, line: rowLine });
      row = [];
      rowLine = line + 1;
    }

    for (let index = 0; index < text.length; index += 1) {
      const character = text[index];
      if (quoted) {
        if (character === '"' && text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else if (character === '"') {
          quoted = false;
          afterQuote = true;
        } else {
          cell += character;
          if (character === "\n") line += 1;
        }
        continue;
      }

      if (character === delimiter) {
        finishCell();
      } else if (character === "\r" || character === "\n") {
        if (character === "\r" && text[index + 1] === "\n") index += 1;
        finishRow();
        line += 1;
        rowLine = line;
      } else if (character === '"' && cell.length === 0 && !afterQuote) {
        quoted = true;
      } else {
        if (character === '"' || (afterQuote && !/\s/.test(character))) {
          errors.push({ line, message: "Unexpected character in CSV row." });
          invalidLines.add(rowLine);
        }
        if (!afterQuote) cell += character;
      }
    }

    if (quoted) {
      errors.push({ line: rowLine, message: "Unclosed quoted field in CSV." });
      invalidLines.add(rowLine);
    }
    if (cell.length > 0 || row.length > 0 || text.endsWith(delimiter)) finishRow();
    return { rows, errors, invalidLines };
  }

  function normalizeHeader(value) {
    return String(value || "")
      .replace(/^\uFEFF/, "")
      .trim()
      .toLowerCase()
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ");
  }

  function headerIndexes(headers) {
    const normalized = headers.map(normalizeHeader);
    const result = {};
    for (const field of Object.keys(HEADER_ALIASES)) {
      result[field] = normalized.findIndex((header) => HEADER_ALIASES[field].includes(header));
    }
    return result;
  }

  function mappingIndexes(headers, columnMapping) {
    if (!Array.isArray(columnMapping)) return { indexes: headerIndexes(headers), errors: [] };
    const indexes = Object.fromEntries(Object.keys(HEADER_ALIASES).map((field) => [field, -1]));
    const errors = [];
    columnMapping.forEach((field, index) => {
      if (!field) return;
      if (!Object.prototype.hasOwnProperty.call(indexes, field)) {
        errors.push({ line: 1, message: `Unknown destination field in column mapping: ${field}.` });
        return;
      }
      if (indexes[field] >= 0) {
        errors.push({ line: 1, message: `More than one column is mapped to ${field}. Choose only one.` });
        return;
      }
      indexes[field] = index;
    });
    return { indexes, errors };
  }

  function suggestedColumnMapping(headers) {
    const indexes = headerIndexes(headers);
    const mapping = Array(headers.length).fill("");
    for (const field of Object.keys(indexes)) {
      const index = indexes[field];
      if (index >= 0 && !mapping[index]) mapping[index] = field;
    }
    return mapping;
  }

  function tableFormat(filename) {
    const name = String(filename || "").toLowerCase();
    if (name.endsWith(".xlsx")) return "xlsx";
    if (name.endsWith(".xls")) return "xls";
    return "csv";
  }

  function tableData(rows) {
    return Array.from(Array.isArray(rows) ? rows : [], (row) => Array.isArray(row) ? Array.from(row) : []);
  }

  function tableHeaders(row) {
    return Array.from(row, (header) => String(header == null ? "" : header));
  }

  function excelParser() {
    if (typeof globalThis !== "undefined" && globalThis.XLSX) return globalThis.XLSX;
    if (typeof require === "function") {
      try {
        return require("./vendor/xlsx.full.min.js");
      } catch (error) {
        return null;
      }
    }
    return null;
  }

  function readExcelRows(data) {
    const XLSX = excelParser();
    if (!XLSX) throw new Error("The Excel parser is not loaded.");
    const bytes = typeof ArrayBuffer !== "undefined" && data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    const workbook = XLSX.read(bytes, { type: "array", cellDates: true });
    const sheetName = workbook.SheetNames[0];
    if (!sheetName) throw new Error("The Excel workbook does not contain a worksheet.");
    return XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
      header: 1,
      raw: true,
      defval: "",
    });
  }

  function inspectTable(rows, filename) {
    const table = tableData(rows);
    const format = tableFormat(filename);
    const emptyMessage = format === "csv" ? "The CSV file is empty." : "The Excel worksheet is empty.";
    if (!table.length || !table[0].length) {
      return { format, headers: [], sampleRows: [], suggestedMapping: [], errors: [{ line: 1, message: emptyMessage }] };
    }
    const headers = tableHeaders(table[0]);
    return {
      format,
      headers,
      sampleRows: table.slice(1, 4),
      suggestedMapping: suggestedColumnMapping(headers),
      errors: [],
    };
  }

  function parseTable(rows, filename, columnMapping) {
    const table = tableData(rows);
    const format = tableFormat(filename);
    const label = format === "csv" ? "CSV" : "Excel";
    const transactions = [];
    const errors = [];
    const categories = [];
    const accounts = [];
    if (!table.length || !table[0].length) {
      errors.push({ line: 1, message: format === "csv" ? "The CSV file is empty." : "The Excel worksheet is empty." });
      return { transactions, categories, accounts, errors };
    }
    const headers = tableHeaders(table[0]);
    const mapping = mappingIndexes(headers, columnMapping);
    errors.push(...mapping.errors);
    if (mapping.errors.length) return { transactions, categories, accounts, errors };
    const indexes = mapping.indexes;
    const missingHeaders = ["date", "amount"].filter((field) => indexes[field] < 0);
    if (missingHeaders.length) {
      errors.push({ line: 1, message: `Missing required ${label} columns: ${missingHeaders.join(", ")}.` });
      return { transactions, categories, accounts, errors };
    }
    table.slice(1).forEach((values, index) => {
      if (values.every((value) => value == null || !String(value).trim())) return;
      const transaction = normalizeTransaction(values, indexes, index + 2, errors);
      if (transaction) transactions.push(transaction);
    });
    return { transactions, categories, accounts, errors };
  }

  function jsonRecords(parsed) {
    if (Array.isArray(parsed)) return { records: parsed, categories: [], accounts: [] };
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.transactions)) {
      return {
        records: parsed.transactions,
        categories: Array.isArray(parsed.categories) ? parsed.categories : [],
        accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      };
    }
    return null;
  }

  function inspectImport(text, filename) {
    const name = String(filename || "").toLowerCase();
    const format = tableFormat(name);
    if (Array.isArray(text)) return inspectTable(text, filename);
    if (format === "xls" || format === "xlsx") {
      try {
        return inspectTable(text == null || text === "" ? [] : readExcelRows(text), filename);
      } catch (error) {
        return { format, headers: [], sampleRows: [], suggestedMapping: [], errors: [{ line: 1, message: `Could not read Excel file: ${error.message}` }] };
      }
    }
    const trimmed = String(text || "").trim();
    if (name && !name.endsWith(".csv") && !name.endsWith(".json")) {
      return { format: "", headers: [], sampleRows: [], suggestedMapping: [], errors: [{ line: 1, message: `Unsupported file format: ${filename}. Choose a CSV, JSON, or Excel file.` }] };
    }
    const looksJson = name.endsWith(".json") || trimmed.startsWith("[") || trimmed.startsWith("{");
    if (looksJson) {
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch (error) {
        return { format: "json", headers: [], sampleRows: [], suggestedMapping: [], errors: [{ line: 1, message: `Invalid JSON: ${error.message}` }] };
      }
      const data = jsonRecords(parsed);
      if (!data) {
        return { format: "json", headers: [], sampleRows: [], suggestedMapping: [], errors: [{ line: 1, message: "JSON must be an array of transactions or an object with a transactions array." }] };
      }
      const firstRecord = data.records.find((record) => record && typeof record === "object" && !Array.isArray(record));
      const headers = firstRecord ? Object.keys(firstRecord) : [];
      return {
        format: "json",
        headers,
        sampleRows: data.records.slice(0, 3).map((record) => headers.map((header) => record && record[header])),
        suggestedMapping: suggestedColumnMapping(headers),
        errors: [],
      };
    }

    const parsedCsv = parseDelimited(String(text || ""), delimiterFor(String(text || "")));
    if (!parsedCsv.rows.length) {
      return { format: "csv", headers: [], sampleRows: [], suggestedMapping: [], errors: [...parsedCsv.errors, { line: 1, message: "The CSV file is empty." }] };
    }
    const headers = parsedCsv.rows[0].values;
    if (parsedCsv.invalidLines.has(parsedCsv.rows[0].line)) {
      return { format: "csv", headers: [], sampleRows: [], suggestedMapping: [], errors: [...parsedCsv.errors, { line: parsedCsv.rows[0].line, message: "The CSV header row is malformed and cannot be used." }] };
    }
    return {
      format: "csv",
      headers,
      sampleRows: parsedCsv.rows.slice(1, 4).map((row) => row.values),
      suggestedMapping: suggestedColumnMapping(headers),
      errors: parsedCsv.errors,
    };
  }

  function getField(record, indexes, field) {
    if (Array.isArray(record)) return indexes[field] < 0 ? "" : record[indexes[field]];
    const aliases = HEADER_ALIASES[field];
    const keys = Object.keys(record || {});
    const key = keys.find((candidate) => aliases.includes(normalizeHeader(candidate)));
    return key === undefined ? "" : record[key];
  }

  function parseDate(value) {
    if (value instanceof Date) {
      if (!Number.isFinite(value.getTime())) return null;
      value = value.toISOString().slice(0, 10);
    }
    let text = String(value || "").trim();
    const compactDate = /^(\d{4})(\d{2})(\d{2})$/.exec(text);
    if (compactDate) text = `${compactDate[1]}-${compactDate[2]}-${compactDate[3]}`;
    let year;
    let month;
    let day;
    let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
    if (match) {
      year = Number(match[1]);
      month = Number(match[2]);
      day = Number(match[3]);
    } else {
      match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
      if (!match) return null;
      day = Number(match[1]);
      month = Number(match[2]);
      year = Number(match[3]);
    }
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  function parseAmount(value) {
    let text = String(value == null ? "" : value).trim().replace(/[\u00a0\u202f\s]/g, "");
    const accountingNegative = /^\(.*\)$/.test(text);
    if (accountingNegative) {
      text = text.slice(1, -1);
    }
    const leadingSign = /^[+-]/.exec(text);
    const trailingSign = /[+-]$/.exec(text);
    if ((leadingSign && trailingSign) || (accountingNegative && (leadingSign || trailingSign))) return null;
    const negative = accountingNegative || Boolean((leadingSign && leadingSign[0] === "-") || (trailingSign && trailingSign[0] === "-"));
    if (leadingSign) text = text.slice(1);
    if (trailingSign) text = text.slice(0, -1);
    if (/[+-]/.test(text)) return null;
    text = text.replace(/[^\d.,]/g, "");
    if (!text || !/\d/.test(text)) return null;

    const comma = text.lastIndexOf(",");
    const dot = text.lastIndexOf(".");
    if (comma >= 0 && dot >= 0) {
      const decimal = comma > dot ? "," : ".";
      const grouping = decimal === "," ? /\./g : /,/g;
      text = text.replace(grouping, "").replace(decimal, ".");
    } else if (comma >= 0) {
      const pieces = text.split(",");
      if (pieces.length > 2) text = pieces.slice(0, -1).join("") + "." + pieces[pieces.length - 1];
      else text = text.replace(",", ".");
    } else if ((text.match(/\./g) || []).length > 1) {
      const pieces = text.split(".");
      text = pieces.slice(0, -1).join("") + "." + pieces[pieces.length - 1];
    }

    const amount = Number(text);
    if (!Number.isFinite(amount)) return null;
    return negative ? -Math.abs(amount) : amount;
  }

  function normalizeTransaction(record, indexes, line, errors) {
    const rawDate = getField(record, indexes, "date");
    const rawDescription = getField(record, indexes, "description");
    const rawAmount = getField(record, indexes, "amount");
    const rawCategory = getField(record, indexes, "category");
    const date = parseDate(rawDate);
    const description = String(rawDescription || "").trim();
    const amount = parseAmount(rawAmount);
    const problems = [];
    if (!date) problems.push("Date must be a valid YYYY-MM-DD, YYYYMMDD, DD/MM/YYYY, or DD-MM-YYYY date.");
    if (amount === null) problems.push("Amount must be a valid number.");
    if (problems.length) {
      errors.push({ line, message: problems.join(" ") });
      return null;
    }
    let category = rawCategory;
    let subcategory = getField(record, indexes, "subcategory");
    if (category && typeof category === "object") {
      subcategory = subcategory || category.subcategory;
      category = category.name;
    }
    const importedCategory = rawCategory && typeof rawCategory === "object" ? rawCategory.name : rawCategory;
    const transferText = String(getField(record, indexes, "transfer") || "").trim().toLowerCase();
    const knownTransferValues = ["", "false", "no", "0", "true", "yes", "1", "transfer"];
    if (!knownTransferValues.includes(transferText)) {
      errors.push({ line, message: "Transfer must be true/false, yes/no, or 1/0." });
      return null;
    }
    const rawDestinationName = getField(record, indexes, "destinationAccountName");
    return {
      date,
      description,
      amount,
      category: String(category || "").trim() || "Uncategorized",
      importedCategory: importedCategory == null ? "" : String(importedCategory),
      subcategory: String(subcategory || "").trim(),
      accountNumber: String(getField(record, indexes, "accountNumber") || "").trim(),
      destinationAccountNumber: String(getField(record, indexes, "destinationAccountNumber") || "").trim(),
      destinationAccountName: rawDestinationName == null ? "" : String(rawDestinationName),
      transfer: ["true", "yes", "1", "transfer"].includes(transferText),
    };
  }

  function resolveCategory(categoryValue, subcategoryValue, categoryDefinitions) {
    const categories = Array.isArray(categoryDefinitions) ? categoryDefinitions : [];
    const fallback = categories.find((category) =>
      String(typeof category === "string" ? category : category && category.name || "").toLocaleLowerCase() === "uncategorized");
    const categoryName = String(typeof categoryValue === "string" ? categoryValue : categoryValue && categoryValue.name || "").trim();
    const category = categories.find((candidate) =>
      String(typeof candidate === "string" ? candidate : candidate && candidate.name || "").toLocaleLowerCase() === categoryName.toLocaleLowerCase());
    if (!category) {
      return {
        category: fallback ? String(typeof fallback === "string" ? fallback : fallback.name) : "Uncategorized",
        subcategory: "",
      };
    }
    const name = String(typeof category === "string" ? category : category.name);
    const subcategories = Array.isArray(category) ? [] : Array.isArray(category.subcategories) ? category.subcategories : [];
    const requested = String(subcategoryValue || categoryValue && typeof categoryValue === "object" && categoryValue.subcategory || "").trim();
    const subcategory = subcategories.find((candidate) =>
      String(typeof candidate === "string" ? candidate : candidate && candidate.name || "").toLocaleLowerCase() === requested.toLocaleLowerCase());
    return {
      category: name,
      subcategory: subcategory ? String(typeof subcategory === "string" ? subcategory : subcategory.name) : "",
    };
  }

  function matchingCategoryRule(transaction, rules) {
    const importedCategory = transaction.importedCategory == null
      ? String(transaction.category || "")
      : String(transaction.importedCategory);
    const description = String(transaction.description || "").toLocaleLowerCase();
    const destinationNumber = String(transaction.destinationAccountNumber || "").replace(/\s+/g, "").toUpperCase();
    const destinationName = String(transaction.destinationAccountName || "").trim().toLocaleLowerCase();
    for (const rule of Array.isArray(rules) ? rules : []) {
      const value = String(rule.value || "");
      let matches = false;
      if (rule.type === "destinationAccountNumber") {
        matches = Boolean(destinationNumber) && destinationNumber === value.replace(/\s+/g, "").toUpperCase();
      } else if (rule.type === "destinationAccountName") {
        const nameRule = value.trim().toLocaleLowerCase();
        matches = Boolean(destinationName) && Boolean(nameRule) && destinationName.includes(nameRule);
      } else if (rule.type === "descriptionContains") {
        matches = Boolean(value) && description.includes(value.toLocaleLowerCase());
      } else if (rule.type === "importedCategoryContains") {
        matches = Boolean(value) && importedCategory.toLocaleLowerCase().includes(value.toLocaleLowerCase());
      }
      if (matches) return rule;
    }
    return null;
  }

  function applyCategoryRules(transaction, rules, categoryDefinitions) {
    const rule = matchingCategoryRule(transaction, rules);
    if (rule) {
      return {
        ...transaction,
        ...resolveCategory(rule.category, rule.subcategory, categoryDefinitions),
      };
    }
    const importedCategory = transaction.importedCategory == null
      ? String(transaction.category || "")
      : String(transaction.importedCategory);
    return {
      ...transaction,
      ...resolveCategory(importedCategory, transaction.subcategory, categoryDefinitions),
    };
  }

  function reapplyCategoryRules(transactions, rules, categoryDefinitions) {
    let appliedCount = 0;
    const updatedTransactions = transactions.map((transaction) => {
      if (
        transaction.transfer
        || String(transaction.category || "").trim().toLocaleLowerCase() !== "uncategorized"
      ) return transaction;
      const rule = matchingCategoryRule(transaction, rules);
      if (!rule) return transaction;
      appliedCount += 1;
      return {
        ...transaction,
        ...resolveCategory(rule.category, rule.subcategory, categoryDefinitions),
      };
    });
    return { transactions: updatedTransactions, appliedCount };
  }

  function transactionsToCsv(transactions) {
    const delimiter = ";";
    const columns = [
      "date",
      "description",
      "amount",
      "category",
      "subcategory",
      "accountNumber",
      "destinationAccountNumber",
      "destinationAccountName",
      "transfer",
    ];
    const escapeValue = (value) => {
      const text = String(value == null ? "" : value);
      return text.includes(delimiter) || /["\r\n]/.test(text)
        ? `"${text.replace(/"/g, '""')}"`
        : text;
    };
    const rows = (Array.isArray(transactions) ? transactions : []).map((transaction) => [
      transaction.date,
      transaction.description,
      transaction.amount,
      transaction.category,
      transaction.subcategory,
      transaction.accountNumber,
      transaction.destinationAccountNumber,
      transaction.destinationAccountName,
      transaction.transfer ? "true" : "false",
    ].map(escapeValue).join(delimiter));
    return `\uFEFF${[columns.join(delimiter), ...rows].join("\r\n")}`;
  }

  function parseImport(text, filename, columnMapping) {
    const name = String(filename || "").toLowerCase();
    const format = tableFormat(name);
    if (Array.isArray(text)) return parseTable(text, filename, columnMapping);
    if (format === "xls" || format === "xlsx") {
      try {
        return parseTable(text == null || text === "" ? [] : readExcelRows(text), filename, columnMapping);
      } catch (error) {
        return { transactions: [], categories: [], accounts: [], errors: [{ line: 1, message: `Could not read Excel file: ${error.message}` }] };
      }
    }
    const trimmed = String(text || "").trim();
    if (name && !name.endsWith(".csv") && !name.endsWith(".json")) {
      return {
        transactions: [],
        categories: [],
        accounts: [],
        errors: [{ line: 1, message: `Unsupported file format: ${filename}. Choose a CSV, JSON, or Excel file.` }],
      };
    }
    const looksJson = name.endsWith(".json") || trimmed.startsWith("[") || trimmed.startsWith("{");
    const transactions = [];
    const errors = [];
    const categories = [];
    const accounts = [];

    if (looksJson) {
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch (error) {
        return { transactions, categories, accounts, errors: [{ line: 1, message: `Invalid JSON: ${error.message}` }] };
      }
      const data = jsonRecords(parsed);
      if (data) {
        const firstRecord = data.records.find((record) => record && typeof record === "object" && !Array.isArray(record));
        const headers = firstRecord ? Object.keys(firstRecord) : [];
        const mapping = mappingIndexes(headers, columnMapping);
        errors.push(...mapping.errors);
        if (mapping.errors.length) return { transactions, categories, accounts, errors };
        categories.push(...data.categories.filter((category) => typeof category === "string" || (category && typeof category.name === "string")));
        accounts.push(...data.accounts);
        data.records.forEach((record, index) => {
          let transactionRecord = record;
          if (Array.isArray(columnMapping)) {
            transactionRecord = {};
            headers.forEach((header, columnIndex) => {
              const field = columnMapping[columnIndex];
              if (field) transactionRecord[field] = record && record[header];
            });
          }
          const transaction = normalizeTransaction(transactionRecord, {}, index + 1, errors);
          if (transaction) transactions.push(transaction);
        });
      } else {
        errors.push({ line: 1, message: "JSON must be an array of transactions or an object with a transactions array." });
      }
      return { transactions, categories, accounts, errors };
    }

    const parsedCsv = parseDelimited(String(text || ""), delimiterFor(String(text || "")));
    errors.push(...parsedCsv.errors);
    if (!parsedCsv.rows.length) {
      errors.push({ line: 1, message: "The CSV file is empty." });
      return { transactions, categories, accounts, errors };
    }
    const headers = parsedCsv.rows[0].values;
    if (parsedCsv.invalidLines.has(parsedCsv.rows[0].line)) {
      errors.push({ line: parsedCsv.rows[0].line, message: "The CSV header row is malformed and cannot be used." });
      return { transactions, categories, accounts, errors };
    }
    const mapping = mappingIndexes(headers, columnMapping);
    errors.push(...mapping.errors);
    if (mapping.errors.length) return { transactions, categories, accounts, errors };
    const indexes = mapping.indexes;
    const missingHeaders = ["date", "amount"].filter((field) => indexes[field] < 0);
    if (missingHeaders.length) {
      errors.push({ line: parsedCsv.rows[0].line, message: `Missing required CSV columns: ${missingHeaders.join(", ")}.` });
      return { transactions, categories, accounts, errors };
    }
    parsedCsv.rows.slice(1).forEach((record) => {
      if (parsedCsv.invalidLines.has(record.line)) return;
      if (record.values.every((value) => !String(value).trim())) return;
      const transaction = normalizeTransaction(record.values, indexes, record.line, errors);
      if (transaction) transactions.push(transaction);
    });
    return { transactions, categories, accounts, errors };
  }

  function summarize(transactions) {
    let income = 0;
    let spending = 0;
    let transferCount = 0;
    const spendingByCategory = Object.create(null);
    const spendingBySubcategory = Object.create(null);
    for (const transaction of transactions) {
      if (transaction.transfer) {
        transferCount += 1;
        continue;
      }
      const amount = Number(transaction.amount);
      if (!Number.isFinite(amount)) continue;
      if (amount > 0) income += amount;
      if (amount < 0) {
        const spent = Math.abs(amount);
        spending += spent;
        const category = transaction.category || "Uncategorized";
        spendingByCategory[category] = (spendingByCategory[category] || 0) + spent;
        if (transaction.subcategory) {
          if (!spendingBySubcategory[category]) spendingBySubcategory[category] = Object.create(null);
          spendingBySubcategory[category][transaction.subcategory] =
            (spendingBySubcategory[category][transaction.subcategory] || 0) + spent;
        }
      }
    }
    return { income, spending, balance: income - spending, transferCount, spendingByCategory, spendingBySubcategory };
  }

  function normalizeAccountNumber(value) {
    return String(value || "").replace(/\s+/g, "").toUpperCase();
  }

  function normalizeStartingBalances(value) {
    const balances = {};
    if (!value || typeof value !== "object" || Array.isArray(value)) return balances;
    for (const [year, rawAmount] of Object.entries(value)) {
      if (!/^\d{4}$/.test(year)) continue;
      const amount = parseAmount(rawAmount);
      if (Number.isFinite(amount)) balances[year] = amount;
    }
    return balances;
  }

  function startingBalanceFor(account, year) {
    const value = account && account.startingBalances && account.startingBalances[String(year)];
    const amount = parseAmount(value);
    return Number.isFinite(amount) ? amount : 0;
  }

  function summarizeYear(transactions, year, categoryDefinitions, accounts) {
    const targetYear = Number(year);
    if (!Number.isInteger(targetYear)) throw new TypeError("Year must be an integer.");
    const makeMonthlyAmounts = () => Array(12).fill(0);
    const makeTotals = () => ({ monthly: makeMonthlyAmounts(), total: 0 });
    const categories = new Map();
    const accountRows = [];
    const accountRowsByNumber = new Map();
    for (const account of Array.isArray(accounts) ? accounts : []) {
      const number = String(account && (account.number || account.accountNumber) || "").trim();
      if (!number) continue;
      const key = normalizeAccountNumber(number);
      if (accountRowsByNumber.has(key)) continue;
      const startingBalance = startingBalanceFor(account, targetYear);
      const row = {
        number,
        name: String(account.name || "").trim() || number,
        startingBalance,
        income: 0,
        spending: 0,
        transferBalance: 0,
        balance: startingBalance,
      };
      accountRows.push(row);
      accountRowsByNumber.set(key, row);
    }
    const updateAccountBalance = (row) => {
      row.balance = row.startingBalance + row.income - row.spending + row.transferBalance;
    };
    const ensureCategory = (name) => {
      const label = String(name || "Uncategorized").trim() || "Uncategorized";
      const key = label.toLocaleLowerCase();
      if (!categories.has(key)) {
        categories.set(key, {
          name: label,
          income: makeTotals(),
          spending: makeTotals(),
          subcategories: new Map(),
        });
      }
      return categories.get(key);
    };
    for (const definition of Array.isArray(categoryDefinitions) ? categoryDefinitions : []) {
      const name = typeof definition === "string" ? definition : definition && definition.name;
      if (!name) continue;
      const category = ensureCategory(name);
      for (const subcategoryValue of Array.isArray(definition.subcategories) ? definition.subcategories : []) {
        const subcategoryName = String(typeof subcategoryValue === "string" ? subcategoryValue : subcategoryValue && subcategoryValue.name || "").trim();
        const key = subcategoryName.toLocaleLowerCase();
        if (subcategoryName && !category.subcategories.has(key)) {
          category.subcategories.set(key, { name: subcategoryName, income: makeTotals(), spending: makeTotals() });
        }
      }
    }

    const transactionList = Array.isArray(transactions) ? transactions : [];
    const matchedTransferIndexes = new Set();
    const skipTransferIndexes = new Set();
    const transferCandidates = [];
    transactionList.forEach((transaction, index) => {
      const date = /^(\d{4})-(\d{2})-\d{2}$/.exec(String(transaction.date || ""));
      if (!date || Number(date[1]) !== targetYear) return;
      const month = Number(date[2]) - 1;
      if (month < 0 || month > 11) return;
      const amount = Number(transaction.amount);
      if (!Number.isFinite(amount) || amount === 0) return;
      const source = normalizeAccountNumber(transaction.accountNumber);
      const destination = normalizeAccountNumber(transaction.destinationAccountNumber);
      if (!source || !destination || source === destination) return;
      if (!accountRowsByNumber.has(source) || !accountRowsByNumber.has(destination)) return;
      transferCandidates.push({ index, date: date[0], amount, source, destination });
    });
    for (let left = 0; left < transferCandidates.length; left += 1) {
      const candidate = transferCandidates[left];
      if (matchedTransferIndexes.has(candidate.index)) continue;
      for (let right = left + 1; right < transferCandidates.length; right += 1) {
        const other = transferCandidates[right];
        if (matchedTransferIndexes.has(other.index)) continue;
        const isMirror = candidate.date === other.date
          && candidate.source === other.destination
          && candidate.destination === other.source
          && Math.abs(candidate.amount + other.amount) < 0.000001;
        if (!isMirror) continue;
        matchedTransferIndexes.add(candidate.index);
        matchedTransferIndexes.add(other.index);
        // Keep the negative row when both statements contain the transfer.
        skipTransferIndexes.add(candidate.amount < 0 ? other.index : candidate.index);
        break;
      }
    }

    let transferCount = 0;
    let transferBalance = 0;
    let income = 0;
    let spending = 0;
    for (const [index, transaction] of transactionList.entries()) {
      if (skipTransferIndexes.has(index)) continue;
      const date = /^(\d{4})-(\d{2})-\d{2}$/.exec(String(transaction.date || ""));
      if (!date || Number(date[1]) !== targetYear) continue;
      const month = Number(date[2]) - 1;
      if (month < 0 || month > 11) continue;
      const amount = Number(transaction.amount);
      const hasAmount = Number.isFinite(amount) && amount !== 0;
      const accountRow = accountRowsByNumber.get(normalizeAccountNumber(transaction.accountNumber));
      const destinationRow = accountRowsByNumber.get(normalizeAccountNumber(transaction.destinationAccountNumber));
      const isTransfer = Boolean(transaction.transfer || destinationRow);
      if (isTransfer) {
        transferCount += 1;
        if (hasAmount) {
          // The amount is signed from the source account's perspective.
          if (accountRow) {
            accountRow.transferBalance += amount;
            updateAccountBalance(accountRow);
          }
          if (destinationRow) {
            destinationRow.transferBalance -= amount;
            updateAccountBalance(destinationRow);
          }
          transferBalance += (accountRow ? amount : 0) - (destinationRow ? amount : 0);
        }
        continue;
      }
      if (!hasAmount) continue;
      const kind = amount > 0 ? "income" : "spending";
      const value = Math.abs(amount);
      if (kind === "income") income += value;
      else spending += value;
      if (accountRow) {
        accountRow[kind] += value;
        updateAccountBalance(accountRow);
      }
      const category = ensureCategory(transaction.category);
      category[kind].monthly[month] += value;
      category[kind].total += value;

      const subcategoryName = String(transaction.subcategory || "").trim();
      if (subcategoryName) {
        const key = subcategoryName.toLocaleLowerCase();
        if (!category.subcategories.has(key)) {
          category.subcategories.set(key, { name: subcategoryName, income: makeTotals(), spending: makeTotals() });
        }
        const subcategory = category.subcategories.get(key);
        subcategory[kind].monthly[month] += value;
        subcategory[kind].total += value;
      }
    }

    const startingBalance = accountRows.reduce((total, account) => total + account.startingBalance, 0);
    const toRows = (totals) => ({ monthly: totals.monthly, total: totals.total });
    return {
      year: targetYear,
      months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
      transferCount,
      startingBalance,
      income,
      spending,
      balance: startingBalance + income - spending + transferBalance,
      accounts: accountRows,
      categories: [...categories.values()]
        .sort((left, right) => left.name.localeCompare(right.name))
        .map((category) => ({
          name: category.name,
          income: toRows(category.income),
          spending: toRows(category.spending),
          subcategories: [...category.subcategories.values()]
            .sort((left, right) => left.name.localeCompare(right.name))
            .map((subcategory) => ({
              name: subcategory.name,
              income: toRows(subcategory.income),
              spending: toRows(subcategory.spending),
            })),
        })),
    };
  }

  function yearlyMatrixRows(categories, expandedCategories = []) {
    const rows = [];
    const expandedCategoryNames = expandedCategories instanceof Set ? expandedCategories : new Set(expandedCategories);
    for (const category of Array.isArray(categories) ? categories : []) {
      const categoryRows = [];
      const subcategoryRows = [];
      if (category.income.total > 0) {
        categoryRows.push({ label: "Income", measure: "Income", totals: category.income, rowClass: "year-category-row" });
      }
      if (category.spending.total > 0) {
        categoryRows.push({ label: "Spending", measure: "Spending", totals: category.spending, rowClass: "year-category-row" });
      }
      if (categoryRows.length) {
        categoryRows[0].categoryName = category.name;
        categoryRows[0].categoryRowSpan = categoryRows.length;
      }
      for (const subcategory of category.subcategories) {
        const subcategoryMeasureRows = [];
        if (subcategory.income.total > 0) {
          subcategoryMeasureRows.push({ label: "Income", measure: "Income", totals: subcategory.income, rowClass: "year-subcategory-row" });
        }
        if (subcategory.spending.total > 0) {
          subcategoryMeasureRows.push({ label: "Spending", measure: "Spending", totals: subcategory.spending, rowClass: "year-subcategory-row" });
        }
        if (subcategoryMeasureRows.length) {
          subcategoryMeasureRows[0].categoryName = `${category.name} · ${subcategory.name}`;
          subcategoryMeasureRows[0].categoryRowSpan = subcategoryMeasureRows.length;
          subcategoryMeasureRows[0].isSubcategory = true;
          subcategoryRows.push(...subcategoryMeasureRows);
        }
      }
      if (categoryRows.length) {
        categoryRows[0].hasSubcategories = subcategoryRows.length > 0;
        rows.push(...categoryRows);
      }
      if (expandedCategoryNames.has(category.name)) rows.push(...subcategoryRows);
    }
    return rows;
  }

  function percentageOfTotal(value, total) {
    const amount = Number(value);
    const totalAmount = Number(total);
    if (!Number.isFinite(amount) || !Number.isFinite(totalAmount) || totalAmount <= 0) return 0;
    return (amount / totalAmount) * 100;
  }

  function averageMonthlyAmount(monthlyAmounts) {
    if (!Array.isArray(monthlyAmounts) || !monthlyAmounts.length) return 0;
    return monthlyAmounts.reduce((total, amount) => total + (Number.isFinite(Number(amount)) ? Number(amount) : 0), 0) / monthlyAmounts.length;
  }

  function sortChartEntries(entries, sortBy = "name") {
    const sorted = Array.isArray(entries) ? [...entries] : [];
    return sorted.sort((left, right) => {
      if (sortBy === "amount") {
        const amountDifference = Number(right.amount || 0) - Number(left.amount || 0);
        if (amountDifference) return amountDifference;
      }
      return String(left.name || "").localeCompare(String(right.name || ""));
    });
  }

  return { delimiterFor, parseDelimited, parseDate, readExcelRows, inspectImport, parseImport, resolveCategory, applyCategoryRules, reapplyCategoryRules, transactionsToCsv, summarize, summarizeYear, yearlyMatrixRows, percentageOfTotal, averageMonthlyAmount, sortChartEntries, normalizeStartingBalances };
});
