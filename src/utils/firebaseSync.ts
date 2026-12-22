import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import {
  Auth,
  GoogleAuthProvider,
  getAuth,
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import {
  Firestore,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  initializeFirestore,
  onSnapshot,
  persistentLocalCache,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { AuthUser, Bill, Group, SettlementPayment, UserProfile } from '../types';
import { getReceiptImage, saveReceiptImage } from './db';

const CONFIG_STORAGE_KEY = 'billsplitter_firebase_config';
const PROFILE_STORAGE_KEY = 'billsplitter_user_profile';

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

let appInstance: FirebaseApp | null = null;
let authInstance: Auth | null = null;
let dbInstance: Firestore | null = null;

export function getEnvFirebaseConfig(): FirebaseWebConfig | null {
  const apiKey = (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined)?.trim();
  const authDomain = (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim();
  const projectId = (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim();
  const appId = (import.meta.env.VITE_FIREBASE_APP_ID as string | undefined)?.trim();
  if (apiKey && authDomain && projectId && appId) {
    return {
      apiKey,
      authDomain,
      projectId,
      storageBucket: (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined)?.trim(),
      messagingSenderId: (
        import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined
      )?.trim(),
      appId,
    };
  }
  return null;
}

export function getSavedFirebaseConfig(): FirebaseWebConfig | null {
  const envCfg = getEnvFirebaseConfig();
  if (envCfg) return envCfg;
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FirebaseWebConfig>;
    if (parsed.apiKey && parsed.authDomain && parsed.projectId && parsed.appId) {
      return parsed as FirebaseWebConfig;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveFirebaseConfig(config: FirebaseWebConfig): void {
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
}

export function isFirebaseConfigured(): boolean {
  return Boolean(getSavedFirebaseConfig());
}

function ensureFirebase(): { app: FirebaseApp; auth: Auth; db: Firestore } {
  if (appInstance && authInstance && dbInstance) {
    return { app: appInstance, auth: authInstance, db: dbInstance };
  }
  const cfg = getSavedFirebaseConfig();
  if (!cfg) {
    throw new Error('NO_FIREBASE_CONFIG');
  }
  const existing = getApps();
  appInstance = existing.length > 0 ? existing[0] : initializeApp(cfg);
  authInstance = getAuth(appInstance);
  try {
    dbInstance = initializeFirestore(appInstance, {
      localCache: persistentLocalCache(),
    });
  } catch {
    // Already initialized (e.g. HMR)
    dbInstance = initializeFirestore(appInstance, {});
  }
  return { app: appInstance, auth: authInstance, db: dbInstance };
}

function mapUser(u: { uid: string; email: string | null; displayName: string | null; photoURL: string | null }): AuthUser {
  return {
    uid: u.uid,
    email: u.email || '',
    name: u.displayName || u.email || 'User',
    picture: u.photoURL || undefined,
  };
}

export function subscribeAuthState(callback: (user: AuthUser | null) => void): () => void {
  if (!isFirebaseConfigured()) {
    callback(null);
    return () => {};
  }
  try {
    const { auth } = ensureFirebase();
    // Resolve any pending mobile redirect sign-in result quietly
    void getRedirectResult(auth).catch(() => {});
    return onAuthStateChanged(auth, (u) => {
      callback(u ? mapUser(u) : null);
    });
  } catch {
    callback(null);
    return () => {};
  }
}

export async function signInWithGoogleFirebase(): Promise<AuthUser> {
  const { auth } = ensureFirebase();
  const provider = new GoogleAuthProvider();
  try {
    const result = await signInWithPopup(auth, provider);
    return mapUser(result.user);
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    // On mobile browsers where popups are blocked, fall back to redirect flow
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      await signInWithRedirect(auth, provider);
      return new Promise<AuthUser>(() => {});
    }
    throw err;
  }
}

export async function signOutFirebase(): Promise<void> {
  if (!isFirebaseConfigured()) return;
  const { auth } = ensureFirebase();
  await signOut(auth);
}

export function getCurrentAuthUser(): AuthUser | null {
  if (!isFirebaseConfigured()) return null;
  try {
    const { auth } = ensureFirebase();
    return auth.currentUser ? mapUser(auth.currentUser) : null;
  } catch {
    return null;
  }
}

/**
 * Compresses a receipt image to a compact JPEG data URL (~120-240 KB)
 * so it fits comfortably inside a single free Firestore document (< 1 MB limit).
 */
async function compressBlobToDataUrl(blob: Blob): Promise<string> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode failed'));
      el.src = objectUrl;
    });
    const maxDim = 1150;
    let { naturalWidth: w, naturalHeight: h } = img;
    if (w > maxDim || h > maxDim) {
      const scale = maxDim / Math.max(w, h);
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas context');
    ctx.drawImage(img, 0, 0, w, h);

    // Compact JPEG (~65-120 KB) to keep Firestore storage & bandwidth super low
    let dataUrl = canvas.toDataURL('image/jpeg', 0.62);
    if (dataUrl.length > 500_000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.48);
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return await res.blob();
}

/** Remove undefined values recursively so Firestore setDoc never rejects */
function stripUndefined<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

export function getLocalUserProfile(): UserProfile {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserProfile>;
      return {
        displayName: (parsed.displayName || '').trim(),
        paymentApps: Array.isArray(parsed.paymentApps) ? parsed.paymentApps : [],
        updatedAt: parsed.updatedAt || 0,
      };
    }
  } catch {
    // ignore
  }
  return { displayName: '', paymentApps: [], updatedAt: 0 };
}

export function saveLocalUserProfile(profile: UserProfile): void {
  localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profile));
}

