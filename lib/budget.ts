import type { BudgetStatus, Category, Expense } from "./types";

export const DEFAULT_MONTHLY_BUDGET = 500_000;
export const DEFAULT_DEMO_MONTHLY_BUDGET = 300_000;

export const CATEGORIES: Category[] = ["Air", "Listrik", "Pangan", "Kebersihan", "Amenitas", "Lainnya"];

export const ESSENTIAL_CATEGORIES: ReadonlySet<Category> = new Set<Category>([
  "Air",
  "Listrik",
  "Pangan",
  "Kebersihan",
  "Amenitas",
]);

export function currentMonthExpenses(expenses: Expense[], now: number): Expense[] {
  const d = new Date(now);
  return expenses.filter((e) => {
    if (e.cancelled) return false;
    const x = new Date(e.createdAt);
    return x.getFullYear() === d.getFullYear() && x.getMonth() === d.getMonth();
  });
}

export function monthTotal(expenses: Expense[], now: number): number {
  return currentMonthExpenses(expenses, now).reduce((s, e) => s + e.amount, 0);
}

export function categoryTotals(expenses: Expense[], now: number): Record<Category, number> {
  const out: Record<Category, number> = {
    Listrik: 0,
    Air: 0,
    Pangan: 0,
    Kebersihan: 0,
    Amenitas: 0,
    Lainnya: 0,
  };
  for (const e of currentMonthExpenses(expenses, now)) {
    const key = e.category in out ? e.category : "Lainnya";
    out[key] += e.amount;
  }
  return out;
}

export function budgetPercent(total: number, target: number): number {
  if (target <= 0) return 0;
  return Math.round((total / target) * 100);
}

export function budgetStatus(total: number, target: number): BudgetStatus {
  if (target <= 0) return "aman";
  const ratio = total / target;
  if (ratio >= 1) return "lewat";
  if (ratio >= 0.8) return "hampir";
  return "aman";
}

export function budgetSnapshot(expenses: Expense[], target: number, now: number) {
  const total = monthTotal(expenses, now);
  return {
    total,
    target,
    pct: budgetPercent(total, target),
    status: budgetStatus(total, target),
  };
}
