import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Plus,
  Receipt,
  Scale,
  Users,
  Trash2,
  ArrowRight,
  Check,
  Copy,
  AlertTriangle,
  Shuffle,
  CheckCircle2,
  Undo2,
  Share2,
  Cloud,
  UserCheck,
} from 'lucide-react';
import {
  AuthUser,
  Bill,
  Group,
  PAYMENT_APP_LABELS,
  PaymentApp,
  PERSON_PALETTE,
  Person,
  SettlementPayment,
  UserProfile,
} from '../types';
import { computeBillSummary, formatCurrency } from '../utils/math';
import { computeGroupSettlement, SuggestedTransfer } from '../utils/settlement';

const ALL_PAYMENT_APPS: PaymentApp[] = [
  'venmo',
  'zelle',
  'ath_movil',
  'paypal',
  'cashapp',
  'cash',
];

type GroupTab = 'bills' | 'settle' | 'members';

interface GroupDetailProps {
  group: Group;
  bills: Bill[];
  payments: SettlementPayment[];
  authUser: AuthUser | null;
  userProfile: UserProfile;
  onOpenShare: () => void;
  onBack: () => void;
  onUpdateGroup: (group: Group) => void;
  onAddBill: () => void;
  onOpenBill: (billId: string) => void;
  onDeleteBill: (billId: string) => void;
  onRecordPayment: (payment: Omit<SettlementPayment, 'id' | 'createdAt'>) => void;
  onDeletePayment: (paymentId: string) => void;
}