export async function loadCloudUserProfile(uid: string): Promise<UserProfile | null> {
  if (!isFirebaseConfigured() || !uid) return null;
  try {
    const { db } = ensureFirebase();
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data() as Partial<UserProfile>;
    return {
      displayName: (data.displayName || '').trim(),
      paymentApps: Array.isArray(data.paymentApps) ? data.paymentApps : [],
      updatedAt: data.updatedAt || 0,
    };
  } catch {
    return null;
  }
}

export async function saveCloudUserProfile(uid: string, profile: UserProfile): Promise<void> {
  if (!isFirebaseConfigured() || !uid) return;
  try {
    const { db } = ensureFirebase();
    await setDoc(doc(db, 'users', uid), stripUndefined(profile), { merge: true });
  } catch {
    // Non-fatal if Firestore rules haven't added users/{uid} yet; localStorage still persists
  }
}

export async function syncGroupMetaToCloud(group: Group): Promise<Group> {
  const { db } = ensureFirebase();
  const user = getCurrentAuthUser();
  const synced: Group = {
    ...group,
    cloudSynced: true,
    hostUid: group.hostUid || user?.uid,
    hostEmail: group.hostEmail || user?.email,
    memberUids: Array.from(new Set([...(group.memberUids ?? []), ...(user ? [user.uid] : [])])),
    lastSyncedAt: Date.now(),
  };
  await setDoc(doc(db, 'groups', group.id), stripUndefined(synced), { merge: true });
  return synced;
}

export async function syncBillToCloud(group: Group, bill: Bill): Promise<Bill> {
  const { db } = ensureFirebase();
  const user = getCurrentAuthUser();

  let hasRemoteImage = Boolean(bill.hasRemoteImage);
  if (!hasRemoteImage) {
    const localBlob = await getReceiptImage(bill.id);
    if (localBlob) {
      const dataUrl = await compressBlobToDataUrl(localBlob);
      await setDoc(doc(db, 'groups', group.id, 'billImages', bill.id), {
        dataUrl,
        createdByUid: bill.createdByUid || user?.uid || '',
        updatedAt: Date.now(),
      });
      hasRemoteImage = true;
    }
  }

  const enriched: Bill = {
    ...bill,
    hasRemoteImage,
    createdByUid: bill.createdByUid || user?.uid,
    createdByEmail: bill.createdByEmail || user?.email,
    createdByName: bill.createdByName || user?.name,
  };

  await setDoc(
    doc(db, 'groups', group.id, 'bills', bill.id),
    stripUndefined(enriched),
    { merge: true }
  );
  return enriched;
}

