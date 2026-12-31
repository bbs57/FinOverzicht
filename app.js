"use strict";

const $ = (selector) => document.querySelector(selector);
const state = {
  transactions: [],
  categories: [{ name: "Uncategorized", subcategories: [] }],
  accounts: [],
  categoryRules: [],
  pendingImport: null,
  importDraft: null,
  activeEditId: null,
  isAddingNew: false,
  directoryHandle: null,
  yearlyYear: null,
  yearlyDrillCategory: "",
  yearlyChartSort: "name",
  yearlyExpandedCategories: new Set(),
  editingCategory: null,
  editingSubcategory: null,
  editingParent: null,
};

const currencylessNumber = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function makeId() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") return window.crypto.randomUUID();
  return `tx-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function showNotice(message, isError) {
  const notice = $("#app-message");
  notice.textContent = message;
  notice.hidden = false;
  notice.classList.toggle("is-error", Boolean(isError));
}

function formatAmount(amount) {
  return currencylessNumber.format(Number(amount) || 0);
}

function addCell(row, text, className) {
  const cell = document.createElement("td");
  cell.textContent = text;
  if (className) cell.className = className;
  row.append(cell);
  return cell;
}

function normalizeCategoryDefinitions(values) {
  const categories = [];
  for (const value of Array.isArray(values) ? values : []) {
    const name = String(typeof value === "string" ? value : value && value.name || "").trim();
    if (!name) continue;
    let category = categories.find((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (!category) {
      category = { name, subcategories: [] };
      categories.push(category);
    }
    const subcategories = value && typeof value === "object" ? value.subcategories : [];
    for (const item of Array.isArray(subcategories) ? subcategories : []) {
      const subcategory = String(typeof item === "string" ? item : item && item.name || "").trim();
      if (subcategory && !category.subcategories.some((existing) => existing.toLocaleLowerCase() === subcategory.toLocaleLowerCase())) {
        category.subcategories.push(subcategory);
      }
    }
  }
  if (!categories.some((category) => category.name.toLocaleLowerCase() === "uncategorized")) {
    categories.unshift({ name: "Uncategorized", subcategories: [] });
  }
  return categories;
}

function mergeCategory(value, subcategoryValue) {
  const categoryValue = typeof value === "string" ? value : value && value.name;
  const subcategory = subcategoryValue || value && typeof value === "object" && value.subcategory;
  const name = String(categoryValue || "").trim() || "Uncategorized";
  let category = state.categories.find((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  if (!category) {
    category = { name, subcategories: [] };
    state.categories.push(category);
  }
  const childName = String(subcategory || "").trim();
  const canonicalSubcategory = childName
    ? category.subcategories.find((item) => item.toLocaleLowerCase() === childName.toLocaleLowerCase()) || childName
    : "";
  if (canonicalSubcategory && !category.subcategories.includes(canonicalSubcategory)) category.subcategories.push(canonicalSubcategory);
  if (value && typeof value === "object") {
    for (const child of Array.isArray(value.subcategories) ? value.subcategories : []) {
      const name = String(typeof child === "string" ? child : child && child.name || "").trim();
      if (name && !category.subcategories.some((existing) => existing.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        category.subcategories.push(name);
      }
    }
  }
  return { category: category.name, subcategory: canonicalSubcategory };
}

function categoryDisplay(transaction) {
  return transaction.subcategory ? `${transaction.category} · ${transaction.subcategory}` : transaction.category;
}

function importedCategoryDisplay(transaction) {
  return categoryDisplay(FinanceCore.resolveCategory(transaction.category, transaction.subcategory, state.categories));
}

function normalizeAccountNumber(value) {
  return String(value || "").replace(/\s+/g, "").toUpperCase();
}

function maskedAccountNumber(value) {
  const visible = String(value || "").replace(/[^a-z\d]/gi, "").slice(-4);
  return visible ? `••••${visible}` : "number not provided";
}

function accountFor(number) {
  const normalized = normalizeAccountNumber(number);
  return state.accounts.find((account) => normalizeAccountNumber(account.number) === normalized);
}

function availableAccounts() {
  const accounts = [...state.accounts];
  for (const account of state.pendingImport ? state.pendingImport.accounts : []) {
    if (account && account.number && !accounts.some((item) => normalizeAccountNumber(item.number) === normalizeAccountNumber(account.number))) {
      accounts.push(account);
    }
  }
  return accounts;
}

function accountDisplay(number) {
  if (!number) return "Unassigned";
  const imported = (state.pendingImport ? state.pendingImport.accounts : []).find(
    (account) => account && normalizeAccountNumber(account.number) === normalizeAccountNumber(number),
  );
  return accountFor(number)?.name || imported?.name || `Account ${maskedAccountNumber(number)}`;
}

function transferToDisplay(transaction) {
  return transaction.destinationAccountName || "—";
}

function mergeAccount(value) {
  if (!value || typeof value !== "object") return null;
  const number = String(value.number || value.accountNumber || "").trim();
  if (!number) return null;
  const name = String(value.name || "").trim() || `Account ${maskedAccountNumber(number)}`;
  const startingBalances = FinanceCore.normalizeStartingBalances(value.startingBalances);
  const hasStartingBalances = Object.keys(startingBalances).length > 0;
  const existing = accountFor(number);
  if (existing) {
    if (value.name) existing.name = name;
    if (hasStartingBalances) existing.startingBalances = { ...(existing.startingBalances || {}), ...startingBalances };
    return existing;
  }
  const account = { number, name };
  if (hasStartingBalances) account.startingBalances = startingBalances;
  state.accounts.push(account);
  return account;
}

function ensureAccount(number) {
  return number ? mergeAccount({ number }) : null;
}

function renderSummary() {
  const summary = FinanceCore.summarize(state.transactions);
  $("#summary-income").textContent = formatAmount(summary.income);
  $("#summary-spending").textContent = formatAmount(summary.spending);
  $("#summary-balance").textContent = formatAmount(summary.balance);
  $("#summary-balance").classList.toggle("negative", summary.balance < 0);
  $("#summary-count").textContent = String(state.transactions.length);
  $("#summary-transfer-note").textContent = `${summary.transferCount} marked transfer ${summary.transferCount === 1 ? "record" : "records"} excluded`;

  const breakdown = $("#category-breakdown");
  breakdown.replaceChildren();
  const entries = Object.entries(summary.spendingByCategory).sort((left, right) => right[1] - left[1]);
  if (!entries.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "Spending categories will appear here.";
    breakdown.append(empty);
    return;
  }
  const maximum = entries[0][1];
  for (const [name, amount] of entries) {
    const item = document.createElement("div");
    item.className = "breakdown-row";
    const line = document.createElement("div");
    line.className = "breakdown-line";
    const label = document.createElement("span");
    label.textContent = name;
    const value = document.createElement("strong");
    value.textContent = formatAmount(amount);
    line.append(label, value);
    const track = document.createElement("div");
    track.className = "breakdown-track";
    const fill = document.createElement("div");
    fill.className = "breakdown-fill";
    fill.style.width = `${Math.max(2, (amount / maximum) * 100)}%`;
    track.append(fill);
    item.append(line, track);
    breakdown.append(item);
    const children = Object.entries(summary.spendingBySubcategory[name] || {}).sort((left, right) => right[1] - left[1]);
    for (const [subcategory, subAmount] of children) {
      const child = document.createElement("div");
      child.className = "breakdown-child";
      const childName = document.createElement("span");
      childName.textContent = subcategory;
      const childValue = document.createElement("strong");
      childValue.textContent = formatAmount(subAmount);
      child.append(childName, childValue);
      breakdown.append(child);
    }
  }
}

function yearlyYears() {
  const years = new Set(state.transactions
    .map((transaction) => /^(\d{4})-\d{2}-\d{2}$/.exec(String(transaction.date || "")))
    .filter(Boolean)
    .map((match) => Number(match[1])));
  for (const account of state.accounts) {
    for (const year of Object.keys(account.startingBalances || {})) {
      if (/^\d{4}$/.test(year)) years.add(Number(year));
    }
  }
  return [...years].sort((left, right) => right - left);
}

function showYearlyChartTooltip(tooltip, text, x, y) {
  tooltip.textContent = text;
  tooltip.hidden = false;
  const bounds = tooltip.getBoundingClientRect();
  tooltip.style.left = `${Math.max(8, Math.min(x + 12, window.innerWidth - bounds.width - 8))}px`;
  tooltip.style.top = `${Math.max(8, Math.min(y + 12, window.innerHeight - bounds.height - 8))}px`;
}

function renderYearlyOverview() {
  const years = yearlyYears();
  const fallbackYear = years[0] || new Date().getFullYear();
  if (!years.includes(state.yearlyYear)) state.yearlyYear = fallbackYear;
  const yearSelect = $("#yearly-year");
  yearSelect.replaceChildren();
  for (const year of years.length ? years : [fallbackYear]) yearSelect.add(new Option(String(year), String(year)));
  yearSelect.value = String(state.yearlyYear);

  const summary = FinanceCore.summarizeYear(state.transactions, state.yearlyYear, state.categories, state.accounts);
  const spending = summary.categories.filter((category) => category.spending.total > 0);
  if (!spending.some((category) => category.name === state.yearlyDrillCategory)) state.yearlyDrillCategory = "";
  const drillCategory = state.yearlyDrillCategory
    ? spending.find((category) => category.name === state.yearlyDrillCategory)
    : null;

  $("#yearly-income-total").textContent = formatAmount(summary.income);
  $("#yearly-spending-total").textContent = formatAmount(summary.spending);
  $("#yearly-transfer-note").textContent = `${summary.transferCount} internal transfer ${summary.transferCount === 1 ? "record" : "records"} excluded from income/spending; included in current balances`;
  $("#yearly-starting-total").textContent = formatAmount(summary.startingBalance);
  $("#yearly-balance-total").textContent = formatAmount(summary.balance);
  $("#yearly-balance-total").classList.toggle("negative", summary.balance < 0);
  renderYearlyBalances(summary);

  const body = $("#yearly-matrix-rows");
  body.replaceChildren();
  for (const matrixRow of FinanceCore.yearlyMatrixRows(summary.categories, state.yearlyExpandedCategories)) {
    const row = document.createElement("tr");
    row.className = matrixRow.rowClass;
    if (matrixRow.categoryName && !matrixRow.isSubcategory) row.classList.add("year-category-start");
    if (matrixRow.categoryName) {
      const categoryCell = document.createElement("th");
      categoryCell.scope = "row";
      categoryCell.rowSpan = matrixRow.categoryRowSpan;
      if (matrixRow.isSubcategory) {
        categoryCell.textContent = matrixRow.categoryName;
        categoryCell.classList.add("year-subcategory-label");
      } else {
        categoryCell.classList.add("year-category-label");
        if (matrixRow.hasSubcategories) {
          const expanded = state.yearlyExpandedCategories.has(matrixRow.categoryName);
          const toggle = document.createElement("button");
          toggle.type = "button";
          toggle.className = "year-category-toggle";
          toggle.dataset.categoryName = matrixRow.categoryName;
          toggle.setAttribute("aria-expanded", String(expanded));
          toggle.setAttribute("aria-label", `${expanded ? "Collapse" : "Expand"} ${matrixRow.categoryName} subcategories`);
          const indicator = document.createElement("span");
          indicator.className = "year-category-toggle-indicator";
          indicator.setAttribute("aria-hidden", "true");
          indicator.textContent = expanded ? "▾" : "▸";
          const label = document.createElement("span");
          label.textContent = matrixRow.categoryName;
          toggle.append(indicator, label);
          toggle.addEventListener("click", () => {
            if (state.yearlyExpandedCategories.has(matrixRow.categoryName)) {
              state.yearlyExpandedCategories.delete(matrixRow.categoryName);
            } else {
              state.yearlyExpandedCategories.add(matrixRow.categoryName);
            }
            renderYearlyOverview();
            const replacement = [...body.querySelectorAll(".year-category-toggle")]
              .find((button) => button.dataset.categoryName === matrixRow.categoryName);
            replacement?.focus();
            $("#yearly-view-status").textContent = `${expanded ? "Collapsed" : "Expanded"} ${matrixRow.categoryName} subcategories for ${state.yearlyYear}.`;
          });
          categoryCell.append(toggle);
        } else {
          categoryCell.textContent = matrixRow.categoryName;
        }
      }
      row.append(categoryCell);
    }
    const measureCell = document.createElement("td");
    measureCell.className = `year-measure year-measure-${matrixRow.measure.toLocaleLowerCase()}`;
    measureCell.textContent = matrixRow.label;
    row.append(measureCell);
    for (const amount of matrixRow.totals.monthly) {
      const cell = document.createElement("td");
      cell.className = "numeric";
      cell.textContent = formatAmount(amount);
      row.append(cell);
    }
    const totalCell = document.createElement("td");
    totalCell.className = "numeric year-total-cell";
    totalCell.textContent = formatAmount(matrixRow.totals.total);
    row.append(totalCell);
    body.append(row);
  }
  $("#yearly-empty-note").hidden = state.transactions.some((transaction) =>
    !transaction.transfer && String(transaction.date || "").startsWith(`${state.yearlyYear}-`));
  renderYearlyPie(summary, drillCategory);
  renderYearlyMonthlyBar(summary, drillCategory);
}

function renderYearlyBalances(summary) {
  $("#yearly-balance-year").textContent = String(state.yearlyYear);
  const rows = $("#yearly-balance-rows");
  rows.replaceChildren();
  const accounts = Array.isArray(summary.accounts) ? summary.accounts : [];
  $("#yearly-balances-empty").hidden = accounts.length > 0;
  $("#save-yearly-balances").disabled = accounts.length === 0;
  for (const account of accounts) {
    const row = document.createElement("div");
    row.className = "yearly-balance-row";
    const identity = document.createElement("div");
    identity.className = "yearly-balance-account";
    const name = document.createElement("strong");
    name.textContent = account.name;
    const number = document.createElement("span");
    number.textContent = maskedAccountNumber(account.number);
    identity.append(name, number);

    const label = document.createElement("label");
    label.className = "yearly-balance-input-label";
    const input = document.createElement("input");
    input.className = "yearly-balance-input";
    input.type = "text";
    input.inputMode = "decimal";
    input.value = String(account.startingBalance);
    input.dataset.accountNumber = account.number;
    input.setAttribute("aria-label", `Starting balance for ${account.name} in ${state.yearlyYear}`);
    label.append(input);

    const result = document.createElement("div");
    result.className = "yearly-balance-result";
    const resultLabel = document.createElement("span");
    resultLabel.textContent = "Current balance";
    const resultValue = document.createElement("strong");
    resultValue.textContent = formatAmount(account.balance);
    resultValue.classList.toggle("negative", account.balance < 0);
    result.append(resultLabel, resultValue);
    row.append(identity, label, result);
    rows.append(row);
  }
}

function piePath(cx, cy, radius, startAngle, endAngle) {
  const startX = cx + radius * Math.cos(startAngle);
  const startY = cy + radius * Math.sin(startAngle);
  const endX = cx + radius * Math.cos(endAngle);
  const endY = cy + radius * Math.sin(endAngle);
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  return `M ${cx} ${cy} L ${startX} ${startY} A ${radius} ${radius} 0 ${largeArc} 1 ${endX} ${endY} Z`;
}

function renderYearlyPie(summary, drillCategory) {
  const svg = $("#yearly-pie-chart");
  const legend = $("#yearly-chart-legend");
  const empty = $("#yearly-chart-empty");
  const tooltip = $("#yearly-chart-tooltip");
  const back = $("#yearly-chart-back");
  svg.replaceChildren();
  legend.replaceChildren();
  tooltip.hidden = true;
  back.hidden = !drillCategory;
  const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
  title.id = "yearly-chart-svg-title";
  const description = document.createElementNS("http://www.w3.org/2000/svg", "desc");
  description.id = "yearly-chart-svg-description";
  svg.setAttribute("aria-labelledby", `${title.id} ${description.id}`);

  let entries;
  let chartTitle;
  let total;
  if (drillCategory) {
    chartTitle = `${drillCategory.name} subcategory spending · ${summary.year}`;
    entries = drillCategory.subcategories
      .filter((subcategory) => subcategory.spending.total > 0)
      .map((subcategory) => ({ name: subcategory.name, amount: subcategory.spending.total }));
    const subcategorySpending = entries.reduce((sum, entry) => sum + entry.amount, 0);
    const uncategorizedSpending = Math.max(0, drillCategory.spending.total - subcategorySpending);
    if (uncategorizedSpending > 0) entries.push({ name: "No subcategory", amount: uncategorizedSpending });
    total = drillCategory.spending.total;
  } else {
    chartTitle = `Spending by category · ${summary.year}`;
    entries = summary.categories
      .filter((category) => category.spending.total > 0)
      .map((category) => ({ name: category.name, amount: category.spending.total }));
    total = entries.reduce((sum, entry) => sum + entry.amount, 0);
  }
  entries = FinanceCore.sortChartEntries(entries, state.yearlyChartSort);
  $("#yearly-chart-sort").value = state.yearlyChartSort;
  $("#yearly-chart-title").textContent = chartTitle;
  $("#yearly-chart-total").textContent = total > 0 ? formatAmount(total) : "";

  if (!entries.length || total <= 0) {
    title.textContent = chartTitle;
    description.textContent = "No spending is available for this chart.";
    svg.append(title, description);
    empty.hidden = false;
    empty.textContent = "No spending to chart for this selection.";
    return;
  }

  empty.hidden = true;
  description.textContent = `Spending total ${formatAmount(total)}. Use a slice or its legend button to explore.`;
  svg.append(title, description);
  const colors = ["#1b7658", "#5c9b78", "#84b89a", "#b47527", "#cf9652", "#71849b", "#9aa9b9", "#8a719f", "#bd8290", "#64756c"];
  let angle = -Math.PI / 2;
  const cx = 100;
  const cy = 100;
  const radius = 92;
  const showTooltip = (entry, x, y) => {
    const percentage = FinanceCore.percentageOfTotal(entry.amount, total).toFixed(1);
    showYearlyChartTooltip(tooltip, `${entry.name}: ${formatAmount(entry.amount)} · ${percentage}%`, x, y);
  };
  const activateEntry = (entry) => {
    if (!drillCategory) {
      state.yearlyDrillCategory = entry.name;
      renderYearlyOverview();
      $("#yearly-view-status").textContent = `Showing ${entry.name} subcategory spending for ${summary.year}.`;
    }
  };
  entries.forEach((entry, index) => {
    const startAngle = angle;
    const endAngle = angle + (entry.amount / total) * Math.PI * 2;
    angle = endAngle;
    const color = colors[index % colors.length];
    let slice;
    if (entries.length === 1) {
      slice = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      slice.setAttribute("cx", String(cx));
      slice.setAttribute("cy", String(cy));
      slice.setAttribute("r", String(radius));
    } else {
      slice = document.createElementNS("http://www.w3.org/2000/svg", "path");
      slice.setAttribute("d", piePath(cx, cy, radius, startAngle, endAngle));
    }
    slice.setAttribute("fill", color);
    slice.setAttribute("stroke", "#ffffff");
    slice.setAttribute("stroke-width", "2");
    slice.setAttribute("role", "button");
    slice.setAttribute("tabindex", "0");
    const percentage = FinanceCore.percentageOfTotal(entry.amount, total).toFixed(1);
    slice.setAttribute("aria-label", `${entry.name}: ${formatAmount(entry.amount)}, ${percentage}%${drillCategory ? "" : ". View subcategories"}`);
    slice.setAttribute("aria-describedby", tooltip.id);
    slice.addEventListener("pointerenter", (event) => showTooltip(entry, event.clientX, event.clientY));
    slice.addEventListener("pointermove", (event) => showTooltip(entry, event.clientX, event.clientY));
    slice.addEventListener("pointerleave", () => { tooltip.hidden = true; });
    slice.addEventListener("focus", () => {
      const bounds = slice.getBoundingClientRect();
      showTooltip(entry, bounds.left + bounds.width / 2, bounds.top);
    });
    slice.addEventListener("blur", () => { tooltip.hidden = true; });
    const activate = () => activateEntry(entry);
    slice.addEventListener("click", activate);
    slice.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        activate();
      }
    });
    svg.append(slice);

    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "year-chart-legend-button";
    button.disabled = Boolean(drillCategory);
    const swatch = document.createElement("span");
    swatch.className = "year-chart-swatch";
    swatch.style.backgroundColor = color;
    swatch.setAttribute("aria-hidden", "true");
    const label = document.createElement("span");
    label.textContent = entry.name;
    const value = document.createElement("strong");
    value.textContent = `${formatAmount(entry.amount)} · ${((entry.amount / total) * 100).toFixed(1)}%`;
    button.append(swatch, label, value);
    button.addEventListener("click", () => activateEntry(entry));
    item.append(button);
    legend.append(item);
  });
}

function renderYearlyMonthlyBar(summary, drillCategory) {
  const svg = $("#yearly-monthly-bar-chart");
  const subtitle = $("#yearly-monthly-bar-subtitle");
  const empty = $("#yearly-monthly-bar-empty");
  const tooltip = $("#yearly-chart-tooltip");
  svg.replaceChildren();

  const months = summary.months;
  let incomeMonthly;
  let spendingMonthly;
  if (drillCategory) {
    incomeMonthly = drillCategory.income.monthly;
    spendingMonthly = drillCategory.spending.monthly;
    subtitle.textContent = `${drillCategory.name} · ${summary.year}`;
  } else {
    incomeMonthly = Array(12).fill(0);
    spendingMonthly = Array(12).fill(0);
    for (const category of summary.categories) {
      for (let m = 0; m < 12; m += 1) {
        incomeMonthly[m] += category.income.monthly[m];
        spendingMonthly[m] += category.spending.monthly[m];
      }
    }
    subtitle.textContent = `All categories · ${summary.year}`;
  }

  const hasData = incomeMonthly.some((v) => v > 0) || spendingMonthly.some((v) => v > 0);
  if (!hasData) {
    empty.hidden = false;
    subtitle.textContent = "";
    return;
  }
  empty.hidden = true;

  const W = 600;
  const H = 180;
  const padLeft = 36;
  const padRight = 8;
  const padTop = 12;
  const padBottom = 24;
  const chartW = W - padLeft - padRight;
  const chartH = H - padTop - padBottom;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "group");

  const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
  title.id = "yearly-monthly-bar-svg-title";
  const desc = document.createElementNS("http://www.w3.org/2000/svg", "desc");
  desc.id = "yearly-monthly-bar-svg-desc";
  desc.textContent = "Grouped bars show monthly income and spending. Dashed lines show each measure's average across all 12 months, including months with no activity.";
  svg.append(title, desc);

  const maxValue = Math.max(...incomeMonthly, ...spendingMonthly, 1);
  const incomeAverage = FinanceCore.averageMonthlyAmount(incomeMonthly);
  const spendingAverage = FinanceCore.averageMonthlyAmount(spendingMonthly);
  const groupW = chartW / 12;
  const barW = Math.min(14, groupW / 3);
  const barGap = 2;
  const addBarTooltip = (rect, label, amount) => {
    const text = `${label}: ${formatAmount(amount)}`;
    rect.setAttribute("tabindex", "0");
    rect.setAttribute("aria-label", text);
    rect.setAttribute("aria-describedby", tooltip.id);
    const show = (event) => showYearlyChartTooltip(tooltip, text, event.clientX, event.clientY);
    rect.addEventListener("pointerenter", show);
    rect.addEventListener("pointermove", show);
    rect.addEventListener("pointerleave", () => { tooltip.hidden = true; });
    rect.addEventListener("focus", () => {
      const bounds = rect.getBoundingClientRect();
      showYearlyChartTooltip(tooltip, text, bounds.left + bounds.width / 2, bounds.top);
    });
    rect.addEventListener("blur", () => { tooltip.hidden = true; });
  };

  // Y-axis grid lines and labels
  const gridColor = "#e5e9e4";
  const labelColor = "#87938b";
  for (let i = 0; i <= 4; i += 1) {
    const value = (maxValue / 4) * i;
    const y = padTop + chartH - (value / maxValue) * chartH;
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", String(padLeft));
    line.setAttribute("y1", String(y));
    line.setAttribute("x2", String(W - padRight));
    line.setAttribute("y2", String(y));
    line.setAttribute("stroke", gridColor);
    line.setAttribute("stroke-width", "1");
    svg.append(line);
    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("x", String(padLeft - 4));
    label.setAttribute("y", String(y + 3));
    label.setAttribute("text-anchor", "end");
    label.setAttribute("font-size", "8");
    label.setAttribute("fill", labelColor);
    label.textContent = formatAmount(value);
    svg.append(label);
  }

  // Bars
  for (let m = 0; m < 12; m += 1) {
    const groupX = padLeft + m * groupW;
    const centerX = groupX + groupW / 2;

    const incomeVal = incomeMonthly[m];
    const spendingVal = spendingMonthly[m];
    const incomeH = (incomeVal / maxValue) * chartH;
    const spendingH = (spendingVal / maxValue) * chartH;
    const baseY = padTop + chartH;

    // Income bar (left)
    if (incomeVal > 0) {
      const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      rect.setAttribute("x", String(centerX - barW - barGap / 2));
      rect.setAttribute("y", String(baseY - incomeH));
      rect.setAttribute("width", String(barW));
      rect.setAttribute("height", String(incomeH));
      rect.setAttribute("fill", "#1b7658");
      rect.setAttribute("rx", "2");
      addBarTooltip(rect, `${months[m]} income`, incomeVal);
      svg.append(rect);
    }

    // Spending bar (right)
    if (spendingVal > 0) {
      const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      rect.setAttribute("x", String(centerX + barGap / 2));
      rect.setAttribute("y", String(baseY - spendingH));
      rect.setAttribute("width", String(barW));
      rect.setAttribute("height", String(spendingH));
      rect.setAttribute("fill", "#a64d45");
      rect.setAttribute("rx", "2");
      addBarTooltip(rect, `${months[m]} spending`, spendingVal);
      svg.append(rect);
    }

    // Month label
    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
    label.setAttribute("x", String(centerX));
    label.setAttribute("y", String(H - 8));
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("font-size", "9");
    label.setAttribute("fill", labelColor);
    label.textContent = months[m];
    svg.append(label);
  }

  const baseY = padTop + chartH;
  for (const [label, average, color] of [
    ["Income average", incomeAverage, "#1b7658"],
    ["Spending average", spendingAverage, "#a64d45"],
  ]) {
    const y = baseY - (average / maxValue) * chartH;
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", String(padLeft));
    line.setAttribute("y1", String(y));
    line.setAttribute("x2", String(W - padRight));
    line.setAttribute("y2", String(y));
    line.setAttribute("stroke", color);
    line.setAttribute("stroke-width", "1.5");
    line.setAttribute("stroke-dasharray", "5 3");
    line.setAttribute("pointer-events", "none");
    line.setAttribute("aria-label", `${label}: ${formatAmount(average)} per month`);
    const lineTitle = document.createElementNS("http://www.w3.org/2000/svg", "title");
    lineTitle.textContent = `${label}: ${formatAmount(average)} per month`;
    line.append(lineTitle);
    svg.append(line);
  }
}

function renderCategoryControls() {
  const filter = $("#category-filter");
  const previousFilter = filter.value;
  filter.replaceChildren(new Option("All categories", ""));
  for (const category of state.categories) filter.add(new Option(category.name, JSON.stringify([category.name, ""])));
  for (const category of state.categories) {
    if (!category.subcategories.length) continue;
    const group = document.createElement("optgroup");
    group.label = `${category.name} subcategories`;
    for (const subcategory of category.subcategories) {
      group.append(new Option(`${category.name} · ${subcategory}`, JSON.stringify([category.name, subcategory])));
    }
    filter.append(group);
  }
  filter.value = [...filter.options].some((option) => option.value === previousFilter) ? previousFilter : "";

  const editCategory = $("#edit-category");
  const editing = state.transactions.find((transaction) => transaction.id === state.activeEditId);
  const previousEditCategory = editCategory.value;
  editCategory.replaceChildren();
  for (const category of state.categories) editCategory.add(new Option(category.name, category.name));
  editCategory.value = editing ? editing.category : previousEditCategory;
  renderSubcategoryOptions(editCategory.value, editing && editing.subcategory);

  const parentSelect = $("#new-category-parent");
  const previousParent = parentSelect.value;
  parentSelect.replaceChildren(new Option("New top-level category", ""));
  for (const category of state.categories) parentSelect.add(new Option(`Subcategory of ${category.name}`, category.name));
  parentSelect.value = state.categories.some((category) => category.name === previousParent) ? previousParent : "";

  const list = $("#category-list");
  list.replaceChildren();
  for (const category of state.categories) {
    const count = state.transactions.filter((transaction) => transaction.category === category.name).length;
    const hasRules = state.categoryRules.some((rule) => rule.category === category.name);
    const canEdit = category.name !== "Uncategorized";
    const parentItem = createMasterListItem(category.name, count, category.name === "Uncategorized" || Boolean(category.subcategories.length) || hasRules, () => {
      if (count || category.subcategories.length || hasRules || category.name === "Uncategorized") return;
      state.categories = state.categories.filter((candidate) => candidate !== category);
      renderAll();
      showNotice(`Removed category “${category.name}”. Save or download a backup to keep this change.`);
    }, false, canEdit ? () => enterCategoryEditMode(category.name, "") : null);
    list.append(parentItem);
    for (const subcategory of category.subcategories) {
      const subCount = state.transactions.filter((transaction) => transaction.category === category.name && transaction.subcategory === subcategory).length;
      const usedByRule = state.categoryRules.some((rule) => rule.category === category.name && rule.subcategory === subcategory);
      const childItem = createMasterListItem(subcategory, subCount, usedByRule, () => {
        if (subCount || usedByRule) return;
        category.subcategories = category.subcategories.filter((candidate) => candidate !== subcategory);
        renderAll();
        showNotice(`Removed subcategory “${category.name} · ${subcategory}”. Save or download a backup to keep this change.`);
      }, true, () => enterCategoryEditMode(category.name, subcategory));
      list.append(childItem);
    }
  }
}

function createMasterListItem(name, count, alwaysDisabled, onRemove, isChild, onEdit) {
  const item = document.createElement("li");
  if (isChild) item.className = "category-subrow";
  const label = document.createElement("span");
  label.className = "category-name";
  label.textContent = name;
  const meta = document.createElement("span");
  meta.className = "category-meta";
  const countLabel = document.createElement("span");
  countLabel.className = "category-count";
  countLabel.textContent = String(count);
  const edit = document.createElement("button");
  edit.className = "edit-category";
  edit.type = "button";
  edit.textContent = "✎";
  edit.setAttribute("aria-label", `Edit ${name}`);
  edit.title = "Edit";
  if (onEdit) edit.addEventListener("click", onEdit);
  else edit.disabled = true;
  const remove = document.createElement("button");
  remove.className = "remove-category";
  remove.type = "button";
  remove.textContent = "×";
  remove.setAttribute("aria-label", `Remove ${name}`);
  remove.title = count ? "Reassign transactions first" : "Remove";
  remove.disabled = alwaysDisabled || count > 0;
  remove.addEventListener("click", onRemove);
  meta.append(countLabel, edit, remove);
  item.append(label, meta);
  return item;
}

function renderSubcategoryOptions(categoryName, selectedValue) {
  const select = $("#edit-subcategory");
  select.replaceChildren(new Option("No subcategory", ""));
  const category = state.categories.find((item) => item.name === categoryName);
  for (const subcategory of category ? category.subcategories : []) select.add(new Option(subcategory, subcategory));
  select.value = category && category.subcategories.includes(selectedValue) ? selectedValue : "";
}

function renderRuleSubcategories(categoryName, selectedValue) {
  const select = $("#rule-target-subcategory");
  select.replaceChildren(new Option("No subcategory", ""));
  const category = state.categories.find((item) => item.name === categoryName);
  for (const subcategory of category ? category.subcategories : []) select.add(new Option(subcategory, subcategory));
  select.value = category && category.subcategories.includes(selectedValue) ? selectedValue : "";
}

function ruleConditionText(rule) {
  if (rule.type === "destinationAccountNumber") return `Destination account number matches “${rule.value}”`;
  if (rule.type === "destinationAccountName") return `Destination name contains “${rule.value}”`;
  if (rule.type === "descriptionContains") return `Description contains “${rule.value}”`;
  return `Imported category contains “${rule.value}”`;
}

function renderCategoryRuleList() {
  const list = $("#category-rule-list");
  list.replaceChildren();
  $("#category-rules-empty").hidden = state.categoryRules.length > 0;
  state.categoryRules.forEach((rule, index) => {
    const item = document.createElement("li");
    item.className = "category-rule-item";
    item.dataset.ruleId = rule.id;
    item.draggable = true;
    item.tabIndex = -1;

    const position = document.createElement("span");
    position.className = "rule-position";
    position.textContent = String(index + 1);
    const details = document.createElement("div");
    details.className = "rule-details";
    const condition = document.createElement("strong");
    condition.textContent = ruleConditionText(rule);
    const target = document.createElement("span");
    target.textContent = `Assign to ${rule.subcategory ? `${rule.category} · ${rule.subcategory}` : rule.category}`;
    details.append(condition, target);

    const actions = document.createElement("div");
    actions.className = "rule-actions";
    const up = document.createElement("button");
    up.type = "button";
    up.textContent = "↑";
    up.title = "Move up";
    up.setAttribute("aria-label", `Move rule ${index + 1} up`);
    up.disabled = index === 0;
    up.addEventListener("click", () => moveCategoryRule(rule.id, -1));
    const down = document.createElement("button");
    down.type = "button";
    down.textContent = "↓";
    down.title = "Move down";
    down.setAttribute("aria-label", `Move rule ${index + 1} down`);
    down.disabled = index === state.categoryRules.length - 1;
    down.addEventListener("click", () => moveCategoryRule(rule.id, 1));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.title = "Remove rule";
    remove.setAttribute("aria-label", `Remove rule ${index + 1}: ${ruleConditionText(rule)}`);
    remove.addEventListener("click", () => {
      state.categoryRules = state.categoryRules.filter((candidate) => candidate.id !== rule.id);
      renderAll();
      showNotice("Removed category rule. Save to your data folder or download a backup to keep this change.");
    });
    actions.append(up, down, remove);
    item.append(position, details, actions);
    list.append(item);
  });
}

function renderCategoryRuleControls() {
  const category = $("#rule-target-category");
  const selectedCategory = category.value;
  category.replaceChildren(new Option("Choose a category", ""));
  for (const item of state.categories) category.add(new Option(item.name, item.name));
  category.value = state.categories.some((item) => item.name === selectedCategory)
    ? selectedCategory
    : state.categories[0]?.name || "";
  renderRuleSubcategories(category.value, $("#rule-target-subcategory").value);
  renderCategoryRuleList();
}

function moveCategoryRule(ruleId, offset) {
  const from = state.categoryRules.findIndex((rule) => rule.id === ruleId);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= state.categoryRules.length) return;
  const [rule] = state.categoryRules.splice(from, 1);
  state.categoryRules.splice(to, 0, rule);
  renderCategoryRuleList();
  const item = $("#category-rule-list").children[to];
  item.focus();
  $("#rule-reorder-status").textContent = `Rule moved to position ${to + 1}.`;
  showNotice("Rule order updated. Save to your data folder or download a backup to keep this change.");
}

function moveCategoryRuleBefore(sourceId, targetId) {
  if (!sourceId || sourceId === targetId) return;
  const sourceIndex = state.categoryRules.findIndex((rule) => rule.id === sourceId);
  if (sourceIndex < 0) return;
  const [rule] = state.categoryRules.splice(sourceIndex, 1);
  const targetIndex = state.categoryRules.findIndex((candidate) => candidate.id === targetId);
  state.categoryRules.splice(targetIndex < 0 ? state.categoryRules.length : targetIndex, 0, rule);
  renderCategoryRuleList();
  $("#rule-reorder-status").textContent = `Rule moved to position ${state.categoryRules.indexOf(rule) + 1}.`;
  showNotice("Rule order updated. Save to your data folder or download a backup to keep this change.");
}

function updateRuleMatchHelp() {
  const type = $("#rule-match-type").value;
  if (type === "destinationAccountNumber") {
    $("#rule-match-help").textContent = "Matches the destination account number exactly, ignoring spaces and letter case.";
    $("#rule-match-value").placeholder = "Destination account number";
  } else if (type === "destinationAccountName") {
    $("#rule-match-help").textContent = "Matches this text anywhere in the imported destination name, without regard to letter case. The rule text is trimmed.";
    $("#rule-match-value").placeholder = "Imported destination name";
  } else if (type === "descriptionContains") {
    $("#rule-match-help").textContent = "Matches this text anywhere in the transaction description, without regard to letter case.";
    $("#rule-match-value").placeholder = "Text in description";
  } else {
    $("#rule-match-help").textContent = "Matches this text anywhere in the imported category column, without regard to letter case.";
    $("#rule-match-value").placeholder = "Text in imported category";
  }
}

function renderAccountControls() {
  const filter = $("#account-filter");
  const previousFilter = filter.value;
  filter.replaceChildren(new Option("All accounts", ""));
  for (const account of state.accounts) filter.add(new Option(account.name, account.number));
  filter.value = state.accounts.some((account) => account.number === previousFilter) ? previousFilter : "";

  const edit = $("#edit-account");
  const previousAccount = edit.value;
  edit.replaceChildren(new Option("Unassigned", ""));
  for (const account of availableAccounts()) edit.add(new Option(account.name, account.number));
  edit.value = state.accounts.some((account) => account.number === previousAccount) ? previousAccount : "";

  const editDestination = $("#edit-destination-account");
  const previousDestination = editDestination.value;
  editDestination.replaceChildren(new Option("None", ""));
  for (const account of availableAccounts()) editDestination.add(new Option(account.name, account.number));
  const destinationMatch = availableAccounts().find((account) =>
    normalizeAccountNumber(account.number) === normalizeAccountNumber(previousDestination));
  if (previousDestination && !destinationMatch) {
    editDestination.add(new Option(accountDisplay(previousDestination), previousDestination));
  }
  editDestination.value = destinationMatch ? destinationMatch.number : (previousDestination || "");

  const review = $("#review-default-account");
  const previousReview = review.value;
  review.replaceChildren(new Option("Leave unassigned", ""));
  for (const account of availableAccounts()) review.add(new Option(account.name, account.number));
  review.value = availableAccounts().some((account) => account.number === previousReview) ? previousReview : "";
  renderReviewAccountCells();

  const list = $("#account-list");
  list.replaceChildren();
  for (const account of state.accounts) {
    const count = state.transactions.filter((transaction) =>
      normalizeAccountNumber(transaction.accountNumber) === normalizeAccountNumber(account.number)
      || normalizeAccountNumber(transaction.destinationAccountNumber) === normalizeAccountNumber(account.number)).length;
    const item = createMasterListItem(
      `${account.name} (${maskedAccountNumber(account.number)})`,
      count,
      false,
      () => {
        if (count) return;
        state.accounts = state.accounts.filter((candidate) => candidate !== account);
        renderAll();
        showNotice(`Removed account “${account.name}”. Save or download a backup to keep this change.`);
      },
    );
    list.append(item);
  }
}

function populateAccountSelect(select, selectedNumber, placeholder) {
  select.replaceChildren(new Option(placeholder, ""));
  for (const account of availableAccounts()) {
    if (!account || !account.number) continue;
    if (![...select.options].some((option) => normalizeAccountNumber(option.value) === normalizeAccountNumber(account.number))) {
      select.add(new Option(account.name || `Account ${maskedAccountNumber(account.number)}`, account.number));
    }
  }
  const matchingOption = [...select.options].find((option) =>
    normalizeAccountNumber(option.value) === normalizeAccountNumber(selectedNumber));
  if (selectedNumber && !matchingOption) {
    select.add(new Option(accountDisplay(selectedNumber), selectedNumber));
  }
  select.value = matchingOption ? matchingOption.value : selectedNumber || "";
}

function renderReviewAccountCells() {
  if (!state.pendingImport) return;
  const fallback = $("#review-default-account").value;
  for (const cell of document.querySelectorAll("[data-review-account-index]")) {
    const transaction = state.pendingImport.transactions[Number(cell.dataset.reviewAccountIndex)];
    if (transaction) cell.textContent = accountDisplay(transaction.accountNumber || fallback);
  }
}

function selectedCategoryFilter() {
  const value = $("#category-filter").value;
  if (!value) return null;
  try {
    const [category, subcategory] = JSON.parse(value);
    return { category, subcategory };
  } catch {
    return null;
  }
}

function visibleTransactions() {
  const search = $("#search").value.trim().toLocaleLowerCase();
  const categoryFilter = selectedCategoryFilter();
  const account = $("#account-filter").value;
  const type = $("#type-filter").value;
  const from = $("#date-from").value;
  const to = $("#date-to").value;
  return state.transactions
    .filter((transaction) => {
      const searchable = [
        transaction.description,
        transaction.destinationAccountName || "",
        String(transaction.amount),
        formatAmount(transaction.amount),
      ].join(" ").toLocaleLowerCase();
      if (search && !searchable.includes(search)) return false;
      if (categoryFilter && transaction.category !== categoryFilter.category) return false;
      if (categoryFilter && categoryFilter.subcategory && transaction.subcategory !== categoryFilter.subcategory) return false;
      if (account && normalizeAccountNumber(transaction.accountNumber) !== normalizeAccountNumber(account)) return false;
      if (type === "transfer" && !transaction.transfer) return false;
      if (type === "income" && (transaction.transfer || transaction.amount <= 0)) return false;
      if (type === "spending" && (transaction.transfer || transaction.amount >= 0)) return false;
      if (from && transaction.date < from) return false;
      if (to && transaction.date > to) return false;
      return true;
    })
    .sort((left, right) => right.date.localeCompare(left.date) || right.id.localeCompare(left.id));
}

function renderTransactions() {
  const rows = $("#transaction-rows");
  const matches = visibleTransactions();
  rows.replaceChildren();
  $("#visible-count").textContent = `${matches.length} ${matches.length === 1 ? "transaction" : "transactions"}`;
  const empty = $("#empty-state");
  empty.hidden = matches.length > 0;
  $("#empty-import-button").hidden = state.transactions.length > 0;
  if (!state.transactions.length) {
    $("#empty-title").textContent = "Your overview starts with a file";
    $("#empty-copy").textContent = "Choose a CSV, JSON, or Excel transaction export to review and add it. Nothing is sent anywhere.";
  } else if (!matches.length) {
    $("#empty-title").textContent = "No matching transactions";
    $("#empty-copy").textContent = "Try adjusting your search or filters.";
  }

  for (const transaction of matches) {
    const row = document.createElement("tr");
    addCell(row, transaction.date);
    const description = addCell(row, transaction.description, "transaction-description");
    description.title = transaction.description;
    const category = addCell(row, "");
    const categoryPill = document.createElement("span");
    categoryPill.className = "category-pill";
    categoryPill.textContent = categoryDisplay(transaction);
    category.append(categoryPill);
    addCell(row, accountDisplay(transaction.accountNumber), "account-name-cell");
    addCell(row, transferToDisplay(transaction), "account-name-cell");
    const amount = addCell(row, formatAmount(transaction.amount), `amount numeric ${transaction.amount >= 0 ? "income" : "spending"}`);
    if (transaction.transfer) {
      const badge = document.createElement("span");
      badge.className = "transfer-pill";
      badge.textContent = "Transfer";
      amount.append(document.createElement("br"), badge);
    }
    const actions = addCell(row, "");
    const edit = document.createElement("button");
    edit.className = "edit-row";
    edit.type = "button";
    edit.textContent = "✎";
    edit.setAttribute("aria-label", `Edit ${transaction.description}`);
    edit.addEventListener("click", () => openEditor(transaction));
    actions.append(edit);
    rows.append(row);
  }
}

function showAppView(view) {
  const activeView = ["yearly", "rules", "config"].includes(view) ? view : "overview";
  $("#overview-view").hidden = activeView !== "overview";
  $("#yearly-overview-view").hidden = activeView !== "yearly";
  $("#category-rules-view").hidden = activeView !== "rules";
  $("#config-view").hidden = activeView !== "config";
  for (const [viewName, selector] of [
    ["overview", "#overview-nav"],
    ["yearly", "#yearly-overview-nav"],
    ["rules", "#category-rules-nav"],
    ["config", "#config-nav"],
  ]) {
    const button = $(selector);
    button.classList.toggle("is-active", viewName === activeView);
    if (viewName === activeView) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
}

function renderAll() {
  renderSummary();
  renderCategoryControls();
  renderAccountControls();
  renderCategoryRuleControls();
  renderTransactions();
  renderYearlyOverview();
  $("#save-folder").disabled = !state.directoryHandle;
  $("#rules-save-folder").disabled = !state.directoryHandle;
  $("#config-save-folder").disabled = !state.directoryHandle;
  $("#apply-category-rules").disabled = state.categoryRules.length === 0;
}

const importFields = [
  ["date", "Date"],
  ["description", "Description"],
  ["amount", "Amount"],
  ["category", "Category"],
  ["subcategory", "Subcategory"],
  ["accountNumber", "Source account number"],
  ["destinationAccountNumber", "Destination account number (matching only)"],
  ["destinationAccountName", "Destination name"],
  ["transfer", "Internal transfer"],
];

function renderColumnMapping() {
  const draft = state.importDraft;
  if (!draft) return;
  const panel = $("#column-mapping");
  panel.hidden = false;
  $("#import-review").hidden = true;
  $("#column-mapping-note").textContent =
    `${draft.inspection.format.toUpperCase()} · ${draft.inspection.headers.length} columns. Unknown columns are ignored. Required fields: Date and Amount; Description is optional.`;

  const errors = $("#column-mapping-errors");
  errors.replaceChildren();
  errors.hidden = draft.inspection.errors.length === 0;
  if (draft.inspection.errors.length) {
    const list = document.createElement("ul");
    for (const issue of draft.inspection.errors) {
      const item = document.createElement("li");
      item.textContent = `Row ${issue.line}: ${issue.message}`;
      list.append(item);
    }
    errors.append(list);
  }

  const rows = $("#column-mapping-rows");
  rows.replaceChildren();
  for (const [index, header] of draft.inspection.headers.entries()) {
    const row = document.createElement("div");
    row.className = "column-mapping-row";
    const source = document.createElement("div");
    source.className = "column-mapping-source";
    const name = document.createElement("strong");
    name.textContent = header.trim() || `Unnamed column ${index + 1}`;
    const sample = document.createElement("span");
    const sampleValue = draft.inspection.sampleRows.find((values) => values[index] != null && String(values[index]).trim() !== "")?.[index];
    sample.textContent = sampleValue == null || typeof sampleValue === "object"
      ? sampleValue == null ? "No sample value" : JSON.stringify(sampleValue)
      : String(sampleValue);
    source.append(name, sample);

    const select = document.createElement("select");
    select.setAttribute("aria-label", `Map column ${header.trim() || index + 1}`);
    select.dataset.columnIndex = String(index);
    select.append(new Option("Ignore this column", ""));
    for (const [field, label] of importFields) select.append(new Option(label, field));
    select.value = draft.mapping[index] || "";
    select.addEventListener("change", () => {
      draft.mapping[index] = select.value;
    });
    row.append(source, select);
    rows.append(row);
  }
  $("#preview-import").disabled = draft.inspection.headers.length === 0;
}

function showColumnMapping() {
  state.pendingImport = null;
  renderAccountControls();
  $("#column-mapping").hidden = false;
  $("#import-review").hidden = true;
  renderColumnMapping();
}

function previewMappedImport() {
  const draft = state.importDraft;
  if (!draft) return;
  try {
    const parsed = FinanceCore.parseImport(draft.data, draft.filename, draft.mapping);
    const result = {
      ...parsed,
      transactions: parsed.transactions.map((transaction) => {
        const categorized = FinanceCore.applyCategoryRules(transaction, state.categoryRules, state.categories);
        const destinationIsKnown = transaction.destinationAccountNumber && accountFor(transaction.destinationAccountNumber);
        return { ...categorized, transfer: Boolean(transaction.transfer || destinationIsKnown) };
      }),
    };
    showImportReview(draft.filename, result);
  } catch (error) {
    showImportReview(draft.filename, {
      transactions: [],
      categories: [],
      accounts: [],
      errors: [{ line: 1, message: `Could not preview file: ${error.message}` }],
    });
  }
}

function showImportReview(filename, result) {
  state.pendingImport = { filename, ...result };
  $("#column-mapping").hidden = true;
  const review = $("#import-review");
  review.hidden = false;
  $("#review-count").textContent = `${result.transactions.length} valid ${result.transactions.length === 1 ? "transaction" : "transactions"} found in ${filename}.`;
  const errors = $("#import-errors");
  errors.replaceChildren();
  errors.hidden = result.errors.length === 0;
  if (result.errors.length) {
    const summary = document.createElement("strong");
    summary.textContent = `${result.errors.length} issue${result.errors.length === 1 ? "" : "s"} need attention. Only valid rows can be added.`;
    const list = document.createElement("ul");
    for (const issue of result.errors) {
      const item = document.createElement("li");
      item.textContent = `${filename}, row ${issue.line}: ${issue.message}`;
      list.append(item);
    }
    errors.append(summary, list);
  }

  renderAccountControls();
  const importedNumbers = [...new Set(result.transactions.map((transaction) => transaction.accountNumber).filter(Boolean))];
  const transferRows = result.transactions.filter((transaction) => transaction.transfer).length;
  $("#review-account-note").textContent = [
    importedNumbers.length
      ? `${importedNumbers.length} source account identifier(s) found. New ones will be saved masked until you give them a friendly name.`
      : "No source account number was found. Choose a saved account above if you want to assign one.",
    transferRows ? `${transferRows} transfer record(s) are marked as internal transfers.` : "",
  ].filter(Boolean).join(" ");
  $("#review-category-note").textContent = "Imported categories are matched to your saved category list; unknown or missing values use Uncategorized.";

  const rows = $("#review-rows");
  rows.replaceChildren();
  for (const [index, transaction] of result.transactions.entries()) {
    const row = document.createElement("tr");
    addCell(row, transaction.date);
    addCell(row, transaction.description, "transaction-description");
    addCell(row, importedCategoryDisplay(transaction));
    const accountCell = addCell(row, accountDisplay(transaction.accountNumber || $("#review-default-account").value));
    accountCell.dataset.reviewAccountIndex = String(index);
    addCell(row, transaction.destinationAccountName || "—", "account-name-cell");
    addCell(row, transaction.transfer ? "Internal transfer" : "—");
    addCell(row, formatAmount(transaction.amount), `amount numeric ${transaction.amount >= 0 ? "income" : "spending"}`);
    rows.append(row);
  }
  $("#confirm-import").disabled = result.transactions.length === 0;
  $("#edit-column-mapping").hidden = !state.importDraft;
  review.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closeImportReview() {
  state.pendingImport = null;
  state.importDraft = null;
  $("#column-mapping").hidden = true;
  $("#import-review").hidden = true;
  $("#file-input").value = "";
}

function editImportMapping() {
  if (!state.importDraft) return;
  showColumnMapping();
}

function confirmImport() {
  if (!state.pendingImport || !state.pendingImport.transactions.length) return;
  for (const account of state.pendingImport.accounts) mergeAccount(account);
  const fallbackAccount = $("#review-default-account").value;
  for (const imported of state.pendingImport.transactions) {
    const accountNumber = imported.accountNumber || fallbackAccount;
    mergeAccount({ number: accountNumber });
    const category = FinanceCore.resolveCategory(imported.category, imported.subcategory, state.categories);
    state.transactions.push({
      id: makeId(),
      date: imported.date,
      description: imported.description,
      amount: imported.amount,
      category: category.category,
      subcategory: category.subcategory,
      accountNumber,
      destinationAccountNumber: imported.destinationAccountNumber,
      destinationAccountName: imported.destinationAccountName,
      transfer: Boolean(imported.transfer),
    });
  }
  const count = state.pendingImport.transactions.length;
  const filename = state.pendingImport.filename;
  closeImportReview();
  renderAll();
  showNotice(`Added ${count} ${count === 1 ? "transaction" : "transactions"} from ${filename}. Review destination names and transfer markers in the transaction details; save or download a backup to keep changes.`);
}

function openEditor(transaction) {
  state.isAddingNew = !transaction;
  state.activeEditId = transaction ? transaction.id : null;
  $("#editor-title").textContent = transaction ? "Edit transaction" : "Add transaction";
  renderCategoryControls();
  renderAccountControls();
  if (transaction) {
    $("#edit-date").value = transaction.date;
    $("#edit-description").value = transaction.description;
    $("#edit-amount").value = String(transaction.amount);
    $("#edit-category").value = transaction.category;
    renderSubcategoryOptions(transaction.category, transaction.subcategory);
    $("#edit-transfer").checked = Boolean(transaction.transfer);
    $("#edit-account").value = accountFor(transaction.accountNumber)?.number || transaction.accountNumber || "";
    $("#edit-destination-account-text").value = transaction.destinationAccountNumber || "";
    $("#edit-destination-account").value = transaction.destinationAccountNumber || "";
    $("#edit-destination-name").value = transaction.destinationAccountName || "";
  } else {
    $("#edit-date").value = new Date().toISOString().slice(0, 10);
    $("#edit-description").value = "";
    $("#edit-amount").value = "";
    $("#edit-category").value = "Uncategorized";
    renderSubcategoryOptions("Uncategorized", "");
    $("#edit-transfer").checked = false;
    $("#edit-account").value = "";
    $("#edit-destination-account-text").value = "";
    $("#edit-destination-account").value = "";
    $("#edit-destination-name").value = "";
  }
  toggleDestinationAccountField();
  $("#transaction-editor").hidden = false;
  $("#transaction-editor").scrollIntoView({ behavior: "smooth", block: "nearest" });
  $("#edit-description").focus();
}

function closeEditor() {
  state.activeEditId = null;
  state.isAddingNew = false;
  $("#transaction-editor").hidden = true;
}

function toggleDestinationAccountField() {
  const isTransfer = $("#edit-transfer").checked;
  $("#edit-destination-account-text").hidden = isTransfer;
  $("#edit-destination-account").hidden = !isTransfer;
  if (isTransfer) {
    const select = $("#edit-destination-account");
    const currentValue = select.value;
    select.replaceChildren(new Option("None", ""));
    for (const account of availableAccounts()) {
      select.add(new Option(account.name || `Account ${maskedAccountNumber(account.number)}`, account.number));
    }
    const match = availableAccounts().find((a) => normalizeAccountNumber(a.number) === normalizeAccountNumber(currentValue));
    if (match) select.value = match.number;
    else if (currentValue) {
      select.add(new Option(accountDisplay(currentValue), currentValue));
      select.value = currentValue;
    }
  } else {
    const textInput = $("#edit-destination-account-text");
    const select = $("#edit-destination-account");
    if (select.value && !textInput.value) textInput.value = select.value;
  }
}

function downloadFile(filename, contents, type) {
  const blob = new Blob([contents], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportTransactions() {
  downloadFile("transactions.csv", FinanceCore.transactionsToCsv(state.transactions), "text/csv;charset=utf-8");
  showNotice("Downloaded semicolon-delimited transactions.csv, including source and destination account identifiers, destination names, subcategories, and transfer markers.");
}

function exportBackup() {
  const backup = {
    categories: state.categories,
    accounts: state.accounts,
    rules: state.categoryRules,
    transactions: state.transactions.map(({ date, description, amount, category, subcategory, accountNumber, destinationAccountNumber, destinationAccountName, transfer }) => ({
      date, description, amount, category, subcategory, accountNumber, destinationAccountNumber, destinationAccountName, transfer,
    })),
  };
  downloadFile("finoverzicht-backup.json", JSON.stringify(backup, null, 2), "application/json");
  showNotice("Downloaded a JSON backup with category hierarchy, bank accounts and yearly starting balances, ordered category rules, and transactions.");
}

function isExcelFile(filename) {
  return /\.(xls|xlsx)$/i.test(filename);
}

async function readExistingFile(directory, filename) {
  try {
    const handle = await directory.getFileHandle(filename);
    const file = await handle.getFile();
    return await file.text();
  } catch (error) {
    if (error && error.name === "NotFoundError") return null;
    throw error;
  }
}

async function existingDataDirectory(directory) {
  try {
    return await directory.getDirectoryHandle("FinOverzicht");
  } catch (error) {
    if (error && error.name === "NotFoundError") return null;
    throw error;
  }
}

function categoriesFromFile(text) {
  const parsed = JSON.parse(text);
  const values = Array.isArray(parsed) ? parsed : parsed && parsed.categories;
  if (!Array.isArray(values)) throw new Error("categories.json must contain a category list.");
  return normalizeCategoryDefinitions(values);
}

function accountsFromFile(text) {
  const parsed = JSON.parse(text);
  const values = Array.isArray(parsed) ? parsed : parsed && parsed.accounts;
  if (!Array.isArray(values) || values.some((account) => !account || typeof account.number !== "string" || !account.number.trim())) {
    throw new Error("accounts.json must contain account numbers and friendly names.");
  }
  return values.map((account) => {
    const normalized = { number: account.number.trim(), name: String(account.name || "").trim() };
    const startingBalances = FinanceCore.normalizeStartingBalances(account.startingBalances);
    if (Object.keys(startingBalances).length) normalized.startingBalances = startingBalances;
    return normalized;
  });
}

function normalizeCategoryRules(values, categories) {
  if (!Array.isArray(values)) throw new Error("rules.json must contain a rule list.");
  const ids = new Set();
  return values.map((rule, index) => {
    const type = rule && rule.type;
    const value = String(rule && rule.value || "").trim();
    const category = categories.find((item) => item.name.toLocaleLowerCase() === String(rule && rule.category || "").toLocaleLowerCase());
    const subcategoryName = String(rule && rule.subcategory || "").trim();
    const subcategory = category && category.subcategories.find((item) => item.toLocaleLowerCase() === subcategoryName.toLocaleLowerCase());
    if (!rule || typeof rule !== "object" || !["destinationAccountNumber", "destinationAccountName", "descriptionContains", "importedCategoryContains"].includes(type) || !value) {
      throw new Error(`Rule ${index + 1} has an invalid condition.`);
    }
    if (!category || (subcategoryName && !subcategory)) {
      throw new Error(`Rule ${index + 1} refers to a category or subcategory that is not in categories.json.`);
    }
    const id = String(rule.id || makeId());
    if (ids.has(id)) throw new Error(`Rule ${index + 1} repeats an existing rule ID.`);
    ids.add(id);
    return { id, type, value, category: category.name, subcategory: subcategory || "" };
  });
}

function rulesFromFile(text, categories) {
  const parsed = JSON.parse(text);
  const values = Array.isArray(parsed) ? parsed : parsed && parsed.rules;
  return normalizeCategoryRules(values, categories);
}

async function loadFolder(directory) {
  const dataDirectory = await existingDataDirectory(directory);
  if (!dataDirectory) {
    state.transactions = [];
    state.categories = normalizeCategoryDefinitions([]);
    state.accounts = [];
    state.categoryRules = [];
    renderAll();
    showNotice("No FinOverzicht data folder yet. Save here to create a FinOverzicht subfolder for your data files.");
    return;
  }
  const [transactionsText, categoriesText, accountsText, rulesText] = await Promise.all([
    readExistingFile(dataDirectory, "transactions.csv"),
    readExistingFile(dataDirectory, "categories.json"),
    readExistingFile(dataDirectory, "accounts.json"),
    readExistingFile(dataDirectory, "rules.json"),
  ]);
  const loadedTransactions = [];
  const messages = [];
  let loadedCategories = normalizeCategoryDefinitions([]);
  let loadedAccounts = [];
  let loadedRules = [];

  if (categoriesText !== null) {
    try {
      loadedCategories = categoriesFromFile(categoriesText);
    } catch (error) {
      messages.push(`Could not read categories.json: ${error.message}`);
    }
  }
  if (accountsText !== null) {
    try {
      loadedAccounts = accountsFromFile(accountsText);
    } catch (error) {
      messages.push(`Could not read accounts.json: ${error.message}`);
    }
  }
  if (rulesText !== null) {
    try {
      loadedRules = rulesFromFile(rulesText, loadedCategories);
    } catch (error) {
      messages.push(`Could not read rules.json: ${error.message}`);
    }
  }
  state.categories = loadedCategories;
  state.accounts = [];
  state.categoryRules = loadedRules;
  for (const account of loadedAccounts) mergeAccount(account);
  if (transactionsText !== null) {
    const result = FinanceCore.parseImport(transactionsText, "transactions.csv");
    for (const issue of result.errors) messages.push(`transactions.csv, row ${issue.line}: ${issue.message}`);
    for (const transaction of result.transactions) {
      const category = FinanceCore.resolveCategory(transaction.category, transaction.subcategory, state.categories);
      ensureAccount(transaction.accountNumber);
      loadedTransactions.push({
        id: makeId(),
        ...transaction,
        category: category.category,
        subcategory: category.subcategory,
      });
    }
  }

  state.transactions = loadedTransactions;
  renderAll();
  if (messages.length) {
    showNotice(`Loaded ${loadedTransactions.length} valid transaction(s) with ${messages.length} issue(s): ${messages.join(" ")}`, true);
  } else if (transactionsText === null && categoriesText === null && accountsText === null && rulesText === null) {
    showNotice("This folder does not have FinOverzicht data yet. Add transactions, then save here.");
  } else {
    showNotice(`Loaded ${loadedTransactions.length} transaction(s) from the selected folder.`);
  }
}

async function chooseFolder() {
  if (typeof window.showDirectoryPicker !== "function") {
    showNotice("This browser does not support choosing a data folder. Use the download buttons to save your data files.", true);
    return;
  }
  try {
    const directory = await window.showDirectoryPicker({ mode: "readwrite" });
    await loadFolder(directory);
    state.directoryHandle = directory;
    $("#storage-title").textContent = directory.name || "Selected folder";
    $("#storage-detail").textContent = "Saves are kept in its FinOverzicht subfolder.";
    $("#save-folder").disabled = false;
    $("#rules-save-folder").disabled = false;
    $("#config-save-folder").disabled = false;
  } catch (error) {
    if (error && error.name === "AbortError") return;
    showNotice(`Could not open that folder: ${error.message}`, true);
  }
}

async function writeTextFile(directory, filename, text, contentType) {
  const handle = await directory.getFileHandle(filename, { create: true });
  const writable = await handle.createWritable();
  try {
    await writable.write(new Blob([text], { type: contentType }));
  } catch (error) {
    await writable.abort();
    throw error;
  }
  await writable.close();
}

async function saveToFolder() {
  const directory = state.directoryHandle;
  if (!directory) return;
  const saved = [];
  try {
    if (typeof directory.requestPermission === "function") {
      const permission = await directory.requestPermission({ mode: "readwrite" });
      if (permission !== "granted") throw new Error("Write permission was not granted. Choose the folder again or use the download options.");
    }
    const dataDirectory = await directory.getDirectoryHandle("FinOverzicht", { create: true });
    await writeTextFile(dataDirectory, "transactions.csv", FinanceCore.transactionsToCsv(state.transactions), "text/csv;charset=utf-8");
    saved.push("transactions.csv");
    await writeTextFile(dataDirectory, "categories.json", JSON.stringify(state.categories, null, 2), "application/json");
    saved.push("categories.json");
    await writeTextFile(dataDirectory, "accounts.json", JSON.stringify(state.accounts, null, 2), "application/json");
    saved.push("accounts.json");
    await writeTextFile(dataDirectory, "rules.json", JSON.stringify(state.categoryRules, null, 2), "application/json");
    saved.push("rules.json");
    showNotice("Saved semicolon-delimited transactions.csv, categories.json, accounts.json, and rules.json inside the FinOverzicht subfolder.");
  } catch (error) {
    showNotice(`Could not complete the save: ${error.message} Saved: ${saved.join(", ") || "no files confirmed"}. The original exports in the selected folder are left untouched.`, true);
  }
}

$("#add-transaction-button").addEventListener("click", () => openEditor(null));
$("#import-button").addEventListener("click", () => $("#file-input").click());
$("#empty-import-button").addEventListener("click", () => $("#file-input").click());
$("#file-input").addEventListener("change", async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    const data = isExcelFile(file.name) ? FinanceCore.readExcelRows(await file.arrayBuffer()) : await file.text();
    const inspection = FinanceCore.inspectImport(data, file.name);
    if (inspection.headers.length) {
      state.importDraft = {
        filename: file.name,
        data,
        inspection,
        mapping: [...inspection.suggestedMapping],
      };
      showColumnMapping();
    } else {
      state.importDraft = null;
      showImportReview(file.name, FinanceCore.parseImport(data, file.name));
    }
  } catch (error) {
    state.importDraft = null;
    showImportReview(file.name, { transactions: [], categories: [], accounts: [], errors: [{ line: 1, message: `Could not read file: ${error.message}` }] });
  }
});
$("#cancel-import").addEventListener("click", closeImportReview);
$("#cancel-column-mapping").addEventListener("click", closeImportReview);
$("#preview-import").addEventListener("click", previewMappedImport);
$("#edit-column-mapping").addEventListener("click", editImportMapping);
$("#confirm-import").addEventListener("click", confirmImport);
$("#choose-folder").addEventListener("click", chooseFolder);
$("#save-folder").addEventListener("click", saveToFolder);
$("#export-csv").addEventListener("click", exportTransactions);
$("#export-json").addEventListener("click", exportBackup);
$("#rules-save-folder").addEventListener("click", saveToFolder);
$("#rules-export-json").addEventListener("click", exportBackup);
$("#config-save-folder").addEventListener("click", saveToFolder);
$("#config-export-json").addEventListener("click", exportBackup);

for (const control of [$("#search"), $("#category-filter"), $("#account-filter"), $("#type-filter"), $("#date-from"), $("#date-to")]) {
  control.addEventListener("input", renderTransactions);
  control.addEventListener("change", renderTransactions);
}
$("#review-default-account").addEventListener("change", () => {
  renderReviewAccountCells();
});
$("#filters").addEventListener("submit", (event) => event.preventDefault());
$("#edit-category").addEventListener("change", () => renderSubcategoryOptions($("#edit-category").value, ""));
$("#edit-transfer").addEventListener("change", toggleDestinationAccountField);
$("#cancel-edit").addEventListener("click", closeEditor);
$("#edit-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const amount = Number($("#edit-amount").value);
  const date = FinanceCore.parseDate($("#edit-date").value);
  const description = $("#edit-description").value.trim();
  const transfer = $("#edit-transfer").checked;
  const destinationAccountName = $("#edit-destination-name").value;
  const isTransfer = $("#edit-transfer").checked;
  const destinationAccountNumber = isTransfer
    ? $("#edit-destination-account").value
    : $("#edit-destination-account-text").value.trim();
  if (!date || !description || !Number.isFinite(amount)) {
    showNotice("Enter a valid date, description, and amount before saving.", true);
    return;
  }
  const category = mergeCategory($("#edit-category").value, $("#edit-subcategory").value);
  const accountNumber = $("#edit-account").value;
  if (state.isAddingNew) {
    state.transactions.push({
      id: makeId(),
      date,
      description,
      amount,
      category: category.category,
      subcategory: category.subcategory,
      accountNumber,
      destinationAccountNumber,
      destinationAccountName,
      transfer,
    });
    ensureAccount(accountNumber);
    if (destinationAccountNumber) ensureAccount(destinationAccountNumber);
    showNotice("Added transaction. Save to your folder or download a backup to keep this change.");
  } else {
    const transaction = state.transactions.find((item) => item.id === state.activeEditId);
    if (!transaction) return;
    transaction.date = date;
    transaction.description = description;
    transaction.amount = amount;
    transaction.category = category.category;
    transaction.subcategory = category.subcategory;
    transaction.accountNumber = accountNumber;
    transaction.destinationAccountNumber = destinationAccountNumber;
    transaction.destinationAccountName = destinationAccountName;
    transaction.transfer = transfer;
    ensureAccount(transaction.accountNumber);
    if (destinationAccountNumber && transfer) ensureAccount(destinationAccountNumber);
    showNotice("Updated transaction. Save to your folder or download a backup to keep this change.");
  }
  closeEditor();
  renderAll();
});

$("#overview-nav").addEventListener("click", () => showAppView("overview"));
$("#yearly-overview-nav").addEventListener("click", () => showAppView("yearly"));
$("#category-rules-nav").addEventListener("click", () => showAppView("rules"));
$("#config-nav").addEventListener("click", () => showAppView("config"));
$("#apply-category-rules").addEventListener("click", () => {
  const result = FinanceCore.reapplyCategoryRules(state.transactions, state.categoryRules, state.categories);
  state.transactions = result.transactions;
  renderAll();
  showNotice(
    result.appliedCount
      ? `Applied category rules to ${result.appliedCount} Uncategorized ${result.appliedCount === 1 ? "transaction" : "transactions"}. Save to your data folder or download a backup to keep this change.`
      : "No Uncategorized transactions matched the current rules.",
  );
});
$("#yearly-balances-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const year = String(state.yearlyYear);
  const updates = [];
  for (const input of document.querySelectorAll("#yearly-balance-rows input[data-account-number]")) {
    const account = accountFor(input.dataset.accountNumber);
    if (!account) continue;
    const raw = input.value.trim();
    const amount = raw ? FinanceCore.parseAmount(raw) : 0;
    if (raw && !Number.isFinite(amount)) {
      showNotice(`Enter a valid starting balance for ${account.name}.`, true);
      input.focus();
      return;
    }
    updates.push({ account, raw, amount });
  }
  for (const { account, raw, amount } of updates) {
    if (!account.startingBalances) account.startingBalances = {};
    if (raw) account.startingBalances[year] = amount;
    else delete account.startingBalances[year];
    if (!Object.keys(account.startingBalances).length) delete account.startingBalances;
  }
  renderAll();
  showNotice(`Saved starting balances for ${year}. Save to your data folder or download a backup to keep this change.`);
});
$("#yearly-year").addEventListener("change", () => {
  state.yearlyYear = Number($("#yearly-year").value);
  state.yearlyDrillCategory = "";
  renderYearlyOverview();
  $("#yearly-view-status").textContent = `Showing the yearly overview for ${state.yearlyYear}.`;
});
$("#yearly-chart-back").addEventListener("click", () => {
  state.yearlyDrillCategory = "";
  renderYearlyOverview();
  $("#yearly-view-status").textContent = `Showing full-year spending by category for ${state.yearlyYear}.`;
});
$("#yearly-chart-sort").addEventListener("change", () => {
  state.yearlyChartSort = $("#yearly-chart-sort").value;
  renderYearlyOverview();
  $("#yearly-view-status").textContent = `Spending categories sorted by ${state.yearlyChartSort === "amount" ? "total amount" : "name"}.`;
});
$("#rule-match-type").addEventListener("change", updateRuleMatchHelp);
$("#rule-target-category").addEventListener("change", () => {
  renderRuleSubcategories($("#rule-target-category").value, "");
});
$("#category-rule-form").addEventListener("submit", (event) => {
  event.preventDefault();
  try {
    const rule = {
      id: makeId(),
      type: $("#rule-match-type").value,
      value: $("#rule-match-value").value.trim(),
      category: $("#rule-target-category").value,
      subcategory: $("#rule-target-subcategory").value,
    };
    state.categoryRules = normalizeCategoryRules([...state.categoryRules, rule], state.categories);
  } catch (error) {
    showNotice(error.message, true);
    return;
  }
  $("#rule-match-value").value = "";
  renderAll();
  showAppView("rules");
  showNotice("Added category rule. Save to your data folder or download a backup to keep this change.");
});
$("#category-rule-list").addEventListener("dragstart", (event) => {
  const item = event.target.closest(".category-rule-item");
  if (!item || !event.dataTransfer) return;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", item.dataset.ruleId);
  item.classList.add("is-dragging");
});
$("#category-rule-list").addEventListener("dragend", (event) => {
  const item = event.target.closest(".category-rule-item");
  if (item) item.classList.remove("is-dragging");
});
$("#category-rule-list").addEventListener("dragover", (event) => {
  if (!event.target.closest(".category-rule-item") && event.target !== $("#category-rule-list")) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
});
$("#category-rule-list").addEventListener("drop", (event) => {
  event.preventDefault();
  const sourceId = event.dataTransfer && event.dataTransfer.getData("text/plain");
  const target = event.target.closest(".category-rule-item");
  moveCategoryRuleBefore(sourceId, target && target.dataset.ruleId);
});
updateRuleMatchHelp();

function enterCategoryEditMode(categoryName, subcategoryName) {
  state.editingCategory = categoryName;
  state.editingSubcategory = subcategoryName || null;
  state.editingParent = subcategoryName ? categoryName : null;
  const input = $("#new-category");
  const parentSelect = $("#new-category-parent");
  if (subcategoryName) {
    input.value = subcategoryName;
    parentSelect.value = categoryName;
    parentSelect.disabled = true;
  } else {
    input.value = categoryName;
    parentSelect.value = "";
    parentSelect.disabled = true;
  }
  $("#category-form .button[type=submit]").textContent = "Save";
  $("#category-form").classList.add("is-editing");
  $("#cancel-category-edit").hidden = false;
  input.focus();
}

function exitCategoryEditMode() {
  state.editingCategory = null;
  state.editingSubcategory = null;
  state.editingParent = null;
  $("#new-category").value = "";
  $("#new-category-parent").value = "";
  $("#new-category-parent").disabled = false;
  $("#category-form .button[type=submit]").textContent = "Add";
  $("#category-form").classList.remove("is-editing");
  $("#cancel-category-edit").hidden = true;
}

$("#cancel-category-edit").addEventListener("click", exitCategoryEditMode);

$("#category-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = $("#new-category");
  const name = input.value.trim();
  const parent = $("#new-category-parent").value;
  if (!name) return;

  // Edit mode: renaming an existing category or subcategory
  if (state.editingCategory) {
    const oldCategoryName = state.editingCategory;
    const oldSubcategoryName = state.editingSubcategory;
    const category = state.categories.find((item) => item.name === oldCategoryName);
    if (!category) {
      exitCategoryEditMode();
      return;
    }

    if (oldSubcategoryName) {
      // Renaming a subcategory
      if (name.toLocaleLowerCase() !== oldSubcategoryName.toLocaleLowerCase() &&
          category.subcategories.some((item) => item.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        showNotice(`Subcategory “${name}” already exists under “${oldCategoryName}”.`, true);
        return;
      }
      const index = category.subcategories.indexOf(oldSubcategoryName);
      if (index >= 0) category.subcategories[index] = name;
      // Update transactions
      for (const transaction of state.transactions) {
        if (transaction.category === oldCategoryName && transaction.subcategory === oldSubcategoryName) {
          transaction.subcategory = name;
        }
      }
      // Update category rules
      for (const rule of state.categoryRules) {
        if (rule.category === oldCategoryName && rule.subcategory === oldSubcategoryName) {
          rule.subcategory = name;
        }
      }
      showNotice(`Renamed subcategory “${oldCategoryName} · ${oldSubcategoryName}” to “${oldCategoryName} · ${name}”. Save or download a backup to keep this change.`);
    } else {
      // Renaming a top-level category
      if (name.toLocaleLowerCase() !== oldCategoryName.toLocaleLowerCase() &&
          state.categories.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        showNotice(`Category “${name}” already exists.`, true);
        return;
      }
      category.name = name;
      // Update transactions
      for (const transaction of state.transactions) {
        if (transaction.category === oldCategoryName) {
          transaction.category = name;
        }
      }
      // Update category rules
      for (const rule of state.categoryRules) {
        if (rule.category === oldCategoryName) {
          rule.category = name;
        }
      }
      showNotice(`Renamed category “${oldCategoryName}” to “${name}”. Save or download a backup to keep this change.`);
    }
    exitCategoryEditMode();
    renderAll();
    return;
  }

  // Add mode: creating a new category or subcategory
  if (parent) {
    const category = state.categories.find((item) => item.name === parent);
    if (!category) return;
    if (category.subcategories.some((item) => item.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      showNotice(`Subcategory “${name}” already exists under “${parent}”.`, true);
      return;
    }
    category.subcategories.push(name);
    showNotice(`Added subcategory “${parent} · ${name}”. Save or download a backup to keep this change.`);
  } else {
    if (state.categories.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      showNotice(`Category “${name}” already exists.`, true);
      return;
    }
    state.categories.push({ name, subcategories: [] });
    showNotice(`Added category “${name}”. Save or download a backup to keep this change.`);
  }
  input.value = "";
  renderAll();
});

$("#account-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $("#new-account-name").value.trim();
  const number = $("#new-account-number").value.trim();
  if (!name || !number) return;
  const existing = accountFor(number);
  if (existing) {
    existing.name = name;
    showNotice(`Updated the friendly name for “${maskedAccountNumber(number)}”. Save or download a backup to keep this change.`);
  } else {
    mergeAccount({ number, name });
    showNotice(`Added bank account “${name}”. Save or download a backup to keep this change.`);
  }
  $("#new-account-name").value = "";
  $("#new-account-number").value = "";
  renderAll();
});

renderAll();
