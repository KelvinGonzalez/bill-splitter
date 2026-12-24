import React, { useState } from 'react';
import {
  Plus,
  Users,
  ChevronRight,
  ChevronDown,
  Trash2,
  Sparkles,
  X,
  Cloud,
  LogOut,
  User,
  Archive,
  ArchiveRestore,
} from 'lucide-react';
import { AuthUser, Bill, Group, UserProfile } from '../types';

interface GroupsHomeProps {
  groups: Group[];
  allBills: Bill[];
  archivedIds: Set<string>;
  authUser: AuthUser | null;
  userProfile: UserProfile;
  onOpenProfile: () => void;
  onSelectGroup: (groupId: string) => void;
  onCreateGroup: (name: string, memberNames: string[]) => void;
  onDeleteGroup: (groupId: string) => void;
  onToggleArchiveGroup: (groupId: string) => void;
  onQuickReceipt: () => void;
}

export const GroupsHome: React.FC<GroupsHomeProps> = ({
  groups,
  allBills,
  archivedIds,
  authUser,
  userProfile,
  onOpenProfile,
  onSelectGroup,
  onCreateGroup,
  onDeleteGroup,
  onToggleArchiveGroup,
  onQuickReceipt,
}) => {
  const [showCreate, setShowCreate] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [membersInput, setMembersInput] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = groupName.trim();
    if (!trimmed) return;
    const extraNames = membersInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    onCreateGroup(trimmed, extraNames);
    setGroupName('');
    setMembersInput('');
    setShowCreate(false);
  };

  const regularGroups = groups.filter((g) => !g.isSingleBill && !archivedIds.has(g.id));
  const quickSplits = groups.filter((g) => g.isSingleBill && !archivedIds.has(g.id));
  const archivedItems = groups.filter((g) => archivedIds.has(g.id));

  const getFirstBill = (group: Group) => allBills.find((b) => b.groupId === group.id);

  const myDisplayName =
    userProfile.displayName || authUser?.name?.split(' ')[0] || 'Me';

  return (
    <div className="flex h-full w-full flex-col bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/95 px-4 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <img
            src="./icon.svg"
            alt="BillSplitter"
            className="h-9 w-9 rounded-xl shadow-sm ring-1 ring-slate-700/60"
          />
          <div>
            <h1 className="text-base font-bold leading-tight text-white">BillSplitter</h1>
            <p className="text-[11px] text-slate-400">Highlight &amp; Split</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onOpenProfile}
            className="flex h-10 items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 text-sm font-semibold text-slate-200 transition hover:text-white active:scale-95"
            title="Profile, payment apps & link another device"
          >
            <User className="h-4 w-4 text-amber-400" />
            <span className="max-w-[96px] truncate">{myDisplayName}</span>
          </button>

          <button
            onClick={() => setShowCreate(true)}
            className="flex h-10 items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 text-sm font-bold text-slate-950 hover:bg-amber-300 active:scale-95"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" />
            <span>New</span>
          </button>
        </div>
      </header>

      {/* Body */}
      <main className="flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-2xl space-y-5">
          {/* Quick Action Card */}
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-400/25 bg-gradient-to-br from-amber-400/10 to-slate-900 p-4">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-sm font-bold text-white">
                <Sparkles className="h-4 w-4 text-amber-400" />
                Quick Receipt Split
              </div>
              <p className="text-xs text-slate-400">
                One-off receipt split with its own people — doesn&apos;t clutter your groups.
              </p>
            </div>
            <button
              onClick={onQuickReceipt}
              className="shrink-0 rounded-xl bg-slate-800 px-4 py-3 text-sm font-semibold text-amber-300 ring-1 ring-amber-400/30 hover:bg-slate-700 active:scale-95"
            >
              Split Now
            </button>
          </div>

          {/* Groups List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Your Groups ({regularGroups.length})
              </h2>
            </div>

            {regularGroups.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center space-y-3">
                <Users className="mx-auto h-8 w-8 text-slate-600" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-300">No groups yet</p>
                  <p className="text-xs text-slate-500">
                    Create a group for a trip, dinner, or roommates to track multiple bills and
                    settle up cleanly.
                  </p>
                </div>
                <button
                  onClick={() => setShowCreate(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300"
                >
                  <Plus className="h-4 w-4" /> Create First Group
                </button>
              </div>
            ) : (
              regularGroups.map((group) => {
                const isHostOrLocal =
                  !group.cloudSynced || !group.hostUid || authUser?.uid === group.hostUid;
                return (
                  <div
                    key={group.id}
                    onClick={() => onSelectGroup(group.id)}
                    className="group flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 transition hover:border-slate-700 hover:bg-slate-900 active:scale-[0.99]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <h3 className="truncate text-base font-bold text-white">{group.name}</h3>
                      {group.cloudSynced && (
                        <span
                          className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300"
                          title="Synced to cloud"
                        >
                          <Cloud className="h-2.5 w-2.5" /> Live
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleArchiveGroup(group.id);
                        }}
                        className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-800 hover:text-amber-300"
                        title="Archive group (hides locally, stays shared for others)"
                      >
                        <Archive className="h-4 w-4" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          const msg = isHostOrLocal
                            ? group.cloudSynced
                              ? `Delete "${group.name}" and all its bills for everyone?`
                              : `Delete "${group.name}" and all its bills?`
                            : `Leave "${group.name}"? This only removes it from your device.`;
                          if (confirm(msg)) {
                            onDeleteGroup(group.id);
                          }
                        }}
                        className="rounded-lg p-1.5 text-slate-600 hover:bg-rose-500/10 hover:text-rose-400"
                        title={isHostOrLocal ? 'Delete group' : 'Leave group (local only)'}
                      >
                        {isHostOrLocal ? (
                          <Trash2 className="h-4 w-4" />
                        ) : (
                          <LogOut className="h-4 w-4" />
                        )}
                      </button>
                      <ChevronRight className="h-4 w-4 text-slate-500" />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Recent Quick Splits (standalone single receipts, each with its own people list) */}
          {quickSplits.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Recent Quick Splits ({quickSplits.length})
                </h2>
              </div>

              {quickSplits.map((qs) => {
                const firstBill = getFirstBill(qs);
                const title = firstBill?.title || qs.name;
                const dateStr = new Date(qs.createdAt).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                });
                const isHostOrLocal =
                  !qs.cloudSynced || !qs.hostUid || authUser?.uid === qs.hostUid;
                return (
                  <div
                    key={qs.id}
                    onClick={() => onSelectGroup(qs.id)}
                    className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-3.5 transition hover:border-slate-700 hover:bg-slate-900 active:scale-[0.99]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <h3 className="truncate text-sm font-bold text-white">{title}</h3>
                      {qs.cloudSynced && (
                        <span
                          className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300"
                          title="Synced to cloud"
                        >
                          <Cloud className="h-2.5 w-2.5" /> Live
                        </span>
                      )}
                      <span className="shrink-0 text-[10px] text-slate-500">{dateStr}</span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleArchiveGroup(qs.id);
                        }}
                        className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-800 hover:text-amber-300"
                        title="Archive quick split (hides locally, stays shared for others)"
                      >
                        <Archive className="h-4 w-4" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          const msg = isHostOrLocal
                            ? qs.cloudSynced
                              ? `Delete quick split "${title}" for everyone?`
                              : `Delete quick split "${title}"?`
                            : `Remove "${title}" from your device?`;
                          if (confirm(msg)) {
                            onDeleteGroup(qs.id);
                          }
                        }}
                        className="rounded-lg p-1.5 text-slate-600 hover:bg-rose-500/10 hover:text-rose-400"
                        title={isHostOrLocal ? 'Delete quick split' : 'Remove from your device'}
                      >
                        {isHostOrLocal ? (
                          <Trash2 className="h-4 w-4" />
                        ) : (
                          <LogOut className="h-4 w-4" />
                        )}
                      </button>
                      <ChevronRight className="h-4 w-4 text-slate-500" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Archived Groups & Quick Splits (hidden by default, reopen or restore anytime) */}
          {archivedItems.length > 0 && (
            <div className="space-y-2.5 pt-2">
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className="flex w-full items-center justify-between rounded-xl border border-slate-800/70 bg-slate-900/40 px-3.5 py-2.5 text-xs font-semibold text-slate-400 hover:text-slate-200"
              >
                <span className="flex items-center gap-2">
                  <Archive className="h-3.5 w-3.5 text-slate-500" />
                  Archived ({archivedItems.length})
                </span>
                {showArchived ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </button>

              {showArchived && (
                <div className="space-y-2">
                  {archivedItems.map((item) => {
                    const firstBill = item.isSingleBill ? getFirstBill(item) : undefined;
                    const title = firstBill?.title || item.name;
                    const isHostOrLocal =
                      !item.cloudSynced || !item.hostUid || authUser?.uid === item.hostUid;
                    return (
                      <div
                        key={item.id}
                        onClick={() => onSelectGroup(item.id)}
                        className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-800/60 bg-slate-900/35 p-3.5 opacity-80 transition hover:border-slate-700 hover:opacity-100 active:scale-[0.99]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <h3 className="truncate text-sm font-semibold text-slate-300">
                            {title}
                          </h3>
                          <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                            {item.isSingleBill ? 'Quick Split' : 'Group'}
                          </span>
                          {item.cloudSynced && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                              <Cloud className="h-2.5 w-2.5" /> Live
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleArchiveGroup(item.id);
                            }}
                            className="rounded-lg p-1.5 text-amber-400 hover:bg-amber-400/10"
                            title="Unarchive (restore to main list)"
                          >
                            <ArchiveRestore className="h-4 w-4" />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              const msg = isHostOrLocal
                                ? item.cloudSynced
                                  ? `Delete "${title}" for everyone?`
                                  : `Delete "${title}"?`
                                : `Remove "${title}" from your device?`;
                              if (confirm(msg)) {
                                onDeleteGroup(item.id);
                              }
                            }}
                            className="rounded-lg p-1.5 text-slate-600 hover:bg-rose-500/10 hover:text-rose-400"
                            title={isHostOrLocal ? 'Delete permanently' : 'Remove from your device'}
                          >
                            {isHostOrLocal ? (
                              <Trash2 className="h-4 w-4" />
                            ) : (
                              <LogOut className="h-4 w-4" />
                            )}
                          </button>
                          <ChevronRight className="h-4 w-4 text-slate-500" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Create Group Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setShowCreate(false)}
        >
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-md rounded-t-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl sm:rounded-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">New Group</h3>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                Group Name
              </label>
              <input
                type="text"
                autoFocus
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="e.g., San Juan Trip, Friday Dinner..."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                Other People (optional, comma-separated)
              </label>
              <input
                type="text"
                value={membersInput}
                onChange={(e) => setMembersInput(e.target.value)}
                placeholder="e.g., Carlos, Sofia, Luis"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-amber-400"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                &ldquo;{myDisplayName}&rdquo; is added automatically with your profile payment apps.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-xl px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!groupName.trim()}
                className="rounded-xl bg-amber-400 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-40"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
