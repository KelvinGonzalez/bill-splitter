import { useEffect, useState, useMemo, useRef } from 'react';
import { Cloud, Loader2, Smartphone, X } from 'lucide-react';
import {
  AuthUser,
  Bill,
  DEFAULT_PEOPLE,
  Group,
  PERSON_PALETTE,
  Person,
  SavedGroupRef,
  SettlementPayment,
  UserProfile,
} from './types';
import { computeBillSummary } from './utils/math';
import {
  deleteBill,
  deleteGroupCascade,
  deletePayment,
  getAllBills,
  getAllGroups,
  getPaymentsForGroup,
  replaceBillsForGroup,
  replacePaymentsForGroup,
  saveBill,
  saveGroup,
  savePayment,
} from './utils/db';
import {
  deleteBillFromCloud,
  deleteGroupFromCloud,
  deletePaymentFromCloud,
  getLocalUserProfile,
  joinGroupFromCloud,
  linkDeviceFromInput,
  loadCloudUserProfile,
  publishGroupToCloud,
  saveCloudUserProfile,
  saveLocalUserProfile,
  subscribeAuthState,
  subscribeToCloudGroupDoc,
  syncBillToCloud,
  syncGroupMetaToCloud,
  syncPaymentToCloud,
} from './utils/firebaseSync';
import { GroupsHome } from './components/GroupsHome';
import { GroupDetail } from './components/GroupDetail';
import { BillEditor } from './components/BillEditor';
import { ShareGroupModal } from './components/ShareGroupModal';
import { ProfileModal } from './components/ProfileModal';
import { shouldIgnoreAppPopState, useBackToClose } from './utils/useBackToClose';

interface PendingJoin {
  groupId: string;
  name: string;
}

function parseJoinHash(): PendingJoin | null {
  const hash = window.location.hash || '';
  if (!hash.startsWith('#/join')) return null;
  const qIndex = hash.indexOf('?');
  if (qIndex === -1) return null;
  const params = new URLSearchParams(hash.slice(qIndex + 1));
  const groupId = params.get('groupId')?.trim();
  if (!groupId) return null;
  return {
    groupId,
    name: params.get('name')?.trim() || 'Shared Group',
  };
}

function parseDeviceLinkHash(): string | null {
  const hash = window.location.hash || '';
  if (!hash.startsWith('#/link')) return null;
  const qIndex = hash.indexOf('?');
  if (qIndex === -1) return null;
  const params = new URLSearchParams(hash.slice(qIndex + 1));
  return params.get('k')?.trim() || null;
}

