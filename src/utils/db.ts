import { Bill, Group, SettlementPayment } from '../types';

const DB_NAME = 'billsplitter_db';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('groups')) {
        db.createObjectStore('groups', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('bills')) {
        const store = db.createObjectStore('bills', { keyPath: 'id' });
        store.createIndex('groupId', 'groupId', { unique: false });
      }
      if (!db.objectStoreNames.contains('payments')) {
        const store = db.createObjectStore('payments', { keyPath: 'id' });
        store.createIndex('groupId', 'groupId', { unique: false });
      }
      if (!db.objectStoreNames.contains('receiptImages')) {
        db.createObjectStore('receiptImages', { keyPath: 'billId' });
      }
    };
  });
}

function txPromise<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

// --- Groups ---

export async function getAllGroups(): Promise<Group[]> {
  const groups = await txPromise<Group[]>('groups', 'readonly', (s) => s.getAll());
  return groups.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveGroup(group: Group): Promise<void> {
  await txPromise('groups', 'readwrite', (s) => s.put(group));
}

export async function deleteGroupCascade(groupId: string): Promise<void> {
  const bills = await getBillsForGroup(groupId);
  const payments = await getPaymentsForGroup(groupId);
  const db = await openDb();

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['groups', 'bills', 'payments', 'receiptImages'], 'readwrite');
    tx.objectStore('groups').delete(groupId);
    for (const b of bills) {
      tx.objectStore('bills').delete(b.id);
      tx.objectStore('receiptImages').delete(b.id);
    }
    for (const p of payments) {
      tx.objectStore('payments').delete(p.id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// --- Bills ---

export async function getBillsForGroup(groupId: string): Promise<Bill[]> {
  const bills = await txPromise<Bill[]>('bills', 'readonly', (s) =>
    s.index('groupId').getAll(groupId)
  );
  return bills.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getAllBills(): Promise<Bill[]> {
  return txPromise<Bill[]>('bills', 'readonly', (s) => s.getAll());
}

export async function saveBill(bill: Bill): Promise<void> {
  await txPromise('bills', 'readwrite', (s) => s.put(bill));
}

export async function deleteBill(billId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['bills', 'receiptImages'], 'readwrite');
    tx.objectStore('bills').delete(billId);
    tx.objectStore('receiptImages').delete(billId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Replaces the cached bills for a group with the authoritative remote list,
 * pruning any bills (and their cached images) that were deleted in the cloud.
 */
export async function replaceBillsForGroup(groupId: string, remoteBills: Bill[]): Promise<void> {
  const existing = await getBillsForGroup(groupId);
  const keepIds = new Set(remoteBills.map((b) => b.id));
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['bills', 'receiptImages'], 'readwrite');
    const billStore = tx.objectStore('bills');
    const imgStore = tx.objectStore('receiptImages');
    for (const old of existing) {
      if (!keepIds.has(old.id)) {
        billStore.delete(old.id);
        imgStore.delete(old.id);
      }
    }
    for (const b of remoteBills) {
      billStore.put(b);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// --- Local Receipt Images (stored separately so Bill JSON stays tiny for Drive sync) ---

export async function saveReceiptImage(billId: string, blob: Blob): Promise<void> {
  await txPromise('receiptImages', 'readwrite', (s) => s.put({ billId, blob }));
}

export async function getReceiptImage(billId: string): Promise<Blob | null> {
  const rec = await txPromise<{ billId: string; blob: Blob } | undefined>(
    'receiptImages',
    'readonly',
    (s) => s.get(billId)
  );
  return rec?.blob ?? null;
}

// --- Recorded Settlement Payments ---

export async function getPaymentsForGroup(groupId: string): Promise<SettlementPayment[]> {
  const payments = await txPromise<SettlementPayment[]>('payments', 'readonly', (s) =>
    s.index('groupId').getAll(groupId)
  );
  return payments.sort((a, b) => b.createdAt - a.createdAt);
}

export async function savePayment(payment: SettlementPayment): Promise<void> {
  await txPromise('payments', 'readwrite', (s) => s.put(payment));
}

export async function deletePayment(paymentId: string): Promise<void> {
  await txPromise('payments', 'readwrite', (s) => s.delete(paymentId));
}

export async function replacePaymentsForGroup(
  groupId: string,
  remotePayments: SettlementPayment[]
): Promise<void> {
  const existing = await getPaymentsForGroup(groupId);
  const keepIds = new Set(remotePayments.map((p) => p.id));
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('payments', 'readwrite');
    const store = tx.objectStore('payments');
    for (const old of existing) {
      if (!keepIds.has(old.id)) {
        store.delete(old.id);
      }
    }
    for (const p of remotePayments) {
      store.put(p);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
