import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import {
  Auth,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  Firestore,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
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
const DEVICE_CREDS_STORAGE_KEY = 'billsplitter_device_creds';

interface DeviceCreds {
  id: string;
  secret: string;
}

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

/**
 * Single-document cloud representation of a Group.
 * Storing billsById & paymentsById directly on the group doc means:
 * - Opening/streaming a group is literally 1 Firestore document read (not N+1!)
 * - Group metadata, bills, and payments update atomically (zero stale-count drift)
 * - Field-level dot-path updates (`billsById.<id>`) prevent concurrent overwrites
 * - Heavy receipt photos live separately in `billImages/{billId}` and are lazy-loaded once.
 */
interface CloudGroupDoc extends Group {
  billsById?: Record<string, Bill>;
  paymentsById?: Record<string, SettlementPayment>;
}

export interface HydratedCloudGroup {
  group: Group;
  bills: Bill[];
  payments: SettlementPayment[];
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
    dbInstance = initializeFirestore(appInstance, {});
  }
  return { app: appInstance, auth: authInstance, db: dbInstance };
}

function generateRandomString(len: number): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function getSavedDeviceCreds(): DeviceCreds | null {
  try {
    const raw = localStorage.getItem(DEVICE_CREDS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DeviceCreds>;
    if (parsed.id && parsed.secret) {
      return { id: parsed.id, secret: parsed.secret };
    }
  } catch {
    // ignore
  }
  return null;
}

function saveDeviceCreds(creds: DeviceCreds): void {
  localStorage.setItem(DEVICE_CREDS_STORAGE_KEY, JSON.stringify(creds));
}

function credsToEmail(id: string): string {
  return `u_${id}@sync.billsplitter.local`;
}

function mapUser(u: {
  uid: string;
  email: string | null;
  displayName: string | null;
}): AuthUser {
  const localProfile = getLocalUserProfile();
  const savedName = localProfile.displayName.trim();
  const safeName =
    savedName && savedName.toLowerCase() !== 'me' && savedName.toLowerCase() !== 'you'
      ? savedName
      : u.displayName || '';
  return {
    uid: u.uid,
    email: u.email || '',
    name: safeName,
  };
}

export function subscribeAuthState(callback: (user: AuthUser | null) => void): () => void {
  if (!isFirebaseConfigured()) {
    callback(null);
    return () => {};
  }
  try {
    const { auth } = ensureFirebase();
    return onAuthStateChanged(auth, (u) => {
      // Auto-clear any leftover legacy Google OAuth session from before the switch
      if (u && !u.email?.endsWith('@sync.billsplitter.local')) {
        void signOut(auth).catch(() => {});
        callback(null);
        return;
      }
      callback(u ? mapUser(u) : null);
    });
  } catch {
    callback(null);
    return () => {};
  }
}

/**
 * Lazily ensures this device has a verified Firebase Auth UID without any login popup or email.
 * Only called when the user actually triggers a cloud action (Share, Join, or Link Device).
 */
export async function ensureDeviceSignedIn(): Promise<AuthUser> {
  const { auth } = ensureFirebase();
  const existing = getSavedDeviceCreds();
  if (auth.currentUser && auth.currentUser.email?.endsWith('@sync.billsplitter.local') && existing) {
    return mapUser(auth.currentUser);
  }
  if (auth.currentUser && !auth.currentUser.email?.endsWith('@sync.billsplitter.local')) {
    await signOut(auth).catch(() => {});
  }

  if (existing) {
    try {
      const res = await signInWithEmailAndPassword(
        auth,
        credsToEmail(existing.id),
        existing.secret
      );
      return mapUser(res.user);
    } catch {
      // Stored creds invalid or deleted in console -> fall through to create a fresh device identity
    }
  }

  const creds: DeviceCreds = {
    id: generateRandomString(14).toLowerCase(),
    secret: generateRandomString(28),
  };
  const res = await createUserWithEmailAndPassword(
    auth,
    credsToEmail(creds.id),
    creds.secret
  );
  saveDeviceCreds(creds);
  return mapUser(res.user);
}

/**
 * Generates a private transfer link (`#/link?k=...`) so the user can sign into
 * this exact same Firebase UID on another device (e.g., laptop -> phone).
 */
export async function buildPrivateDeviceLink(): Promise<string> {
  await ensureDeviceSignedIn();
  const creds = getSavedDeviceCreds();
  if (!creds) {
    throw new Error('Could not read device sync credentials.');
  }
  const encoded = btoa(`${creds.id}:${creds.secret}`)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#/link?k=${encoded}`;
}

/**
 * Parses a private device link (or raw token) and signs this browser into that exact Firebase UID.
 */
export async function linkDeviceFromInput(rawInput: string): Promise<AuthUser> {
  let token = rawInput.trim();
  const kMatch = token.match(/[?&]k=([A-Za-z0-9_-]+)/);
  if (kMatch) token = kMatch[1];

  if (!token) {
    throw new Error('Invalid device link.');
  }

  let decoded = '';
  try {
    const padded = token.replace(/-/g, '+').replace(/_/g, '/');
    decoded = atob(padded);
  } catch {
    throw new Error('Could not decode that device link.');
  }

  const sepIdx = decoded.indexOf(':');
  if (sepIdx <= 0) {
    throw new Error('Invalid device link format.');
  }

  const id = decoded.slice(0, sepIdx);
  const secret = decoded.slice(sepIdx + 1);
  if (!id || !secret) {
    throw new Error('Incomplete device link.');
  }

  const { auth } = ensureFirebase();
  const res = await signInWithEmailAndPassword(auth, credsToEmail(id), secret);
  saveDeviceCreds({ id, secret });
  return mapUser(res.user);
}

export async function signOutFirebase(): Promise<void> {
  if (!isFirebaseConfigured()) return;
  const { auth } = ensureFirebase();
  await signOut(auth);
  localStorage.removeItem(DEVICE_CREDS_STORAGE_KEY);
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

// --- Global User Profile ---

export function getLocalUserProfile(): UserProfile {
  try {
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserProfile>;
      return {
        displayName: (parsed.displayName || '').trim(),
        paymentApps: Array.isArray(parsed.paymentApps) ? parsed.paymentApps : [],
        joinedGroups: Array.isArray(parsed.joinedGroups) ? parsed.joinedGroups : [],
        updatedAt: parsed.updatedAt || 0,
      };
    }
  } catch {
    // ignore
  }
  return { displayName: '', paymentApps: [], joinedGroups: [], updatedAt: 0 };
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
      joinedGroups: Array.isArray(data.joinedGroups) ? data.joinedGroups : [],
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
    // Non-fatal; localStorage still persists
  }
}