export default function App() {
  const [loaded, setLoaded] = useState(false);
  const [groups, setGroups] = useState<Group[]>([]);
  const [allBills, setAllBills] = useState<Bill[]>([]);
  const [groupPayments, setGroupPayments] = useState<SettlementPayment[]>([]);

  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [activeBillId, setActiveBillId] = useState<string | null>(null);
  const [archivedIds, setArchivedIds] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('billsplitter_archived_ids');
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      return new Set();
    }
  });

  const handleToggleArchiveGroup = (groupId: string) => {
    setArchivedIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      localStorage.setItem('billsplitter_archived_ids', JSON.stringify(Array.from(next)));
      return next;
    });
  };

  // Firebase Auth, User Profile & real-time cloud sync state
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile>(() => getLocalUserProfile());
  const [showProfile, setShowProfile] = useState(false);
  const [showShareGroup, setShowShareGroup] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [pendingJoin, setPendingJoin] = useState<PendingJoin | null>(() => parseJoinHash());
  const [joinError, setJoinError] = useState<string | null>(null);
  const [pendingDeviceToken, setPendingDeviceToken] = useState<string | null>(() =>
    parseDeviceLinkHash()
  );
  const [deviceLinkError, setDeviceLinkError] = useState<string | null>(null);

  const billSyncTimerRef = useRef<number | null>(null);
  const groupSyncTimerRef = useRef<number | null>(null);
  const pendingBillSyncRef = useRef<{ group: Group; bill: Bill } | null>(null);
  const historyDepthRef = useRef(0);

  const flushPendingBillSync = () => {
    if (billSyncTimerRef.current && pendingBillSyncRef.current) {
      window.clearTimeout(billSyncTimerRef.current);
      billSyncTimerRef.current = null;
      const pending = pendingBillSyncRef.current;
      pendingBillSyncRef.current = null;
      void syncBillToCloud(pending.group, pending.bill).catch(() => {});
    }
  };

  const navigateTo = (groupId: string | null, billId: string | null) => {
    setActiveGroupId(groupId);
    setActiveBillId(billId);
    historyDepthRef.current += 1;
    window.history.pushState(
      { bsNav: true, groupId, billId },
      '',
      window.location.pathname + window.location.search
    );
  };

  const navigateBack = (fallbackGroupId: string | null = null) => {
    flushPendingBillSync();
    if (fallbackGroupId === null) {
      // Going straight back to Home (e.g. from a Quick Split or Group) — never land on an intermediate state
      setActiveBillId(null);
      setActiveGroupId(null);
      if (historyDepthRef.current > 0) {
        window.history.back();
      }
      return;
    }
    if (historyDepthRef.current > 0) {
      window.history.back();
    } else {
      setActiveBillId(null);
      setActiveGroupId(fallbackGroupId);
    }
  };

  // Mobile/browser Back button closes Profile & Share modals before leaving the current screen
  useBackToClose(showProfile, () => setShowProfile(false));
  useBackToClose(showShareGroup, () => setShowShareGroup(false));

  // Handle Android / browser Back button so it navigates inside the app instead of closing it
  useEffect(() => {
    const onPopState = (e: PopStateEvent) => {
      if (shouldIgnoreAppPopState()) return;
      flushPendingBillSync();
      historyDepthRef.current = Math.max(0, historyDepthRef.current - 1);
      const state = e.state as { bsNav?: boolean; groupId?: string | null; billId?: string | null } | null;
      if (state?.bsNav) {
        setActiveGroupId(state.groupId ?? null);
        setActiveBillId(state.billId ?? null);
      } else {
        setActiveBillId(null);
        setActiveGroupId(null);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Hydrate groups & bills from IndexedDB on startup
  useEffect(() => {
    void (async () => {
      const [g, b] = await Promise.all([getAllGroups(), getAllBills()]);
      setGroups(g);
      setAllBills(b);
      setLoaded(true);
    })();
  }, []);

  // Subscribe to Firebase Auth state
  useEffect(() => {
    return subscribeAuthState(setAuthUser);
  }, []);

  // Helper to record or remove a cloud-synced group in the user's `users/{uid}` index (1-read restore on new devices)
  const upsertUserJoinedGroup = (group: Group, user: AuthUser | null = authUser) => {
    if (!user || !group.cloudSynced) return;
    const ref: SavedGroupRef = {
      id: group.id,
      name: group.name,
      isSingleBill: group.isSingleBill,
      hostUid: group.hostUid,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
    };
    setUserProfile((prev) => {
      const existing = prev.joinedGroups ?? [];
      const nextList = [ref, ...existing.filter((r) => r.id !== group.id)];
      const nextProfile: UserProfile = {
        ...prev,
        joinedGroups: nextList,
        updatedAt: Date.now(),
      };
      saveLocalUserProfile(nextProfile);
      void saveCloudUserProfile(user.uid, nextProfile);
      return nextProfile;
    });
  };

  const removeUserJoinedGroup = (groupId: string, user: AuthUser | null = authUser) => {
    if (!user) return;
    setUserProfile((prev) => {
      const existing = prev.joinedGroups ?? [];
      if (!existing.some((r) => r.id === groupId)) return prev;
      const nextProfile: UserProfile = {
        ...prev,
        joinedGroups: existing.filter((r) => r.id !== groupId),
        updatedAt: Date.now(),
      };
      saveLocalUserProfile(nextProfile);
      void saveCloudUserProfile(user.uid, nextProfile);
      return nextProfile;
    });
  };

  // Load/merge user's cloud profile when signed in (1 single read restores name, paymentApps, AND joinedGroups!)
  useEffect(() => {
    if (!authUser) return;
    let cancelled = false;
    void (async () => {
      const remote = await loadCloudUserProfile(authUser.uid);
      if (cancelled) return;
      const local = getLocalUserProfile();
      const useRemote = Boolean(remote && remote.updatedAt >= local.updatedAt);

      // Union joinedGroups from both local & remote so nothing is lost across devices
      const refById = new Map<string, SavedGroupRef>();
      for (const r of local.joinedGroups ?? []) refById.set(r.id, r);
      for (const r of remote?.joinedGroups ?? []) {
        const cur = refById.get(r.id);
        if (!cur || r.updatedAt >= cur.updatedAt) refById.set(r.id, r);
      }
      const mergedRefs = Array.from(refById.values()).sort((a, b) => b.updatedAt - a.updatedAt);

      const merged: UserProfile = {
        displayName:
          (useRemote ? remote!.displayName : local.displayName) ||
          authUser.name.split(' ')[0] ||
          'Me',
        paymentApps: useRemote ? remote!.paymentApps : local.paymentApps,
        joinedGroups: mergedRefs,
        updatedAt: Math.max(remote?.updatedAt ?? 0, local.updatedAt, Date.now()),
      };
      saveLocalUserProfile(merged);
      setUserProfile(merged);
      if (!remote || mergedRefs.length !== (remote.joinedGroups?.length ?? 0)) {
        void saveCloudUserProfile(authUser.uid, merged);
      }

      // Restore any cloud groups from `joinedGroups` that aren't in this device's IndexedDB yet
      // (0 extra Firestore reads — tapping the card will stream the full doc!)
      if (mergedRefs.length > 0) {
        const existingLocal = await getAllGroups();
        if (cancelled) return;
        const localIds = new Set(existingLocal.map((g) => g.id));
        const restoredStubs: Group[] = [];
        for (const ref of mergedRefs) {
          if (localIds.has(ref.id)) continue;
          const stub: Group = {
            id: ref.id,
            name: ref.name,
            createdAt: ref.createdAt,
            updatedAt: ref.updatedAt,
            isSingleBill: ref.isSingleBill,
            hostUid: ref.hostUid,
            cloudSynced: true,
            people: [],
          };
          await saveGroup(stub);
          restoredStubs.push(stub);
        }
        if (restoredStubs.length > 0) {
          setGroups((prev) => {
            const ids = new Set(prev.map((g) => g.id));
            const additions = restoredStubs.filter((s) => !ids.has(s.id));
            return [...prev, ...additions].sort((a, b) => b.updatedAt - a.updatedAt);
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authUser?.uid]);

  // Home page stays 100% local (0 Firestore reads/streams until you open a group or quick split)

  // Listen for #/join?groupId=... and #/link?k=... deep links
  useEffect(() => {
    const onHash = () => {
      const parsed = parseJoinHash();
      if (parsed) {
        setPendingJoin(parsed);
        setJoinError(null);
      }
      const linkToken = parseDeviceLinkHash();
      if (linkToken) {
        setPendingDeviceToken(linkToken);
        setDeviceLinkError(null);
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Load recorded payments when entering a group
  useEffect(() => {
    if (!activeGroupId) {
      setGroupPayments([]);
      return;
    }
    void getPaymentsForGroup(activeGroupId).then(setGroupPayments);
  }, [activeGroupId]);

  const activeGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId) ?? null,
    [groups, activeGroupId]
  );

  // Stream ONLY ONE single Firestore document (`groups/{id}`) while viewing a synced group!
  useEffect(() => {
    if (!activeGroup?.cloudSynced || !authUser) return;
    const gid = activeGroup.id;

    return subscribeToCloudGroupDoc(gid, {
      onUpdate: ({ group: remoteGroup, bills: remoteBills, payments: remotePayments }) => {
        void saveGroup(remoteGroup);
        void replaceBillsForGroup(gid, remoteBills);
        void replacePaymentsForGroup(gid, remotePayments);

        setGroups((prev) =>
          prev
            .map((g) => (g.id === gid ? remoteGroup : g))
            .sort((a, b) => b.updatedAt - a.updatedAt)
        );
        setAllBills((prev) => [...prev.filter((b) => b.groupId !== gid), ...remoteBills]);
        setGroupPayments(remotePayments);

        // If a Quick Split stub was opened on a new device, auto-select its single bill once streamed
        if (remoteGroup.isSingleBill && remoteBills[0]) {
          setActiveBillId((cur) => cur ?? remoteBills[0].id);
        }
      },
      onDeleted: () => {
        void deleteGroupCascade(gid);
        removeUserJoinedGroup(gid);
        setGroups((prev) => prev.filter((g) => g.id !== gid));
        setAllBills((prev) => prev.filter((b) => b.groupId !== gid));
        setActiveGroupId(null);
        setActiveBillId(null);
      },
    });
  }, [activeGroup?.id, activeGroup?.cloudSynced, authUser?.uid]);

  const activeGroupBills = useMemo(
    () =>
      allBills
        .filter((b) => b.groupId === activeGroupId)
        .sort((a, b) => b.createdAt - a.createdAt),
    [allBills, activeGroupId]
  );

  const activeBill = useMemo(
    () => allBills.find((b) => b.id === activeBillId) ?? null,
    [allBills, activeBillId]
  );

  const computeSummaryStats = (group: Group, billsForGroup: Bill[]) => {
    const total = billsForGroup.reduce((sum, b) => {
      const s = computeBillSummary(b.highlights, group.people, b.manualTotal, b.manualTip, {
        billSplitMode: b.billSplitMode,
        evenSplitPersonIds: b.evenSplitPersonIds,
      });
      return sum + s.effectiveTotal;
    }, 0);
    return {
      summaryBillCount: billsForGroup.length,
      summaryTotalSpend: Math.round(total * 100) / 100,
    };
  };

  const handleSaveProfile = async (nextProfile: UserProfile) => {
    const newName = nextProfile.displayName.trim();
    const merged: UserProfile = {
      ...nextProfile,
      joinedGroups: userProfile.joinedGroups ?? [],
    };
    saveLocalUserProfile(merged);
    setUserProfile(merged);
    if (authUser) {
      setAuthUser((prev) => (prev ? { ...prev, name: newName } : prev));
      // Single write to users/{uid} — no fan-out writes across old groups or bills!
      void saveCloudUserProfile(authUser.uid, merged);
    }
  };

  const handleCreateGroup = async (name: string, memberNames: string[]) => {
    const now = Date.now();
    const myName = userProfile.displayName.trim();
    const initialPeople: Person[] = [
      {
        ...DEFAULT_PEOPLE[0],
        name: myName,
        uid: authUser?.uid,
        email: authUser?.email,
        paymentApps: [...userProfile.paymentApps],
      },
      ...memberNames.map((memberName, idx) => ({
        id: `p_${now}_${idx + 1}`,
        name: memberName,
        color: PERSON_PALETTE[(idx + 1) % PERSON_PALETTE.length],
        paymentApps: [],
      })),
    ];
    const newGroup: Group = {
      id: `grp_${now}_${Math.random().toString(36).slice(2, 6)}`,
      name,
      createdAt: now,
      updatedAt: now,
      people: initialPeople,
      summaryBillCount: 0,
      summaryTotalSpend: 0,
    };
    await saveGroup(newGroup);
    setGroups((prev) => [newGroup, ...prev]);
    navigateTo(newGroup.id, null);
  };

  const handleUpdateGroup = async (updated: Group) => {
    await saveGroup(updated);
    setGroups((prev) =>
      prev
        .map((g) => (g.id === updated.id ? updated : g))
        .sort((a, b) => b.updatedAt - a.updatedAt)
    );
    if (updated.cloudSynced && authUser) {
      if (groupSyncTimerRef.current) window.clearTimeout(groupSyncTimerRef.current);
      groupSyncTimerRef.current = window.setTimeout(() => {
        void syncGroupMetaToCloud(updated).catch(() => {});
      }, 1200);
    }
  };

  const handleDeleteGroup = async (groupId: string) => {
    const target = groups.find((g) => g.id === groupId);
    await deleteGroupCascade(groupId);
    removeUserJoinedGroup(groupId);
    setArchivedIds((prev) => {
      if (!prev.has(groupId)) return prev;
      const next = new Set(prev);
      next.delete(groupId);
      localStorage.setItem('billsplitter_archived_ids', JSON.stringify(Array.from(next)));
      return next;
    });
    setGroups((prev) => prev.filter((g) => g.id !== groupId));
    setAllBills((prev) => prev.filter((b) => b.groupId !== groupId));
    if (activeGroupId === groupId) {
      setActiveGroupId(null);
      setActiveBillId(null);
    }
    // Only the host deletes from Firestore; non-hosts only leave locally
    if (target?.cloudSynced && authUser && target.hostUid === authUser.uid) {
      void deleteGroupFromCloud(groupId).catch(() => {});
    }
  };

  const handleAddBillToGroup = async (group: Group) => {
    const now = Date.now();
    const groupBillCount = allBills.filter((b) => b.groupId === group.id).length;
    const myPersonId =
      (authUser ? group.people.find((p) => p.uid === authUser.uid)?.id : undefined) ??
      group.people[0]?.id ??
      'p1';
    const newBill: Bill = {
      id: `bill_${now}_${Math.random().toString(36).slice(2, 6)}`,
      groupId: group.id,
      title: `Bill #${groupBillCount + 1}`,
      createdAt: now,
      updatedAt: now,
      paidByPersonId: myPersonId,
      highlights: [],
      manualTotal: null,
      manualTip: null,
      createdByUid: authUser?.uid,
      createdByEmail: authUser?.email,
      createdByName: userProfile.displayName || authUser?.name || undefined,
    };
    await saveBill(newBill);
    setAllBills((prev) => [newBill, ...prev]);
    navigateTo(group.id, newBill.id);
    if (group.cloudSynced && authUser) {
      void syncBillToCloud(group, newBill).catch(() => {});
    }
  };

  const handleQuickReceipt = async () => {
    const now = Date.now();
    const dateLabel = new Date(now).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
    const myName = userProfile.displayName.trim();
    const singleGroup: Group = {
      id: `qs_${now}_${Math.random().toString(36).slice(2, 6)}`,
      name: `Quick Split (${dateLabel})`,
      createdAt: now,
      updatedAt: now,
      isSingleBill: true,
      summaryBillCount: 1,
      summaryTotalSpend: 0,
      people: [
        {
          ...DEFAULT_PEOPLE[0],
          name: myName,
          uid: authUser?.uid,
          email: authUser?.email,
          paymentApps: [...userProfile.paymentApps],
        },
      ],
    };
    const newBill: Bill = {
      id: `bill_${now}_${Math.random().toString(36).slice(2, 6)}`,
      groupId: singleGroup.id,
      title: `Quick Split (${dateLabel})`,
      createdAt: now,
      updatedAt: now,
      paidByPersonId: 'p1',
      highlights: [],
      manualTotal: null,
      manualTip: null,
      createdByUid: authUser?.uid,
      createdByEmail: authUser?.email,
      createdByName: userProfile.displayName || authUser?.name || undefined,
    };
    await saveGroup(singleGroup);
    await saveBill(newBill);
    setGroups((prev) => [singleGroup, ...prev]);
    setAllBills((prev) => [newBill, ...prev]);
    navigateTo(singleGroup.id, newBill.id);
  };

  const handleSelectGroupOrQuickSplit = (groupId: string) => {
    const target = groups.find((g) => g.id === groupId);
    if (target?.isSingleBill) {
      const bill = allBills.find((b) => b.groupId === groupId);
      navigateTo(groupId, bill?.id ?? null);
    } else {
      navigateTo(groupId, null);
    }
  };

  const handleUpdateBill = async (updated: Bill) => {
    // Update React state synchronously first so rapid typing / tapping Share never lags by 1 char
    setAllBills((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));

    if (activeGroup?.isSingleBill && updated.title !== activeGroup.name) {
      const renamedGroup: Group = {
        ...activeGroup,
        name: updated.title,
        updatedAt: Date.now(),
      };
      setGroups((prev) => prev.map((g) => (g.id === renamedGroup.id ? renamedGroup : g)));
      void saveGroup(renamedGroup);
    }

    await saveBill(updated);

    // Debounced (2s) auto-sync to Firestore so rapid highlighting batches into 1 write
    if (activeGroup?.cloudSynced && authUser) {
      pendingBillSyncRef.current = { group: activeGroup, bill: updated };
      if (billSyncTimerRef.current) window.clearTimeout(billSyncTimerRef.current);
      billSyncTimerRef.current = window.setTimeout(() => {
        const pending = pendingBillSyncRef.current;
        pendingBillSyncRef.current = null;
        if (!pending) return;
        void syncBillToCloud(pending.group, pending.bill)
          .then(async (synced) => {
            await saveBill(synced);
            setAllBills((prev) => {
              const nextAll = prev.map((b) => (b.id === synced.id ? synced : b));
              const groupBills = nextAll.filter((b) => b.groupId === pending.group.id);
              const stats = computeSummaryStats(pending.group, groupBills);
              void syncGroupMetaToCloud({ ...pending.group, ...stats }).catch(() => {});
              return nextAll;
            });
          })
          .catch(() => {});
      }, 2000);
    }
  };

  const handleDeleteBill = async (billId: string) => {
    const target = allBills.find((b) => b.id === billId);
    await deleteBill(billId);
    const nextAll = allBills.filter((b) => b.id !== billId);
    setAllBills(nextAll);
    if (activeBillId === billId) setActiveBillId(null);
    if (activeGroup?.cloudSynced && target && authUser) {
      void deleteBillFromCloud(activeGroup.id, billId).catch(() => {});
      const remaining = nextAll.filter((b) => b.groupId === activeGroup.id);
      const stats = computeSummaryStats(activeGroup, remaining);
      void handleUpdateGroup({ ...activeGroup, ...stats, updatedAt: Date.now() });
    }
  };

  const handleUpdateGroupPeople = async (people: Person[]) => {
    if (!activeGroup) return;
    await handleUpdateGroup({ ...activeGroup, people, updatedAt: Date.now() });
  };

  const handleRecordPayment = async (
    payment: Omit<SettlementPayment, 'id' | 'createdAt'>
  ) => {
    const full: SettlementPayment = {
      ...payment,
      id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      createdAt: Date.now(),
      createdByUid: authUser?.uid,
      createdByEmail: authUser?.email,
    };
    await savePayment(full);
    setGroupPayments((prev) => [full, ...prev]);

    if (activeGroup?.cloudSynced && authUser) {
      void syncPaymentToCloud(activeGroup.id, full).catch(() => {});
    }
  };

  const handleDeletePayment = async (paymentId: string) => {
    await deletePayment(paymentId);
    setGroupPayments((prev) => prev.filter((p) => p.id !== paymentId));
    if (activeGroup?.cloudSynced && authUser) {
      void deletePaymentFromCloud(activeGroup.id, paymentId).catch(() => {});
    }
  };

  const handleEnableGroupSync = async () => {
    if (!activeGroup) return;
    setSyncing(true);
    try {
      const stats = computeSummaryStats(activeGroup, activeGroupBills);
      const res = await publishGroupToCloud(
        { ...activeGroup, ...stats },
        activeGroupBills,
        groupPayments
      );
      await saveGroup(res.group);
      for (const b of res.bills) await saveBill(b);
      for (const p of res.payments) await savePayment(p);

      setGroups((prev) => {
        const without = prev.filter((g) => g.id !== res.group.id);
        return [res.group, ...without].sort((a, b) => b.updatedAt - a.updatedAt);
      });
      upsertUserJoinedGroup(res.group);
      setAllBills((prev) => [
        ...prev.filter((b) => b.groupId !== res.group.id),
        ...res.bills,
      ]);
      setGroupPayments(res.payments);
    } finally {
      setSyncing(false);
    }
  };

  const handleConfirmJoinGroup = async () => {
    if (!pendingJoin) return;
    setJoinError(null);
    setSyncing(true);
    try {
      const { group: joined, bills, payments } = await joinGroupFromCloud(pendingJoin.groupId);
      await saveGroup(joined);
      await replaceBillsForGroup(joined.id, bills);
      await replacePaymentsForGroup(joined.id, payments);

      setGroups((prev) => {
        const exists = prev.some((g) => g.id === joined.id);
        const next = exists
          ? prev.map((g) => (g.id === joined.id ? joined : g))
          : [joined, ...prev];
        return next.sort((a, b) => b.updatedAt - a.updatedAt);
      });
      upsertUserJoinedGroup(joined);
      setAllBills((prev) => [...prev.filter((b) => b.groupId !== joined.id), ...bills]);
      setGroupPayments(payments);

      setPendingJoin(null);
      window.history.replaceState(null, '', window.location.pathname);
      if (joined.isSingleBill && bills[0]) {
        navigateTo(joined.id, bills[0].id);
      } else {
        navigateTo(joined.id, null);
      }
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Failed to join group');
    } finally {
      setSyncing(false);
    }
  };

  const handleConfirmDeviceLink = async () => {
    if (!pendingDeviceToken) return;
    setDeviceLinkError(null);
    setSyncing(true);
    try {
      const linkedUser = await linkDeviceFromInput(pendingDeviceToken);
      setAuthUser(linkedUser);
      setPendingDeviceToken(null);
      window.history.replaceState(null, '', window.location.pathname);
    } catch (err) {
      setDeviceLinkError(err instanceof Error ? err.message : 'Failed to link device');
    } finally {
      setSyncing(false);
    }
  };

  if (!loaded) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-slate-950 text-slate-400 text-sm">
        Loading BillSplitter...
      </div>
    );
  }

  const resolveDisplayPeople = (group: Group): Person[] => {
    const myName = userProfile.displayName.trim();
    const isMyOwnEntry = (p: Person) =>
      (authUser && p.uid === authUser.uid) ||
      (!p.uid && p.id === 'p1' && (!group.hostUid || !authUser || group.hostUid === authUser.uid));

    return group.people.map((p) => {
      const lower = p.name.trim().toLowerCase();
      if (isMyOwnEntry(p)) {
        // On your own device, reflect your Profile display name (or "Me" in UI only if unset)
        if (myName && myName.toLowerCase() !== 'me' && myName.toLowerCase() !== 'you') {
          return { ...p, name: myName };
        }
        return { ...p, name: p.name.trim() || 'Me' };
      }
      // On another user's device, never display empty or someone else's "Me"/"You"
      if (!lower || lower === 'me' || lower === 'you') {
        const isHost =
          (group.hostUid && p.uid === group.hostUid) || (!p.uid && p.id === 'p1');
        return { ...p, name: isHost ? 'Host' : 'Member' };
      }
      return p;
    });
  };

  const displayActiveGroup = activeGroup
    ? { ...activeGroup, people: resolveDisplayPeople(activeGroup) }
    : null;

  const isActiveBillReadOnly = Boolean(
    activeGroup?.cloudSynced &&
      activeBill?.createdByUid &&
      (!authUser || activeBill.createdByUid !== authUser.uid)
  );

  return (
    <>
      {displayActiveGroup && activeBill ? (
        <BillEditor
          bill={activeBill}
          people={displayActiveGroup.people}
          readOnly={isActiveBillReadOnly}
          isDriveSynced={Boolean(displayActiveGroup.cloudSynced)}
          syncing={syncing}
          onOpenShare={() => setShowShareGroup(true)}
          onBack={() =>
            navigateBack(displayActiveGroup.isSingleBill ? null : displayActiveGroup.id)
          }
          onUpdateBill={(b) => void handleUpdateBill(b)}
          onUpdatePeople={(p) => void handleUpdateGroupPeople(p)}
        />
      ) : displayActiveGroup && displayActiveGroup.isSingleBill ? (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-slate-950 text-slate-400 text-sm">
          <Loader2 className="h-5 w-5 animate-spin text-amber-400" />
          <span>Loading quick split...</span>
          <button
            onClick={() => navigateBack(null)}
            className="mt-2 rounded-xl border border-slate-700 px-3.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
          >
            Back to Home
          </button>
        </div>
      ) : displayActiveGroup ? (
        <GroupDetail
          group={displayActiveGroup}
          bills={activeGroupBills}
          payments={groupPayments}
          authUser={authUser}
          userProfile={userProfile}
          onOpenShare={() => setShowShareGroup(true)}
          onBack={() => navigateBack(null)}
          onUpdateGroup={(g) => void handleUpdateGroup(g)}
          onAddBill={() => void handleAddBillToGroup(displayActiveGroup)}
          onOpenBill={(billId) => navigateTo(displayActiveGroup.id, billId)}
          onDeleteBill={(billId) => void handleDeleteBill(billId)}
          onRecordPayment={(p) => void handleRecordPayment(p)}
          onDeletePayment={(id) => void handleDeletePayment(id)}
        />
      ) : (
        <GroupsHome
          groups={groups}
          allBills={allBills}
          archivedIds={archivedIds}
          authUser={authUser}
          userProfile={userProfile}
          onOpenProfile={() => setShowProfile(true)}
          onSelectGroup={handleSelectGroupOrQuickSplit}
          onCreateGroup={(name, memberNames) => void handleCreateGroup(name, memberNames)}
          onDeleteGroup={(id) => void handleDeleteGroup(id)}
          onToggleArchiveGroup={handleToggleArchiveGroup}
          onQuickReceipt={() => void handleQuickReceipt()}
        />
      )}

      {/* Global User Profile & Link Another Device Modal */}
      <ProfileModal
        open={showProfile}
        profile={userProfile}
        authUser={authUser}
        onSave={(p) => void handleSaveProfile(p)}
        onDeviceLinked={(u) => setAuthUser(u)}
        onClose={() => setShowProfile(false)}
      />

      {/* Share / Live Sync Group Modal */}
      {activeGroup && (
        <ShareGroupModal
          open={showShareGroup}
          group={
            activeGroup.isSingleBill && activeBill
              ? { ...activeGroup, name: activeBill.title || activeGroup.name }
              : activeGroup
          }
          user={authUser}
          syncing={syncing}
          onClose={() => setShowShareGroup(false)}
          onEnableSync={handleEnableGroupSync}
          onOpenCloudSettings={() => setShowShareGroup(false)}
        />
      )}

      {/* Join Shared Group via #/join?groupId=... Invite Link */}
      {pendingJoin && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="w-full max-w-md rounded-t-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl sm:rounded-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cloud className="h-5 w-5 text-sky-400" />
                <h3 className="text-base font-bold text-white">Join Shared Group</h3>
              </div>
              <button
                onClick={() => {
                  setPendingJoin(null);
                  window.history.replaceState(null, '', window.location.pathname);
                }}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="text-sm text-slate-300">
              You were invited to join{' '}
              <strong className="text-amber-300">{pendingJoin.name}</strong>. View highlighted
              receipts and settle up in real time — no account needed.
            </p>

            {joinError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {joinError}
              </div>
            )}

            <button
              onClick={() => void handleConfirmJoinGroup()}
              disabled={syncing}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-400 py-3 text-sm font-bold text-slate-950 hover:bg-sky-300 disabled:opacity-50"
            >
              {syncing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Cloud className="h-4 w-4" />
              )}
              {syncing ? 'Joining...' : 'Join Group'}
            </button>
          </div>
        </div>
      )}

      {/* Link Private Device Identity via #/link?k=... */}
      {pendingDeviceToken && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="w-full max-w-md rounded-t-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl sm:rounded-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="h-5 w-5 text-sky-400" />
                <h3 className="text-base font-bold text-white">Link This Device</h3>
              </div>
              <button
                onClick={() => {
                  setPendingDeviceToken(null);
                  window.history.replaceState(null, '', window.location.pathname);
                }}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="text-sm text-slate-300">
              Switch this browser to your synced device identity? This will restore your profile,
              payment apps, synced groups, and host/poster permissions here.
            </p>

            {deviceLinkError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {deviceLinkError}
              </div>
            )}

            <button
              onClick={() => void handleConfirmDeviceLink()}
              disabled={syncing}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 py-3 text-sm font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
            >
              {syncing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Smartphone className="h-4 w-4" />
              )}
              {syncing ? 'Linking device...' : 'Link Device & Restore Groups'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
