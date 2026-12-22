import { Highlight, Person } from '../types';

export interface PersonBreakdown {
  person: Person;
  itemsSubtotal: number;
  multiplierExtra: number;
  finalTotal: number;
  itemCount: number;
}

export interface BillSummary {
  itemsSum: number;
  highlightedSubtotal: number | null;
  subtotalDiff: number | null;
  billTotal: number | null;
  tipAmount: number;
  effectiveTotal: number;
  multiplier: number;
  extraPercent: number;
  perPerson: PersonBreakdown[];
  unassignedItemsSum: number;
}

/**
 * Computes how much of a single item highlight each person owes (before multiplier).
 */
export function getHighlightPersonAmounts(h: Highlight): Record<string, number> {
  const result: Record<string, number> = {};
  if (h.role !== 'item' || h.amount === null || h.assignees.length === 0) {
    return result;
  }

  const amount = h.amount;
  const assignees = h.assignees;

  if (h.splitMode === 'equal' || assignees.length === 1) {
    const share = amount / assignees.length;
    for (const pid of assignees) {
      result[pid] = share;
    }
    return result;
  }

  if (h.splitMode === 'ratio') {
    const totalWeight = assignees.reduce((acc, pid) => acc + Math.max(0, h.shares[pid] ?? 1), 0);
    if (totalWeight <= 0) {
      const share = amount / assignees.length;
      for (const pid of assignees) result[pid] = share;
      return result;
    }
    for (const pid of assignees) {
      const w = Math.max(0, h.shares[pid] ?? 1);
      result[pid] = (amount * w) / totalWeight;
    }
    return result;
  }

  // 'exact' mode
  for (const pid of assignees) {
    result[pid] = Math.max(0, h.shares[pid] ?? 0);
  }
  return result;
}

export interface BillSummaryOptions {
  billSplitMode?: 'itemized' | 'even';
  evenSplitPersonIds?: string[];
}

/**
 * Computes the complete bill summary:
 * - Itemized mode: a + b + ... + n = itemsSum, itemsSum * multiplier = effectiveTotal
 * - Even mode: effectiveTotal divided equally across selected people (no item highlighting needed)
 */
export function computeBillSummary(
  highlights: Highlight[],
  people: Person[],
  manualBillTotal?: number | null,
  manualTip?: number | null,
  options?: BillSummaryOptions
): BillSummary {
  const itemHighlights = highlights.filter((h) => h.role === 'item' && h.amount !== null);
  const subtotalHighlights = highlights.filter((h) => h.role === 'subtotal' && h.amount !== null);
  const tipHighlights = highlights.filter((h) => h.role === 'tip' && h.amount !== null);
  const totalHighlights = highlights.filter((h) => h.role === 'total' && h.amount !== null);

  const itemsSum = itemHighlights.reduce((sum, h) => sum + (h.amount ?? 0), 0);

  const highlightedSubtotal =
    subtotalHighlights.length > 0
      ? subtotalHighlights[subtotalHighlights.length - 1].amount
      : null;

  const subtotalDiff =
    highlightedSubtotal !== null ? itemsSum - highlightedSubtotal : null;

  const detectedTip =
    tipHighlights.length > 0
      ? tipHighlights[tipHighlights.length - 1].amount ?? 0
      : 0;

  const tipAmount =
    manualTip !== undefined && manualTip !== null ? manualTip : detectedTip;

  const detectedTotal =
    totalHighlights.length > 0
      ? totalHighlights[totalHighlights.length - 1].amount
      : null;

  const billTotal =
    manualBillTotal !== undefined && manualBillTotal !== null
      ? manualBillTotal
      : detectedTotal;

  const baseTotal = billTotal !== null ? billTotal : itemsSum;
  const effectiveTotal = baseTotal + tipAmount;

  // Even Split Total mode: divide effectiveTotal equally among selected people
  if (options?.billSplitMode === 'even') {
    const selectedIds =
      options.evenSplitPersonIds && options.evenSplitPersonIds.length > 0
        ? new Set(options.evenSplitPersonIds)
        : new Set(people.map((p) => p.id));
    const includedPeople = people.filter((p) => selectedIds.has(p.id));
    const divisor = includedPeople.length;
    const perBase = divisor > 0 ? baseTotal / divisor : 0;
    const perFinal = divisor > 0 ? effectiveTotal / divisor : 0;
    const multiplier = baseTotal > 0 ? effectiveTotal / baseTotal : 1;

    const perPerson: PersonBreakdown[] = people.map((person) => {
      const included = selectedIds.has(person.id);
      return {
        person,
        itemsSubtotal: included ? perBase : 0,
        multiplierExtra: included ? perFinal - perBase : 0,
        finalTotal: included ? perFinal : 0,
        itemCount: included && effectiveTotal > 0 ? 1 : 0,
      };
    });

    return {
      itemsSum: baseTotal,
      highlightedSubtotal,
      subtotalDiff: null,
      billTotal,
      tipAmount,
      effectiveTotal,
      multiplier,
      extraPercent: (multiplier - 1) * 100,
      perPerson,
      unassignedItemsSum: 0,
    };
  }

  const multiplier =
    itemsSum > 0 && effectiveTotal > 0 ? effectiveTotal / itemsSum : 1;
  const extraPercent = (multiplier - 1) * 100;

  const subtotalByPerson: Record<string, number> = {};
  const countByPerson: Record<string, number> = {};
  for (const p of people) {
    subtotalByPerson[p.id] = 0;
    countByPerson[p.id] = 0;
  }

  let unassignedItemsSum = 0;
  for (const h of itemHighlights) {
    if (h.assignees.length === 0) {
      unassignedItemsSum += h.amount ?? 0;
      continue;
    }
    const split = getHighlightPersonAmounts(h);
    for (const [pid, amt] of Object.entries(split)) {
      if (subtotalByPerson[pid] !== undefined) {
        subtotalByPerson[pid] += amt;
        if (amt > 0) countByPerson[pid] += 1;
      }
    }
  }

  const perPerson: PersonBreakdown[] = people.map((person) => {
    const sub = subtotalByPerson[person.id] ?? 0;
    const finalTotal = sub * multiplier;
    return {
      person,
      itemsSubtotal: sub,
      multiplierExtra: finalTotal - sub,
      finalTotal,
      itemCount: countByPerson[person.id] ?? 0,
    };
  });

  return {
    itemsSum,
    highlightedSubtotal,
    subtotalDiff,
    billTotal,
    tipAmount,
    effectiveTotal,
    multiplier,
    extraPercent,
    perPerson,
    unassignedItemsSum,
  };
}

export function formatCurrency(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `$${value.toFixed(2)}`;
}