export async function deleteBillFromCloud(groupId: string, billId: string): Promise<void> {
  const { db } = ensureFirebase();
  await Promise.all([
    deleteDoc(doc(db, 'groups', groupId, 'bills', billId)).catch(() => {}),
    deleteDoc(doc(db, 'groups', groupId, 'billImages', billId)).catch(() => {}),
  ]);
}

export async function syncPaymentToCloud(
  groupId: string,
  payment: SettlementPayment
): Promise<SettlementPayment> {
  const { db } = ensureFirebase();
  const user = getCurrentAuthUser();
  const enriched: SettlementPayment = {
    ...payment,
    createdByUid: payment.createdByUid || user?.uid,
    createdByEmail: payment.createdByEmail || user?.email,
  };
  await setDoc(
    doc(db, 'groups', groupId, 'payments', payment.id),
    stripUndefined(enriched),
    { merge: true }
  );
  return enriched;
}

export async function deletePaymentFromCloud(groupId: string, paymentId: string): Promise<void> {
  const { db } = ensureFirebase();
  await deleteDoc(doc(db, 'groups', groupId, 'payments', paymentId)).catch(() => {});
}

export async function deleteGroupFromCloud(groupId: string): Promise<void> {
  const { db } = ensureFirebase();
  const [billsSnap, imagesSnap, paymentsSnap] = await Promise.all([
    getDocs(collection(db, 'groups', groupId, 'bills')),
    getDocs(collection(db, 'groups', groupId, 'billImages')),
    getDocs(collection(db, 'groups', groupId, 'payments')),
  ]);
  await Promise.all([
    ...billsSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {})),
    ...imagesSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {})),
    ...paymentsSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {})),
  ]);
  await deleteDoc(doc(db, 'groups', groupId)).catch(() => {});
}

/**
 * Publishes an entire local group (metadata, bills + compressed receipt photos, payments) to Firestore.
 */
export async function publishGroupToCloud(
  group: Group,
  bills: Bill[],
  payments: SettlementPayment[]
): Promise<{ group: Group; bills: Bill[]; payments: SettlementPayment[] }> {
  let user = getCurrentAuthUser();
  if (!user) {
    user = await signInWithGoogleFirebase();
  }
  const syncedGroup = await syncGroupMetaToCloud({
    ...group,
    hostUid: group.hostUid || user.uid,
    hostEmail: group.hostEmail || user.email,
  });

  const syncedBills: Bill[] = [];
  for (const b of bills) {
    syncedBills.push(await syncBillToCloud(syncedGroup, b));
  }

  const syncedPayments: SettlementPayment[] = [];
  for (const p of payments) {
    syncedPayments.push(await syncPaymentToCloud(syncedGroup.id, p));
  }

  return { group: syncedGroup, bills: syncedBills, payments: syncedPayments };
}

/**
 * Ensures a bill's remote receipt image is cached locally in IndexedDB.
 */
export async function ensureBillImageCached(groupId: string, bill: Bill): Promise<boolean> {
  const existing = await getReceiptImage(bill.id);
  if (existing) return true;
  if (!bill.hasRemoteImage) return false;

  try {
    const { db } = ensureFirebase();
    const snap = await getDoc(doc(db, 'groups', groupId, 'billImages', bill.id));
    if (!snap.exists()) return false;
    const data = snap.data() as { dataUrl?: string };
    if (!data.dataUrl) return false;
    const blob = await dataUrlToBlob(data.dataUrl);
    await saveReceiptImage(bill.id, blob);
    return true;
  } catch {
    return false;
  }
}

/**
 * Joins a shared group by `groupId` from an invite link, adds the current user to `memberUids`,
 * and downloads the group, bills, receipt photos, and payments.
 */
