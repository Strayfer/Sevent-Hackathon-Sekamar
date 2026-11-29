import type { Expense, PatunganShare } from "./types";

/** Build standalone per-bill shares (no cross-bill netting). Payer's own share starts as Lunas. */
export function buildPatunganShares(
  amount: number,
  participantIds: string[],
  paidBy: string,
  now: number = Date.now(),
): PatunganShare[] {
  const unique = Array.from(new Set(participantIds));
  const n = unique.length;
  if (n === 0) return [];
  const base = Math.floor(amount / n);
  let rest = amount - base * n;
  return unique.map((memberId) => {
    const share = base + (rest > 0 ? 1 : 0);
    if (rest > 0) rest--;
    const isPayer = memberId === paidBy;
    return {
      memberId,
      amount: share,
      paid: isPayer,
      paidAt: isPayer ? now : undefined,
    };
  });
}

/** Active opt-in Patungan bills (never includes normal pay-on-your-own entries). */
export function activePatunganBills(expenses: Expense[]): Expense[] {
  return expenses.filter(
    (e) => !e.cancelled && e.isPatungan && Array.isArray(e.shares) && e.shares.length > 0,
  );
}

export function unpaidShareCount(bill: Expense): number {
  return (bill.shares ?? []).filter((sh) => !sh.paid).length;
}

export function isBillFullyPaid(bill: Expense): boolean {
  const shares = bill.shares ?? [];
  return shares.length > 0 && shares.every((sh) => sh.paid);
}
