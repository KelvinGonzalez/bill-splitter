import React, { useState } from 'react';
import {
  ChevronUp,
  ChevronDown,
  Copy,
  Check,
  AlertTriangle,
  CheckCircle2,
  ArrowRight,
  Shuffle,
} from 'lucide-react';
import { PAYMENT_APP_LABELS } from '../types';
import { BillSummary, formatCurrency } from '../utils/math';
import { findBestBridge, getSharedApps } from '../utils/settlement';

interface SummarySheetProps {
  summary: BillSummary;
  paidByPersonId?: string;
  manualTotal: number | null;
  onChangeManualTotal: (val: number | null) => void;
  manualTip: number | null;
  onChangeManualTip: (val: number | null) => void;
  expandedMobile: boolean;
  onToggleExpandedMobile: () => void;
}

export const SummarySheet: React.FC<SummarySheetProps> = ({
  summary,
  paidByPersonId,
  manualTotal,
  onChangeManualTotal,
  manualTip,
  onChangeManualTip,
  expandedMobile,
  onToggleExpandedMobile,
}) => {
  const [copied, setCopied] = useState(false);

  const allPeople = summary.perPerson.map((r) => r.person);
  const payer = summary.perPerson.find((r) => r.person.id === paidByPersonId)?.person ?? null;
  const owedToPayer = payer
    ? summary.perPerson.filter((r) => r.person.id !== payer.id && r.finalTotal > 0.009)
    : [];

  const handleCopySummary = async () => {
    const lines: string[] = [
      'Bill Split Summary',
      `Items Total: ${formatCurrency(summary.itemsSum)}`,
      ...(summary.tipAmount > 0 ? [`Tip: ${formatCurrency(summary.tipAmount)}`] : []),
      `Grand Total: ${formatCurrency(summary.effectiveTotal)} (×${summary.multiplier.toFixed(3)} / +${summary.extraPercent.toFixed(1)}%)`,
      ...(payer ? [`Paid by: ${payer.name}`] : []),
      '---',
    ];
    for (const row of summary.perPerson) {
      if (row.itemCount === 0 && row.finalTotal === 0) continue;
      lines.push(
        `${row.person.name}: ${formatCurrency(row.finalTotal)} (items ${formatCurrency(row.itemsSubtotal)})`
      );
    }
    if (payer && owedToPayer.length > 0) {
      lines.push('---');
      for (const row of owedToPayer) {
        const shared = getSharedApps(row.person, payer);
        const digitalShared = shared.filter((a) => a !== 'cash');
        const bridge =
          digitalShared.length === 0 ? findBestBridge(row.person, payer, allPeople) : undefined;

        if (shared.length > 0) {
          const via = shared.map((a) => PAYMENT_APP_LABELS[a]).join(' / ');
          lines.push(`${row.person.name} → ${payer.name}: ${formatCurrency(row.finalTotal)} (${via})`);
        } else if (bridge) {
          const leg1 = bridge.leg1Apps.map((a) => PAYMENT_APP_LABELS[a]).join('/');
          const leg2 = bridge.leg2Apps.map((a) => PAYMENT_APP_LABELS[a]).join('/');
          lines.push(
            `${row.person.name} → ${bridge.bridge.name} (${leg1}) → ${payer.name} (${leg2}): ${formatCurrency(row.finalTotal)}`
          );
        } else {
          lines.push(`${row.person.name} → ${payer.name}: ${formatCurrency(row.finalTotal)}`);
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

  const subtotalMatches =
    summary.subtotalDiff !== null && Math.abs(summary.subtotalDiff) < 0.02;

  const content = (
    <div className="flex flex-col gap-4">
      {/* Formula Overview Card */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between text-xs">
          <span className="text-slate-400">Items Sum (a + b + ...)</span>
          <div className="flex items-center gap-1.5">
            <span className="font-mono font-semibold text-white">
              {formatCurrency(summary.itemsSum)}
            </span>
            {summary.highlightedSubtotal !== null &&
              (subtotalMatches ? (
                <span
                  className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300"
                  title="Matches highlighted subtotal"
                >
                  <CheckCircle2 className="h-3 w-3" /> Match
                </span>
              ) : (
                <span
                  className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300"
                  title={`Highlighted subtotal is ${formatCurrency(summary.highlightedSubtotal)}`}
                >
                  <AlertTriangle className="h-3 w-3" />
                  {summary.subtotalDiff! > 0 ? '+' : ''}
                  {formatCurrency(summary.subtotalDiff)}
                </span>
              ))}
          </div>
        </div>

        <div className="flex items-center justify-between text-xs">
          <span className="text-slate-400">Bill Total</span>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">$</span>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              placeholder={
                summary.billTotal !== null
                  ? summary.billTotal.toFixed(2)
                  : summary.itemsSum.toFixed(2)
              }
              value={manualTotal !== null ? manualTotal : ''}
              onChange={(e) => {
                const v = e.target.value;
                if (v.trim() === '') {
                  onChangeManualTotal(null);
                } else {
                  const n = parseFloat(v);
                  if (!Number.isNaN(n) && n >= 0) onChangeManualTotal(n);
                }
              }}
              className="w-24 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-right font-mono text-xs font-semibold text-rose-300 outline-none focus:border-rose-400"
              title="Highlight Total on receipt or type override here"
            />
          </div>
        </div>

        <div className="flex items-center justify-between text-xs">
          <span className="text-slate-400">Tip</span>
          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-1">
              {[15, 18, 20, 22].map((pct) => {
                const base = summary.highlightedSubtotal ?? summary.itemsSum;
                return (
                  <button
                    key={pct}
                    type="button"
                    disabled={base <= 0}
                    onClick={() =>
                      onChangeManualTip(Math.round(base * (pct / 100) * 100) / 100)
                    }
                    className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-purple-300 hover:bg-purple-500/20 disabled:opacity-35"
                    title={`Set tip to ${pct}% of subtotal`}
                  >
                    {pct}%
                  </button>
                );
              })}
            </div>
            <span className="text-slate-500">$</span>
            <input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              placeholder={summary.tipAmount > 0 ? summary.tipAmount.toFixed(2) : '0.00'}
              value={manualTip !== null ? manualTip : ''}
              onChange={(e) => {
                const v = e.target.value;
                if (v.trim() === '') {
                  onChangeManualTip(null);
                } else {
                  const n = parseFloat(v);
                  if (!Number.isNaN(n) && n >= 0) onChangeManualTip(n);
                }
              }}
              className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-right font-mono text-xs font-semibold text-purple-300 outline-none focus:border-purple-400"
              title="Highlight Tip on receipt or type override here"
            />
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-slate-800/80 pt-2 text-xs">
          <span className="text-slate-400">Grand Total (×{summary.multiplier.toFixed(3)})</span>
          <span className="font-mono font-bold text-amber-300">
            {formatCurrency(summary.effectiveTotal)}{' '}
            <span className="font-normal text-slate-400">
              ({summary.extraPercent >= 0 ? '+' : ''}
              {summary.extraPercent.toFixed(1)}%)
            </span>
          </span>
        </div>
      </div>

      {/* Per-Person Breakdown */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Per Person
          </h4>
          <button
            onClick={handleCopySummary}
            className="flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 active:scale-95"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" /> Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" /> Copy Split
              </>
            )}
          </button>
        </div>

        {summary.perPerson.map((row) => (
          <div
            key={row.person.id}
            className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-900/70 px-3.5 py-2.5"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className="h-3 w-3 shrink-0 rounded-full"
                  style={{ backgroundColor: row.person.color }}
                />
                <span className="truncate text-sm font-semibold text-white">
                  {row.person.name}
                </span>
                <span className="text-[11px] text-slate-500">
                  {row.itemCount} {row.itemCount === 1 ? 'item' : 'items'}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                <span className="font-mono">
                  {formatCurrency(row.itemsSubtotal)} × {summary.multiplier.toFixed(2)}
                </span>
                {row.person.paymentApps.length > 0 && (
                  <span className="text-slate-600">•</span>
                )}
                {row.person.paymentApps.slice(0, 3).map((app) => (
                  <span
                    key={app}
                    className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300"
                  >
                    {PAYMENT_APP_LABELS[app]}
                  </span>
                ))}
              </div>
            </div>

            <div className="text-right">
              <div className="font-mono text-base font-bold text-white">
                {formatCurrency(row.finalTotal)}
              </div>
              {row.multiplierExtra > 0.005 && (
                <div className="font-mono text-[10px] text-slate-400">
                  +{formatCurrency(row.multiplierExtra)} extra
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Direct Transfers for this Bill */}
      {payer && owedToPayer.length > 0 && (
        <div className="space-y-2 pt-1">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Who Owes {payer.name}
          </h4>
          {owedToPayer.map((row) => {
            const shared = getSharedApps(row.person, payer);
            const digitalShared = shared.filter((a) => a !== 'cash');
            const bridge =
              digitalShared.length === 0
                ? findBestBridge(row.person, payer, allPeople)
                : undefined;
            const bothConfiguredApps =
              row.person.paymentApps.length > 0 && payer.paymentApps.length > 0;

            return (
              <div
                key={row.person.id}
                className="rounded-xl border border-slate-800/80 bg-slate-950/70 px-3 py-2 space-y-1.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-white">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: row.person.color }}
                    />
                    <span>{row.person.name}</span>
                    <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: payer.color }}
                    />
                    <span>{payer.name}</span>
                  </div>
                  <span className="font-mono text-sm font-bold text-amber-300">
                    {formatCurrency(row.finalTotal)}
                  </span>
                </div>
                {shared.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1">
                    {shared.map((app) => (
                      <span
                        key={app}
                        className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300"
                      >
                        {PAYMENT_APP_LABELS[app]}
                      </span>
                    ))}
                  </div>
                ) : bridge ? (
                  <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-sky-500/10 px-2 py-1 text-[11px] text-sky-200">
                    <Shuffle className="h-3 w-3 shrink-0 text-sky-400" />
                    <span>
                      Relay via <strong>{bridge.bridge.name}</strong> (
                      {bridge.leg1Apps.map((a) => PAYMENT_APP_LABELS[a]).join('/')} →{' '}
                      {bridge.leg2Apps.map((a) => PAYMENT_APP_LABELS[a]).join('/')})
                    </span>
                  </div>
                ) : bothConfiguredApps ? (
                  <div className="flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    <span>No shared payment app</span>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-96 lg:flex-col lg:border-l lg:border-slate-800 lg:bg-slate-900/95 lg:p-4 lg:overflow-y-auto">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-white">Live Split</h3>
          <span className="font-mono text-sm font-bold text-amber-300">
            {formatCurrency(summary.effectiveTotal)}
          </span>
        </div>
        {content}
      </aside>

      {/* Mobile Collapsible Bottom Drawer */}
      <div className="lg:hidden border-t border-slate-800 bg-slate-900/95 backdrop-blur">
        <button
          onClick={onToggleExpandedMobile}
          className="flex w-full items-center justify-between px-4 py-2.5 text-left"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-xs font-semibold text-slate-300">Split</span>
            <div className="flex items-center gap-1.5 overflow-hidden">
              {summary.perPerson
                .filter((r) => r.finalTotal > 0)
                .slice(0, 3)
                .map((r) => (
                  <span
                    key={r.person.id}
                    className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-mono text-slate-200"
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: r.person.color }}
                    />
                    {formatCurrency(r.finalTotal)}
                  </span>
                ))}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-sm font-bold text-amber-300">
              {formatCurrency(summary.effectiveTotal)}
            </span>
            {expandedMobile ? (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronUp className="h-4 w-4 text-slate-400" />
            )}
          </div>
        </button>

        {expandedMobile && (
          <div className="max-h-[55vh] overflow-y-auto px-4 pb-4 pt-1">{content}</div>
        )}
      </div>
    </>
  );
};
