export type PaymentApp =
  | 'venmo'
  | 'zelle'
  | 'ath_movil'
  | 'paypal'
  | 'cashapp'
  | 'cash';

export const PAYMENT_APP_LABELS: Record<PaymentApp, string> = {
  venmo: 'Venmo',
  zelle: 'Zelle',
  ath_movil: 'ATH Móvil',
  paypal: 'PayPal',
  cashapp: 'Cash App',
  cash: 'Cash',
};

export interface SavedGroupRef {
  id: string;
  name: string;
  isSingleBill?: boolean;
  hostUid?: string;
  createdAt: number;
  updatedAt: number;
}

export interface UserProfile {
  displayName: string;
  paymentApps: PaymentApp[];
  /** Lightweight index of synced groups/quick splits so switching devices restores Home in 1 read */
  joinedGroups?: SavedGroupRef[];
  updatedAt: number;
}

export interface Person {
  id: string;
  name: string;
  color: string; // Hex color used for highlighter strokes & badges
  uid?: string;  // Linked Firebase Auth UID (identifies "You" per device)
  email?: string;
  paymentApps: PaymentApp[];
}

export type HighlightRole = 'item' | 'subtotal' | 'tip' | 'total';
export type SplitMode = 'equal' | 'ratio' | 'exact';

/** Normalized 0..1 coordinates relative to the receipt image dimensions */
export interface NormalizedPoint {
  x: number;
  y: number;
}

/** Normalized 0..1 bounding box relative to the receipt image dimensions */
export interface NormalizedBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HighlightStroke {
  color: string;
  points: NormalizedPoint[];
  /** Normalized stroke width relative to image width */
  widthRatio: number;
}

export interface Highlight {
  id: string;
  role: HighlightRole;
  strokes: HighlightStroke[];
  box: NormalizedBox;
  amount: number | null;
  ocrStatus: 'pending' | 'done' | 'failed' | 'manual';
  ocrRawText?: string;
  label?: string;
  /** Person IDs who owe this item (for role === 'item') */
  assignees: string[];
  splitMode: SplitMode;
  /** Weight (for 'ratio') or dollar amount (for 'exact') per personId */
  shares: Record<string, number>;
}

export type ActiveTool =
  | { type: 'person'; personId: string }
  | { type: 'total' }
  | { type: 'tip' }
  | { type: 'subtotal' }
  | { type: 'pan' }
  | { type: 'erase' };

export const PERSON_PALETTE = [
  '#facc15', // Amber / Yellow
  '#38bdf8', // Sky Blue
  '#4ade80', // Emerald Green
  '#f472b6', // Pink
  '#c084fc', // Purple
  '#fb923c', // Orange
  '#2dd4bf', // Teal
  '#f87171', // Coral Red
];

export const SPECIAL_COLORS = {
  total: '#f43f5e',    // Rose for Bill Total
  tip: '#a855f7',      // Purple for Tip
  subtotal: '#94a3b8', // Slate for Items Subtotal
};

export interface AuthUser {
  uid: string;
  email: string;
  name: string;
  picture?: string;
}

export interface Bill {
  id: string;
  groupId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  paidByPersonId: string;
  highlights: Highlight[];
  manualTotal: number | null;
  manualTip: number | null;
  /** 'itemized' (default highlighter mode) or 'even' (Total / selected people) */
  billSplitMode?: 'itemized' | 'even';
  /** Person IDs included when billSplitMode === 'even' (empty/undefined = all people) */
  evenSplitPersonIds?: string[];
  /** True if a receipt image is cached locally in IndexedDB */
  hasLocalImage?: boolean;
  /** True if a compressed receipt image is saved in Firestore */
  hasRemoteImage?: boolean;
  /** Poster identity — only the poster can edit this bill when synced */
  createdByUid?: string;
  createdByEmail?: string;
  createdByName?: string;
}

export interface SettlementPayment {
  id: string;
  groupId: string;
  fromPersonId: string;
  toPersonId: string;
  amount: number;
  app?: PaymentApp;
  createdAt: number;
  createdByUid?: string;
  createdByEmail?: string;
}

export interface Group {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  people: Person[];
  /** True for standalone one-off Quick Splits (own people list, 1 bill) */
  isSingleBill?: boolean;
  /** Firebase Firestore cloud sync metadata */
  cloudSynced?: boolean;
  hostUid?: string;
  hostEmail?: string;
  memberUids?: string[];
  lastSyncedAt?: number;
  /** Cached summary stats stored on group doc so Home Screen counts are always accurate */
  summaryBillCount?: number;
  summaryTotalSpend?: number;
}

export const DEFAULT_PEOPLE: Person[] = [
  { id: 'p1', name: 'Me', color: PERSON_PALETTE[0], paymentApps: [] },
];