// --- Image Compression Helpers ---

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

function stripUndefined<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

function unpackCloudGroupDoc(id: string, raw: CloudGroupDoc): HydratedCloudGroup {
  const { billsById, paymentsById, ...groupMeta } = raw;
  const bills: Bill[] = Object.values(billsById ?? {})
    .map((b) => ({ ...b, groupId: id }))
    .sort((a, b) => b.createdAt - a.createdAt);
  const payments: SettlementPayment[] = Object.values(paymentsById ?? {})
    .map((p) => ({ ...p, groupId: id }))
    .sort((a, b) => b.createdAt - a.createdAt);

  const group: Group = {
    ...groupMeta,
    id,
    cloudSynced: true,
    summaryBillCount: bills.length,
    lastSyncedAt: Date.now(),
  };

  return { group, bills, payments };
}

// --- Single-Doc Cloud Operations ---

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

/**
 * Atomically updates ONLY `billsById.<bill.id>` on the single group doc
 * (and uploads the compressed receipt image to `billImages/{bill.id}` once if needed).
 */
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

  const freshName = getLocalUserProfile().displayName.trim() || user?.name || '';
  const existingName =
    bill.createdByName &&
    bill.createdByName.toLowerCase() !== 'me' &&
    bill.createdByName.toLowerCase() !== 'you'
      ? bill.createdByName
      : '';

  const enriched: Bill = {
    ...bill,
    hasRemoteImage,
    createdByUid: bill.createdByUid || user?.uid,
    createdByEmail: bill.createdByEmail || user?.email,
    createdByName: existingName || freshName || undefined,
  };

  await updateDoc(doc(db, 'groups', group.id), {
    [`billsById.${bill.id}`]: stripUndefined(enriched),
    ...(group.isSingleBill ? { name: bill.title } : {}),
    updatedAt: Date.now(),
  });
  return enriched;
}