export const GroupDetail: React.FC<GroupDetailProps> = ({
  group,
  bills,
  payments,
  authUser,
  userProfile,
  onOpenShare,
  onBack,
  onUpdateGroup,
  onAddBill,
  onOpenBill,
  onDeleteBill,
  onRecordPayment,
  onDeletePayment,
}) => {
  const [activeTab, setActiveTab] = useState<GroupTab>('bills');
  const [newPersonName, setNewPersonName] = useState('');
  const [copied, setCopied] = useState(false);

  const settlement = useMemo(
    () => computeGroupSettlement(group.people, bills, payments),
    [group.people, bills, payments]
  );

  const myClaimedPerson = useMemo(
    () => (authUser ? group.people.find((p) => p.uid === authUser.uid) ?? null : null),
    [group.people, authUser]
  );

  const unclaimedPeople = useMemo(
    () => group.people.filter((p) => !p.uid),
    [group.people]
  );

  const isMe = (person: Person) => Boolean(authUser && person.uid === authUser.uid);

  const handleClaimPerson = (personId: string) => {
    if (!authUser) return;
    const myApps = userProfile.paymentApps;
    const myName = userProfile.displayName.trim();
    const useMyName =
      Boolean(myName) && myName.toLowerCase() !== 'me' && myName.toLowerCase() !== 'you';
    onUpdateGroup({
      ...group,
      people: group.people.map((p) => {
        if (p.id === personId) {
          return {
            ...p,
            uid: authUser.uid,
            email: authUser.email,
            name: useMyName ? myName : p.name,
            paymentApps: myApps.length > 0 ? [...myApps] : p.paymentApps,
          };
        }
        // Unclaim any previous person linked to this uid
        if (p.uid === authUser.uid) {
          const { uid: _u, ...rest } = p;
          return rest;
        }
        return p;
      }),
      updatedAt: Date.now(),
    });
  };

  const handleAddMyself = () => {
    if (!authUser) return;
    const color = PERSON_PALETTE[group.people.length % PERSON_PALETTE.length];
    const myName = userProfile.displayName || authUser.name.split(' ')[0] || 'Me';
    const nextPerson: Person = {
      id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: myName,
      color,
      uid: authUser.uid,
      email: authUser.email,
      paymentApps: [...userProfile.paymentApps],
    };
    onUpdateGroup({
      ...group,
      people: [...group.people, nextPerson],
      updatedAt: Date.now(),
    });
  };

  const handleAddPerson = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPersonName.trim();
    if (!trimmed) return;
    const color = PERSON_PALETTE[group.people.length % PERSON_PALETTE.length];
    const nextPerson: Person = {
      id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      name: trimmed,
      color,
      paymentApps: [],
    };
    onUpdateGroup({
      ...group,
      people: [...group.people, nextPerson],
      updatedAt: Date.now(),
    });
    setNewPersonName('');
  };

  const handleRenamePerson = (personId: string, name: string) => {
    onUpdateGroup({
      ...group,
      people: group.people.map((p) => (p.id === personId ? { ...p, name } : p)),
      updatedAt: Date.now(),
    });
  };

  const handleTogglePaymentApp = (personId: string, app: PaymentApp) => {
    onUpdateGroup({
      ...group,
      people: group.people.map((p) => {
        if (p.id !== personId) return p;
        const has = p.paymentApps.includes(app);
        return {
          ...p,
          paymentApps: has
            ? p.paymentApps.filter((a) => a !== app)
            : [...p.paymentApps, app],
        };
      }),
      updatedAt: Date.now(),
    });
  };

  const handleRemovePerson = (personId: string) => {
    if (group.people.length <= 1) return;
    onUpdateGroup({
      ...group,
      people: group.people.filter((p) => p.id !== personId),
      updatedAt: Date.now(),
    });
  };

  const handleMarkTransferPaid = (tx: SuggestedTransfer) => {
    onRecordPayment({
      groupId: group.id,
      fromPersonId: tx.from.id,
      toPersonId: tx.to.id,
      amount: tx.amount,
      app: tx.sharedApps[0],
    });
  };

  const handleCopySettlement = async () => {
    const lines: string[] = [
      `${group.name} — Settle Up`,
      `Total across ${bills.length} ${bills.length === 1 ? 'bill' : 'bills'}: ${formatCurrency(settlement.totalGroupSpend)}`,
      '---',
    ];
    if (settlement.transfers.length === 0) {
      lines.push('Everyone is settled up!');
    } else {
      for (const tx of settlement.transfers) {
        if (tx.sharedApps.length > 0) {
          const apps = tx.sharedApps.map((a) => PAYMENT_APP_LABELS[a]).join(' / ');
          lines.push(`${tx.from.name} → ${tx.to.name}: ${formatCurrency(tx.amount)} (${apps})`);
        } else if (tx.viaBridge) {
          const leg1 = tx.viaBridge.leg1Apps.map((a) => PAYMENT_APP_LABELS[a]).join('/');
          const leg2 = tx.viaBridge.leg2Apps.map((a) => PAYMENT_APP_LABELS[a]).join('/');
          lines.push(
            `${tx.from.name} → ${tx.viaBridge.bridge.name} (${leg1}) → ${tx.to.name} (${leg2}): ${formatCurrency(tx.amount)}`
          );
        } else {
          lines.push(`${tx.from.name} → ${tx.to.name}: ${formatCurrency(tx.amount)} (no shared app)`);
        }
      }
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may be unavailable on non-HTTPS LAN origins
    }
  };

  const personById = useMemo(
    () => new Map(group.people.map((p) => [p.id, p])),
    [group.people]
  );

  return (
    <div className="flex h-full w-full flex-col bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/95 px-3 backdrop-blur">
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={onBack}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-300 hover:bg-slate-800 hover:text-white"
            aria-label="Back to groups"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <input
              type="text"
              value={group.name}
              onChange={(e) =>
                onUpdateGroup({
                  ...group,
                  name: e.target.value,
                  updatedAt: Date.now(),
                })
              }
              placeholder="Group name..."
              className="w-full truncate rounded-lg bg-transparent px-1 py-0.5 text-base font-bold text-white outline-none focus:bg-slate-800"
            />
            <p className="px-1 text-xs text-slate-400">
              {bills.length} {bills.length === 1 ? 'bill' : 'bills'} •{' '}
              <span className="font-mono text-amber-300">
                {formatCurrency(settlement.totalGroupSpend)}
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={onOpenShare}
            className={`flex h-10 items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold active:scale-95 ${
              group.cloudSynced
                ? 'border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
                : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
            }`}
            title="Share & live sync group"
          >
            {group.cloudSynced ? (
              <Cloud className="h-4 w-4" />
            ) : (
              <Share2 className="h-4 w-4" />
            )}
            <span className="hidden sm:inline">{group.cloudSynced ? 'Live' : 'Share'}</span>
          </button>
          <button
            onClick={onAddBill}
            className="flex h-10 items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 text-sm font-bold text-slate-950 hover:bg-amber-300 active:scale-95"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" />
            Add Bill
          </button>
        </div>
      </header>

      {/* Tabs */}
      <nav className="flex shrink-0 border-b border-slate-800 bg-slate-900/60 px-3">
        {(
          [
            { id: 'bills', label: `Bills (${bills.length})`, icon: Receipt },
            {
              id: 'settle',
              label:
                settlement.transfers.length > 0
                  ? `Settle (${settlement.transfers.length})`
                  : 'Settle Up',
              icon: Scale,
            },
            { id: 'members', label: `People (${group.people.length})`, icon: Users },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex flex-1 items-center justify-center gap-1.5 border-b-2 py-3 text-sm font-semibold transition ${
                active
                  ? 'border-amber-400 text-amber-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* Claim Identity Banner — lets a joined member link themselves so "(You)" & global payment apps sync */}
      {authUser && group.cloudSynced && !myClaimedPerson && (
        <div className="shrink-0 border-b border-amber-400/20 bg-amber-400/10 px-4 py-2.5">
          <div className="mx-auto flex max-w-2xl flex-col gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
              <UserCheck className="h-4 w-4 shrink-0 text-amber-400" />
              <span>Who are you in this group? (Syncs your payment apps)</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {unclaimedPeople.map((p) => (
                <button
                  key={p.id}
                  onClick={() => handleClaimPerson(p.id)}
                  className="flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 active:scale-95"
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: p.color }}
                  />
                  {p.name}
                </button>
              ))}
              <button
                onClick={handleAddMyself}
                className="flex items-center gap-1 rounded-full border border-dashed border-amber-400/50 bg-slate-950/60 px-2.5 py-1 text-xs font-semibold text-amber-300 hover:bg-slate-900 active:scale-95"
              >
                <Plus className="h-3 w-3" /> Add myself as{' '}
                {userProfile.displayName || authUser.name.split(' ')[0]}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab Content */}
      <main className="flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-2xl space-y-4">
          {/* BILLS TAB */}
          {activeTab === 'bills' && (
            <>
              {bills.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center space-y-3">
                  <Receipt className="mx-auto h-8 w-8 text-slate-600" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-300">No bills in this group</p>
                    <p className="text-xs text-slate-500">
                      Add your first receipt, highlight items by person, and pick who paid.
                    </p>
                  </div>
                  <button
                    onClick={onAddBill}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300"
                  >
                    <Plus className="h-4 w-4" /> Add First Bill
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {bills.map((bill) => {
                    const summary = computeBillSummary(
                      bill.highlights,
                      group.people,
                      bill.manualTotal,
                      bill.manualTip,
                      {
                        billSplitMode: bill.billSplitMode,
                        evenSplitPersonIds: bill.evenSplitPersonIds,
                      }
                    );
                    const payer = personById.get(bill.paidByPersonId);
                    const isEvenSplit = bill.billSplitMode === 'even';
                    const itemCount = bill.highlights.filter((h) => h.role === 'item').length;
                    const evenCount =
                      bill.evenSplitPersonIds && bill.evenSplitPersonIds.length > 0
                        ? bill.evenSplitPersonIds.length
                        : group.people.length;
                    const dateStr = new Date(bill.createdAt).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric',
                    });

                    return (
                      <div
                        key={bill.id}
                        onClick={() => onOpenBill(bill.id)}
                        className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-3.5 transition hover:border-slate-700 hover:bg-slate-900 active:scale-[0.99]"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2">
                            <h3 className="truncate text-sm font-bold text-white">{bill.title}</h3>
                            <span className="shrink-0 text-[10px] text-slate-500">{dateStr}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                            {payer && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200">
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{ backgroundColor: payer.color }}
                                />
                                Paid by {payer.name}
                              </span>
                            )}
                            <span>
                              {isEvenSplit
                                ? `Even split ÷ ${evenCount}`
                                : `${itemCount} ${itemCount === 1 ? 'item' : 'items'}`}
                            </span>
                            {(() => {
                              if (!authUser || bill.createdByUid === authUser.uid) return null;
                              const matched = bill.createdByUid
                                ? group.people.find((p) => p.uid === bill.createdByUid)
                                : undefined;
                              const name = matched?.name || bill.createdByName || '';
                              if (
                                !name ||
                                name.toLowerCase() === 'me' ||
                                name.toLowerCase() === 'you'
                              ) {
                                return null;
                              }
                              return (
                                <span className="text-[11px] text-slate-500">• by {name}</span>
                              );
                            })()}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <div className="font-mono text-sm font-bold text-amber-300">
                              {formatCurrency(summary.effectiveTotal)}
                            </div>
                            {summary.tipAmount > 0 && (
                              <div className="font-mono text-[10px] text-purple-300">
                                incl. {formatCurrency(summary.tipAmount)} tip
                              </div>
                            )}
                          </div>
                          {(!bill.createdByUid ||
                            !authUser ||
                            bill.createdByUid === authUser.uid ||
                            group.hostUid === authUser.uid) && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                if (confirm(`Delete bill "${bill.title}"?`)) {
                                  onDeleteBill(bill.id);
                                }
                              }}
                              className="rounded-lg p-1.5 text-slate-600 hover:bg-rose-500/10 hover:text-rose-400"
                              title="Delete bill"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* SETTLE UP TAB */}
          {activeTab === 'settle' && (
            <div className="space-y-5">
              {/* Suggested Transfers */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Suggested Transfers
                  </h2>
                  <button
                    onClick={handleCopySettlement}
                    className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> Copy Summary
                      </>
                    )}
                  </button>
                </div>

                {settlement.transfers.length === 0 ? (
                  <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-6 text-center space-y-1.5">
                    <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-400" />
                    <p className="text-sm font-semibold text-emerald-200">
                      Everyone is settled up!
                    </p>
                    <p className="text-xs text-slate-400">
                      Add bills or assign items to calculate who owes whom.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {settlement.transfers.map((tx) => (
                      <div
                        key={tx.id}
                        className="rounded-2xl border border-slate-800 bg-slate-900/90 p-3.5 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0 text-sm font-semibold text-white">
                            <span className="inline-flex items-center gap-1.5 truncate">
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{ backgroundColor: tx.from.color }}
                              />
                              <span className="truncate">{tx.from.name}</span>
                            </span>
                            <ArrowRight className="h-4 w-4 shrink-0 text-slate-500" />
                            <span className="inline-flex items-center gap-1.5 truncate">
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{ backgroundColor: tx.to.color }}
                              />
                              <span className="truncate">{tx.to.name}</span>
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono text-base font-bold text-amber-300">
                              {formatCurrency(tx.amount)}
                            </span>
                            <button
                              onClick={() => handleMarkTransferPaid(tx)}
                              className="rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-500/30 hover:bg-emerald-500/25 active:scale-95"
                            >
                              Mark Paid
                            </button>
                          </div>
                        </div>

                        {/* Payment App Compatibility Row */}
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {tx.sharedApps.length > 0 ? (
                            <>
                              <span className="text-slate-500">Pay via:</span>
                              {tx.sharedApps.map((app) => (
                                <span
                                  key={app}
                                  className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-300"
                                >
                                  {PAYMENT_APP_LABELS[app]}
                                </span>
                              ))}
                            </>
                          ) : tx.viaBridge ? (
                            <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-sky-500/10 px-2.5 py-1.5 text-sky-200">
                              <Shuffle className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                              <span>
                                No direct app — relay via{' '}
                                <strong>{tx.viaBridge.bridge.name}</strong> (
                                {tx.viaBridge.leg1Apps.map((a) => PAYMENT_APP_LABELS[a]).join('/')}{' '}
                                →{' '}
                                {tx.viaBridge.leg2Apps.map((a) => PAYMENT_APP_LABELS[a]).join('/')})
                              </span>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-2.5 py-1 text-amber-300">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>No shared payment app — settle in cash or update apps</span>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Net Balances */}
              <section className="space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Net Balances
                </h2>
                <div className="space-y-2">
                  {settlement.balances.map((b) => (
                    <div
                      key={b.person.id}
                      className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-900/60 px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-3 w-3 shrink-0 rounded-full"
                            style={{ backgroundColor: b.person.color }}
                          />
                          <span className="truncate text-sm font-semibold text-white">
                            {b.person.name}
                          </span>
                          {isMe(b.person) && (
                            <span className="rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                              You
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                          Paid {formatCurrency(b.totalPaid)} • Share {formatCurrency(b.totalOwed)}
                        </p>
                      </div>
                      <div
                        className={`font-mono text-sm font-bold ${
                          b.net > 0.01
                            ? 'text-emerald-400'
                            : b.net < -0.01
                            ? 'text-rose-400'
                            : 'text-slate-500'
                        }`}
                      >
                        {b.net > 0.01
                          ? `+${formatCurrency(b.net)}`
                          : b.net < -0.01
                          ? `-${formatCurrency(Math.abs(b.net))}`
                          : 'Settled'}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Recorded Payments */}
              {payments.length > 0 && (
                <section className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Recorded Payments ({payments.length})
                  </h2>
                  <div className="space-y-1.5">
                    {payments.map((pay) => {
                      const from = personById.get(pay.fromPersonId);
                      const to = personById.get(pay.toPersonId);
                      return (
                        <div
                          key={pay.id}
                          className="flex items-center justify-between rounded-xl border border-slate-800/60 bg-slate-900/40 px-3 py-2 text-xs text-slate-300"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                            <span className="truncate">
                              <strong>{from?.name ?? 'Someone'}</strong> paid{' '}
                              <strong>{to?.name ?? 'Someone'}</strong>{' '}
                              <span className="font-mono text-emerald-300">
                                {formatCurrency(pay.amount)}
                              </span>
                              {pay.app ? ` via ${PAYMENT_APP_LABELS[pay.app]}` : ''}
                            </span>
                          </div>
                          <button
                            onClick={() => onDeletePayment(pay.id)}
                            className="ml-2 rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                            title="Undo recorded payment"
                          >
                            <Undo2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* MEMBERS TAB */}
          {activeTab === 'members' && (
            <div className="space-y-4">
              <form onSubmit={handleAddPerson} className="flex gap-2">
                <input
                  type="text"
                  value={newPersonName}
                  onChange={(e) => setNewPersonName(e.target.value)}
                  placeholder="Add person name..."
                  className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400"
                />
                <button
                  type="submit"
                  disabled={!newPersonName.trim()}
                  className="rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-40"
                >
                  Add
                </button>
              </form>

              <p className="text-xs text-slate-400">
                Select which payment apps each person uses — the Settle Up tab will automatically
                match people who share an app (or suggest a bridge person).
              </p>

              <div className="space-y-3">
                {group.people.map((person) => (
                  <div
                    key={person.id}
                    className="rounded-2xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 flex-1 min-w-0">
                        <span
                          className="h-4 w-4 shrink-0 rounded-full"
                          style={{ backgroundColor: person.color }}
                        />
                        <input
                          type="text"
                          value={person.name}
                          onChange={(e) => handleRenamePerson(person.id, e.target.value)}
                          className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-white outline-none focus:underline"
                        />
                        {isMe(person) && (
                          <span className="shrink-0 rounded-full bg-amber-400/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                            You
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {authUser && !person.uid && !myClaimedPerson && (
                          <button
                            onClick={() => handleClaimPerson(person.id)}
                            className="rounded-lg bg-amber-400/15 px-2 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-400/25"
                          >
                            That&apos;s me
                          </button>
                        )}
                        {group.people.length > 1 && (
                          <button
                            onClick={() => handleRemovePerson(person.id)}
                            className="rounded-lg p-1.5 text-slate-600 hover:bg-rose-500/10 hover:text-rose-400"
                            title="Remove person"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {ALL_PAYMENT_APPS.map((app) => {
                        const active = person.paymentApps.includes(app);
                        return (
                          <button
                            key={app}
                            type="button"
                            onClick={() => handleTogglePaymentApp(person.id, app)}
                            className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                              active
                                ? 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/40'
                                : 'bg-slate-950 text-slate-500 hover:text-slate-300'
                            }`}
                          >
                            {PAYMENT_APP_LABELS[app]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
