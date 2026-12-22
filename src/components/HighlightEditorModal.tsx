import React, { useState, useEffect } from 'react';
import { Trash2, X, Users, Equal, Sliders, DollarSign } from 'lucide-react';
import { Highlight, HighlightRole, Person, SplitMode } from '../types';
import { formatCurrency, getHighlightPersonAmounts } from '../utils/math';

interface HighlightEditorModalProps {
  highlight: Highlight | null;
  people: Person[];
  onClose: () => void;
  onUpdate: (updated: Highlight) => void;
  onDelete: (id: string) => void;
}

export const HighlightEditorModal: React.FC<HighlightEditorModalProps> = ({
  highlight,
  people,
  onClose,
  onUpdate,
  onDelete,
}) => {
  const [amountInput, setAmountInput] = useState('');
  const [viewport, setViewport] = useState<{ height: number; offsetTop: number } | null>(null);

  useEffect(() => {
    if (!highlight) return;
    const vv = window.visualViewport;
    if (!vv) return;

    const sync = () => {
      setViewport({
        height: Math.round(vv.height),
        offsetTop: Math.round(vv.offsetTop),
      });
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
    };
  }, [highlight?.id]);

  useEffect(() => {
    if (highlight) {
      setAmountInput(highlight.amount !== null ? highlight.amount.toFixed(2) : '');
    }
  }, [highlight?.id]);

  if (!highlight) return null;

  const commitAmount = (raw: string) => {
    setAmountInput(raw);
    const parsed = parseFloat(raw);
    if (!Number.isNaN(parsed) && parsed >= 0) {
      onUpdate({
        ...highlight,
        amount: Math.round(parsed * 100) / 100,
        ocrStatus: 'manual',
      });
    } else if (raw.trim() === '') {
      onUpdate({ ...highlight, amount: null, ocrStatus: 'manual' });
    }
  };

  const handleRoleChange = (role: HighlightRole) => {
    onUpdate({
      ...highlight,
      role,
      assignees:
        role === 'item'
          ? highlight.assignees.length > 0
            ? highlight.assignees
            : [people[0]?.id].filter(Boolean)
          : [],
    });
  };

  const togglePerson = (personId: string) => {
    const exists = highlight.assignees.includes(personId);
    const nextAssignees = exists
      ? highlight.assignees.filter((id) => id !== personId)
      : [...highlight.assignees, personId];

    const nextShares = { ...highlight.shares };
    if (!exists && nextShares[personId] === undefined) {
      nextShares[personId] = highlight.splitMode === 'exact' ? 0 : 1;
    }

    const nextStrokes =
      nextAssignees.length === 1 && highlight.strokes.length === 1
        ? [
            {
              ...highlight.strokes[0],
              color:
                people.find((p) => p.id === nextAssignees[0])?.color ??
                highlight.strokes[0].color,
            },
          ]
        : highlight.strokes;

    onUpdate({
      ...highlight,
      assignees: nextAssignees,
      shares: nextShares,
      strokes: nextStrokes,
    });
  };

  const handleSplitModeChange = (mode: SplitMode) => {
    const nextShares: Record<string, number> = {};
    const amt = highlight.amount ?? 0;
    const count = Math.max(1, highlight.assignees.length);

    if (mode === 'ratio') {
      for (const pid of highlight.assignees) {
        nextShares[pid] = highlight.splitMode === 'ratio' ? highlight.shares[pid] ?? 1 : 1;
      }
    } else if (mode === 'exact') {
      const equalShare = Math.round((amt / count) * 100) / 100;
      highlight.assignees.forEach((pid, idx) => {
        if (idx === highlight.assignees.length - 1) {
          const prevSum = equalShare * (highlight.assignees.length - 1);
          nextShares[pid] = Math.max(0, Math.round((amt - prevSum) * 100) / 100);
        } else {
          nextShares[pid] = equalShare;
        }
      });
    }

    onUpdate({
      ...highlight,
      splitMode: mode,
      shares: nextShares,
    });
  };

  const updateShare = (personId: string, value: number) => {
    onUpdate({
      ...highlight,
      shares: {
        ...highlight.shares,
        [personId]: Math.max(0, value),
      },
    });
  };

  const computedShares = getHighlightPersonAmounts(highlight);
  const exactSum =
    highlight.splitMode === 'exact'
      ? highlight.assignees.reduce((acc, pid) => acc + (highlight.shares[pid] ?? 0), 0)
      : 0;
  const exactRemainder =
    highlight.splitMode === 'exact' && highlight.amount !== null
      ? Math.round((highlight.amount - exactSum) * 100) / 100
      : 0;

  return (
    <div
      className="fixed left-0 right-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
      style={
        viewport
          ? { top: `${viewport.offsetTop}px`, height: `${viewport.height}px` }
          : { top: 0, bottom: 0 }
      }
      onClick={onClose}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onClose();
        }}
        className="flex w-full max-w-md flex-col rounded-t-2xl border border-slate-800 bg-slate-900 shadow-2xl sm:rounded-2xl"
        style={{
          maxHeight: viewport ? `${Math.max(220, viewport.height - 16)}px` : '90dvh',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-800/80 px-5 py-3.5">
          <div className="min-w-0 pr-2">
            <h3 className="truncate text-base font-semibold text-white">
              {highlight.label ? highlight.label : 'Edit Highlight'}
            </h3>
            {highlight.ocrRawText && (
              <p className="text-xs text-slate-400">
                Detected: <span className="font-mono text-slate-300">{highlight.ocrRawText}</span>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body (shrinks cleanly when mobile keyboard opens) */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Amount Input */}
          <div>
            <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
              Amount
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-lg text-slate-400">
                $
              </span>
              <input
                type="number"
                inputMode="decimal"
                enterKeyHint="done"
                step="0.01"
                min="0"
                value={amountInput}
                onChange={(e) => commitAmount(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                placeholder="0.00"
                autoFocus={highlight.amount === null}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2.5 pl-8 pr-4 font-mono text-xl font-semibold text-white outline-none focus:border-amber-400"
              />
            </div>
          </div>

          {/* Role Selector */}
          <div>
            <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
              Type
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'item', label: 'Item' },
                  { id: 'subtotal', label: 'Subtotal' },
                  { id: 'tip', label: 'Tip' },
                  { id: 'total', label: 'Total' },
                ] as { id: HighlightRole; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleRoleChange(opt.id)}
                  className={`rounded-xl border px-2 py-2 text-xs font-semibold transition ${
                    highlight.role === opt.id
                      ? opt.id === 'total'
                        ? 'border-rose-500 bg-rose-500/20 text-rose-200'
                        : opt.id === 'tip'
                        ? 'border-purple-500 bg-purple-500/20 text-purple-200'
                        : 'border-amber-400 bg-amber-400/15 text-amber-200'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Assignees & Custom Splits (for items) */}
          {highlight.role === 'item' && (
            <div className="space-y-4">
              <div>
                <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-slate-400">
                  <Users className="h-3.5 w-3.5" /> Assigned To
                </label>
                <div className="flex flex-wrap gap-2">
                  {people.map((person) => {
                    const active = highlight.assignees.includes(person.id);
                    return (
                      <button
                        key={person.id}
                        type="button"
                        onClick={() => togglePerson(person.id)}
                        className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition active:scale-95 ${
                          active
                            ? 'border-white/40 bg-slate-800 text-white'
                            : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700'
                        }`}
                      >
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: person.color }}
                        />
                        {person.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Split Mode when 2+ people are assigned */}
              {highlight.assignees.length > 1 && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-300">Split Method</span>
                    <div className="flex rounded-lg bg-slate-900 p-0.5">
                      {(
                        [
                          { id: 'equal', label: 'Equal', icon: Equal },
                          { id: 'ratio', label: 'Ratio', icon: Sliders },
                          { id: 'exact', label: 'Exact $', icon: DollarSign },
                        ] as const
                      ).map((m) => {
                        const Icon = m.icon;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => handleSplitModeChange(m.id)}
                            className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                              highlight.splitMode === m.id
                                ? 'bg-amber-400 text-slate-950'
                                : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            <Icon className="h-3 w-3" />
                            {m.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Per-person split controls */}
                  <div className="space-y-2">
                    {highlight.assignees.map((pid) => {
                      const person = people.find((p) => p.id === pid);
                      if (!person) return null;
                      const amt = computedShares[pid] ?? 0;

                      return (
                        <div key={pid} className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: person.color }}
                            />
                            <span className="truncate text-sm text-slate-200">{person.name}</span>
                          </div>

                          <div className="flex items-center gap-2">
                            {highlight.splitMode === 'ratio' && (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateShare(pid, Math.max(0, (highlight.shares[pid] ?? 1) - 1))
                                  }
                                  className="h-7 w-7 rounded-lg bg-slate-800 text-sm font-bold text-slate-200 hover:bg-slate-700"
                                >
                                  -
                                </button>
                                <input
                                  type="number"
                                  inputMode="decimal"
                                  enterKeyHint="done"
                                  min="0"
                                  step="0.5"
                                  value={highlight.shares[pid] ?? 1}
                                  onChange={(e) =>
                                    updateShare(pid, parseFloat(e.target.value) || 0)
                                  }
                                  className="w-12 rounded-lg border border-slate-700 bg-slate-900 py-1 text-center font-mono text-xs text-white"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateShare(pid, (highlight.shares[pid] ?? 1) + 1)
                                  }
                                  className="h-7 w-7 rounded-lg bg-slate-800 text-sm font-bold text-slate-200 hover:bg-slate-700"
                                >
                                  +
                                </button>
                              </div>
                            )}

                            {highlight.splitMode === 'exact' && (
                              <input
                                type="number"
                                inputMode="decimal"
                                enterKeyHint="done"
                                min="0"
                                step="0.01"
                                value={highlight.shares[pid] ?? 0}
                                onChange={(e) =>
                                  updateShare(pid, parseFloat(e.target.value) || 0)
                                }
                                className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-right font-mono text-xs text-white"
                              />
                            )}

                            <span className="w-16 text-right font-mono text-xs font-semibold text-amber-300">
                              {formatCurrency(amt)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {highlight.splitMode === 'exact' && Math.abs(exactRemainder) > 0.009 && (
                    <div className="mt-2.5 flex items-center justify-between rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-300">
                      <span>
                        {exactRemainder > 0
                          ? `Unassigned: ${formatCurrency(exactRemainder)}`
                          : `Over by: ${formatCurrency(Math.abs(exactRemainder))}`}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const lastId = highlight.assignees[highlight.assignees.length - 1];
                          if (!lastId) return;
                          const nextVal = Math.max(
                            0,
                            Math.round(((highlight.shares[lastId] ?? 0) + exactRemainder) * 100) /
                              100
                          );
                          updateShare(lastId, nextVal);
                        }}
                        className="font-semibold underline hover:text-amber-200"
                      >
                        Auto-balance
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Footer Actions */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-800 px-5 py-3">
          <button
            type="button"
            onClick={() => {
              onDelete(highlight.id);
              onClose();
            }}
            className="flex items-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-rose-400 hover:bg-rose-500/10"
          >
            <Trash2 className="h-4 w-4" /> Delete
          </button>
          <button
            type="submit"
            className="rounded-xl bg-amber-400 px-6 py-2.5 text-sm font-bold text-slate-950 hover:bg-amber-300 active:scale-95"
          >
            Done
          </button>
        </div>
      </form>
    </div>
  );
};