export async function deleteBillFromCloud(groupId: string, billId: string): Promise<void> {
  const { db } = ensureFirebase();
  await Promise.all([
    updateDoc(doc(db, 'groups', groupId), {
      [`billsById.${billId}`]: deleteField(),
      updatedAt: Date.now(),
    }).catch(() => {}),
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
  await updateDoc(doc(db, 'groups', groupId), {
    [`paymentsById.${payment.id}`]: stripUndefined(enriched),
    updatedAt: Date.now(),
  });
  return enriched;
}

export async function deletePaymentFromCloud(groupId: string, paymentId: string): Promise<void> {
  const { db } = ensureFirebase();
  await updateDoc(doc(db, 'groups', groupId), {
    [`paymentsById.${paymentId}`]: deleteField(),
    updatedAt: Date.now(),
  }).catch(() => {});
}

export async function deleteGroupFromCloud(groupId: string): Promise<void> {
  const { db } = ensureFirebase();
  const imagesSnap = await getDocs(collection(db, 'groups', groupId, 'billImages'));
  await Promise.all(imagesSnap.docs.map((d) => deleteDoc(d.ref).catch(() => {})));
  await deleteDoc(doc(db, 'groups', groupId)).catch(() => {});
}

/**
 * Publishes an entire local group (metadata + all bills + all payments) as ONE single Firestore doc,
 * plus compressed receipt images in `billImages/{billId}`.
 */
export async function publishGroupToCloud(
  group: Group,
  bills: Bill[],
  payments: SettlementPayment[]
): Promise<HydratedCloudGroup> {
  const user = await ensureDeviceSignedIn();
  const { db } = ensureFirebase();

  const billsById: Record<string, Bill> = {};
  const syncedBills: Bill[] = [];

  for (const b of bills) {
    let hasRemoteImage = Boolean(b.hasRemoteImage);
    if (!hasRemoteImage) {
      const localBlob = await getReceiptImage(b.id);
      if (localBlob) {
        const dataUrl = await compressBlobToDataUrl(localBlob);
        await setDoc(doc(db, 'groups', group.id, 'billImages', b.id), {
          dataUrl,
          createdByUid: b.createdByUid || user.uid,
          updatedAt: Date.now(),
        });
        hasRemoteImage = true;
      }
    }
    const freshName = getLocalUserProfile().displayName.trim() || user.name || '';
    const existingName =
      b.createdByName &&
      b.createdByName.toLowerCase() !== 'me' &&
      b.createdByName.toLowerCase() !== 'you'
        ? b.createdByName
        : '';
    const enriched: Bill = {
      ...b,
      hasRemoteImage,
      createdByUid: b.createdByUid || user.uid,
      createdByEmail: b.createdByEmail || user.email,
      createdByName: existingName || freshName || undefined,
    };
    billsById[enriched.id] = enriched;
    syncedBills.push(enriched);
  }

  const paymentsById: Record<string, SettlementPayment> = {};
  const syncedPayments: SettlementPayment[] = [];
  for (const p of payments) {
    const enriched: SettlementPayment = {
      ...p,
      createdByUid: p.createdByUid || user.uid,
      createdByEmail: p.createdByEmail || user.email,
    };
    paymentsById[enriched.id] = enriched;
    syncedPayments.push(enriched);
  }

  const localProfile = getLocalUserProfile();
  const hostDisplayName = localProfile.displayName.trim() || user.name || '';
  const hasLinkedHost = group.people.some((p) => p.uid === user.uid);
  const linkedPeople = group.people.map((p) => {
    if (!hasLinkedHost && p.id === 'p1' && !p.uid) {
      const curLower = p.name.trim().toLowerCase();
      return {
        ...p,
        uid: user.uid,
        name:
          hostDisplayName && (curLower === 'me' || curLower === 'you')
            ? hostDisplayName
            : p.name,
        paymentApps:
          localProfile.paymentApps.length > 0 ? [...localProfile.paymentApps] : p.paymentApps,
      };
    }
    return p;
  });

  const syncedGroup: Group = {
    ...group,
    people: linkedPeople,
    cloudSynced: true,
    hostUid: group.hostUid || user.uid,
    hostEmail: group.hostEmail || user.email,
    memberUids: Array.from(new Set([...(group.memberUids ?? []), user.uid])),
    summaryBillCount: syncedBills.length,
    lastSyncedAt: Date.now(),
  };

  const fullDoc: CloudGroupDoc = {
    ...syncedGroup,
    billsById,
    paymentsById,
  };

  await setDoc(doc(db, 'groups', group.id), stripUndefined(fullDoc), { merge: true });

  return { group: syncedGroup, bills: syncedBills, payments: syncedPayments };
}

/**
 * Lazily fetches a single bill's receipt image from Firestore ONCE and caches it forever in IndexedDB.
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
 * Joins a shared group with literally 1 Firestore document read (`getDoc`).
 */
export async function joinGroupFromCloud(groupId: string): Promise<HydratedCloudGroup> {
  const user = await ensureDeviceSignedIn();
  const { db } = ensureFirebase();
  const groupRef = doc(db, 'groups', groupId);
  const groupSnap = await getDoc(groupRef);
  if (!groupSnap.exists()) {
    throw new Error('Group not found. Double-check the invite link.');
  }

  await updateDoc(groupRef, {
    memberUids: arrayUnion(user.uid),
  }).catch(() => {});

  const unpacked = unpackCloudGroupDoc(groupId, groupSnap.data() as CloudGroupDoc);
  unpacked.group.memberUids = Array.from(
    new Set([...(unpacked.group.memberUids ?? []), user.uid])
  );
  return unpacked;
}

/**
 * One-shot restore of a user's joined cloud groups (no continuous collection stream!).
 * Called once when signing in so switching phones restores your groups with minimal reads.
 */
export async function fetchUserCloudGroupsOnce(uid: string): Promise<HydratedCloudGroup[]> {
  if (!isFirebaseConfigured() || !uid) return [];
  const { db } = ensureFirebase();
  const q = query(collection(db, 'groups'), where('memberUids', 'array-contains', uid));
  const snap = await getDocs(q);
  return snap.docs.map((d) => unpackCloudGroupDoc(d.id, d.data() as CloudGroupDoc));
}

/**
 * Streams ONLY ONE single document (`groups/{groupId}`) while a user is viewing that group!
 * Zero collection streams; group metadata, bills, and payments all arrive atomically in 1 read.
 */
export function subscribeToCloudGroupDoc(
  groupId: string,
  callbacks: {
    onUpdate: (data: HydratedCloudGroup) => void;
    onDeleted: () => void;
  }
): () => void {
  if (!isFirebaseConfigured() || !getCurrentAuthUser()) {
    return () => {};
  }
  const { db } = ensureFirebase();
  return onSnapshot(doc(db, 'groups', groupId), (snap) => {
    if (!snap.exists()) {
      callbacks.onDeleted();
      return;
    }
    callbacks.onUpdate(unpackCloudGroupDoc(snap.id, snap.data() as CloudGroupDoc));
  });
}

export function buildInviteLink(group: Group): string {
  const base = `${window.location.origin}${window.location.pathname}`;
  const params = new URLSearchParams({
    groupId: group.id,
    name: group.name,
  });
  return `${base}#/join?${params.toString()}`;
}