export async function joinGroupFromCloud(groupId: string): Promise<{
  group: Group;
  bills: Bill[];
  payments: SettlementPayment[];
}> {
  let user = getCurrentAuthUser();
  if (!user) {
    user = await signInWithGoogleFirebase();
  }
  const { db } = ensureFirebase();
  const groupRef = doc(db, 'groups', groupId);
  const groupSnap = await getDoc(groupRef);
  if (!groupSnap.exists()) {
    throw new Error('Group not found. Double-check the invite link.');
  }

  // Register current user as a member of this group
  await updateDoc(groupRef, {
    memberUids: arrayUnion(user.uid),
  }).catch(() => {});

  const groupData = groupSnap.data() as Group;
  const group: Group = {
    ...groupData,
    id: groupId,
    cloudSynced: true,
    memberUids: Array.from(new Set([...(groupData.memberUids ?? []), user.uid])),
    lastSyncedAt: Date.now(),
  };

  const [billsSnap, paymentsSnap] = await Promise.all([
    getDocs(collection(db, 'groups', groupId, 'bills')),
    getDocs(collection(db, 'groups', groupId, 'payments')),
  ]);

  // Do NOT eagerly download billImages here — fetch lazily only when a user opens that bill!
  const bills: Bill[] = [];
  for (const d of billsSnap.docs) {
    const b = { ...(d.data() as Bill), id: d.id, groupId };
    const hasLocalImage = Boolean(await getReceiptImage(b.id));
    bills.push({ ...b, hasLocalImage });
  }

  const payments: SettlementPayment[] = paymentsSnap.docs.map((d) => ({
    ...(d.data() as SettlementPayment),
    id: d.id,
    groupId,
  }));

  return { group, bills, payments };
}

/**
 * Streams all cloud-synced groups the signed-in user belongs to (`memberUids`).
 * Uses a single simple query (no composite index needed) and persistent local cache
 * so switching phones restores all your synced groups automatically and host deletions/renames
 * appear live on the Home Screen.
 */
export function subscribeToUserGroups(
  uid: string,
  onGroups: (remoteGroups: Group[]) => void
): () => void {
  if (!isFirebaseConfigured() || !uid) return () => {};
  const { db } = ensureFirebase();
  const q = query(collection(db, 'groups'), where('memberUids', 'array-contains', uid));
  return onSnapshot(q, (snap) => {
    const list: Group[] = snap.docs.map((d) => ({
      ...(d.data() as Group),
      id: d.id,
      cloudSynced: true,
      lastSyncedAt: Date.now(),
    }));
    onGroups(list);
  });
}

/**
 * Subscribes to live real-time updates for a cloud-synced group's metadata, bills, and payments!
 */
export function subscribeToCloudGroup(
  groupId: string,
  callbacks: {
    onGroup: (group: Group) => void;
    onBills: (bills: Bill[]) => void;
    onPayments: (payments: SettlementPayment[]) => void;
  }
): () => void {
  if (!isFirebaseConfigured() || !getCurrentAuthUser()) {
    return () => {};
  }
  const { db } = ensureFirebase();

  const unsubGroup = onSnapshot(doc(db, 'groups', groupId), (snap) => {
    if (!snap.exists()) return;
    callbacks.onGroup({
      ...(snap.data() as Group),
      id: snap.id,
      cloudSynced: true,
      lastSyncedAt: Date.now(),
    });
  });

  const unsubBills = onSnapshot(collection(db, 'groups', groupId, 'bills'), (snap) => {
    const list: Bill[] = snap.docs.map((d) => ({
      ...(d.data() as Bill),
      id: d.id,
      groupId,
    }));
    callbacks.onBills(list);
  });

  const unsubPayments = onSnapshot(collection(db, 'groups', groupId, 'payments'), (snap) => {
    const list: SettlementPayment[] = snap.docs.map((d) => ({
      ...(d.data() as SettlementPayment),
      id: d.id,
      groupId,
    }));
    callbacks.onPayments(list);
  });

  return () => {
    unsubGroup();
    unsubBills();
    unsubPayments();
  };
}

export function buildInviteLink(group: Group): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  const params = new URLSearchParams({
    groupId: group.id,
    name: group.name,
  });
  return `${base}#/join?${params.toString()}`;
}
