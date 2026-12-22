import { Bill, PaymentApp, Person, SettlementPayment } from '../types';
import { computeBillSummary } from './math';

export interface PersonNetBalance {
  person: Person;
  totalPaid: number;
  totalOwed: number;
  /** Positive = others owe this person; Negative = this person owes others */
  net: number;
}

export interface BridgeRoute {
  bridge: Person;
  leg1Apps: PaymentApp[];
  leg2Apps: PaymentApp[];
}

export interface SuggestedTransfer {
  id: string;
  from: Person;
  to: Person;
  amount: number;
  /** Shared payment apps between `from` and `to` (digital apps first) */
  sharedApps: PaymentApp[];
  /** If no direct shared app, optional relay person who shares apps with both */
  viaBridge?: BridgeRoute;
  /** True if neither direct shared app nor bridge exists */
  noSharedApp: boolean;
}

export interface GroupSettlement {
  totalGroupSpend: number;
  balances: PersonNetBalance[];
  transfers: SuggestedTransfer[];
}

export function getSharedApps(a: Person, b: Person): PaymentApp[] {
  const setB = new Set(b.paymentApps);
  const shared = a.paymentApps.filter((app) => setB.has(app));
  // Sort digital apps before cash
  return shared.sort((x, y) => (x === 'cash' ? 1 : y === 'cash' ? -1 : 0));
}

function getSharedDigitalApps(a: Person, b: Person): PaymentApp[] {
  return getSharedApps(a, b).filter((app) => app !== 'cash');
}

export function findBestBridge(
  from: Person,
  to: Person,
  allPeople: Person[]
): BridgeRoute | undefined {
  for (const candidate of allPeople) {
    if (candidate.id === from.id || candidate.id === to.id) continue;
    const leg1 = getSharedDigitalApps(from, candidate);
    const leg2 = getSharedDigitalApps(candidate, to);
    if (leg1.length > 0 && leg2.length > 0) {
      return { bridge: candidate, leg1Apps: leg1, leg2Apps: leg2 };
    }
  }
  return undefined;
}

/**
 * Computes net balances across all bills & recorded payments in a group,
 * then solves for minimal transfers while prioritizing pairs that share
 * a digital payment app (Venmo, Zelle, ATH Móvil, PayPal, Cash App).
 * If two people don't share an app, suggests a bridge member if available.
 */
export function computeGroupSettlement(
  people: Person[],
  bills: Bill[],
  payments: SettlementPayment[]
): GroupSettlement {
  const paidById: Record<string, number> = {};
  const owedById: Record<string, number> = {};
  for (const p of people) {
    paidById[p.id] = 0;
    owedById[p.id] = 0;
  }

  let totalGroupSpend = 0;

  for (const bill of bills) {
    const summary = computeBillSummary(
      bill.highlights,
      people,
      bill.manualTotal,
      bill.manualTip,
      {
        billSplitMode: bill.billSplitMode,
        evenSplitPersonIds: bill.evenSplitPersonIds,
      }
    );
    const total = summary.effectiveTotal;
    if (total <= 0) continue;

    totalGroupSpend += total;

    // Credit payer
    if (paidById[bill.paidByPersonId] !== undefined) {
      paidById[bill.paidByPersonId] += total;
    }

    // Debit each participant for their share
    for (const row of summary.perPerson) {
      if (owedById[row.person.id] !== undefined) {
        owedById[row.person.id] += row.finalTotal;
      }
    }
  }

  // Apply recorded settlement payments (fromPerson paid toPerson)
  const netById: Record<string, number> = {};
  for (const p of people) {
    netById[p.id] = paidById[p.id] - owedById[p.id];
  }
  for (const pay of payments) {
    if (netById[pay.fromPersonId] !== undefined) {
      netById[pay.fromPersonId] += pay.amount;
    }
    if (netById[pay.toPersonId] !== undefined) {
      netById[pay.toPersonId] -= pay.amount;
    }
  }

  const balances: PersonNetBalance[] = people.map((person) => ({
    person,
    totalPaid: Math.round((paidById[person.id] ?? 0) * 100) / 100,
    totalOwed: Math.round((owedById[person.id] ?? 0) * 100) / 100,
    net: Math.round((netById[person.id] ?? 0) * 100) / 100,
  }));

  // Work in integer cents to avoid floating-point drift
  const debtors = balances
    .filter((b) => b.net < -0.01)
    .map((b) => ({ person: b.person, cents: Math.round(-b.net * 100) }));

  const creditors = balances
    .filter((b) => b.net > 0.01)
    .map((b) => ({ person: b.person, cents: Math.round(b.net * 100) }));

  const transfers: SuggestedTransfer[] = [];
  let idx = 0;

  const pickBestPair = (): { dIdx: number; cIdx: number } | null => {
    const activeD = debtors
      .map((d, i) => ({ ...d, i }))
      .filter((d) => d.cents > 0);
    const activeC = creditors
      .map((c, i) => ({ ...c, i }))
      .filter((c) => c.cents > 0);
    if (activeD.length === 0 || activeC.length === 0) return null;

    let bestScore = -Infinity;
    let bestPair: { dIdx: number; cIdx: number } | null = null;

    for (const d of activeD) {
      for (const c of activeC) {
        const digitalApps = getSharedDigitalApps(d.person, c.person);
        const allShared = getSharedApps(d.person, c.person);
        const exactMatch = d.cents === c.cents;
        const transferCents = Math.min(d.cents, c.cents);

        // Scoring priority:
        // 1. Shared digital payment app (+1000)
        // 2. Shared cash (+300)
        // 3. Exact balance cancellation (+200, minimizes total transactions)
        // 4. Larger transfer amount (reduces fragmentation)
        let score = transferCents / 10000;
        if (digitalApps.length > 0) score += 1000;
        else if (allShared.length > 0) score += 300;
        if (exactMatch) score += 200;

        if (score > bestScore) {
          bestScore = score;
          bestPair = { dIdx: d.i, cIdx: c.i };
        }
      }
    }

    return bestPair;
  };

  while (true) {
    const pair = pickBestPair();
    if (!pair) break;

    const d = debtors[pair.dIdx];
    const c = creditors[pair.cIdx];
    const cents = Math.min(d.cents, c.cents);
    d.cents -= cents;
    c.cents -= cents;

    const sharedApps = getSharedApps(d.person, c.person);
    const digitalShared = sharedApps.filter((a) => a !== 'cash');
    const viaBridge =
      digitalShared.length === 0 ? findBestBridge(d.person, c.person, people) : undefined;

    transfers.push({
      id: `tx_${idx++}_${d.person.id}_${c.person.id}`,
      from: d.person,
      to: c.person,
      amount: cents / 100,
      sharedApps,
      viaBridge,
      noSharedApp: sharedApps.length === 0 && !viaBridge,
    });
  }

  return {
    totalGroupSpend: Math.round(totalGroupSpend * 100) / 100,
    balances,
    transfers,
  };
}
