import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Camera,
  Upload,
  FileText,
  Undo2,
  Hand,
  Eraser,
  Plus,
  Users,
  X,
  Sparkles,
  Loader2,
  CheckCircle2,
  Wallet,
  Lock,
  CloudUpload,
  Share2,
  Divide,
  Highlighter,
  Check,
} from 'lucide-react';
import {
  ActiveTool,
  Bill,
  Highlight,
  HighlightRole,
  HighlightStroke,
  NormalizedBox,
  PAYMENT_APP_LABELS,
  PaymentApp,
  PERSON_PALETTE,
  Person,
  SPECIAL_COLORS,
} from '../types';
import { computeBillSummary, formatCurrency } from '../utils/math';
import {
  DetectedPrice,
  matchBoxToDetectedPrice,
  recognizeHighlightedAmount,
  scanReceiptPrices,
  warmupOcrWorker,
} from '../utils/ocr';
import { generateSampleReceiptDataUrl } from '../utils/sampleReceipt';
import { getReceiptImage, saveReceiptImage } from '../utils/db';
import { ensureBillImageCached } from '../utils/firebaseSync';
import { useBackToClose } from '../utils/useBackToClose';
import { ReceiptCanvas } from './ReceiptCanvas';
import { HighlightEditorModal } from './HighlightEditorModal';
import { SummarySheet } from './SummarySheet';
import { CameraModal } from './CameraModal';

const ALL_PAYMENT_APPS: PaymentApp[] = [
  'venmo',
  'zelle',
  'ath_movil',
  'paypal',
  'cashapp',
  'cash',
];

function boxOverlapRatio(a: NormalizedBox, b: NormalizedBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  if (x2 <= x1 || y2 <= y1) return 0;
  const inter = (x2 - x1) * (y2 - y1);
  const areaA = a.width * a.height;
  const areaB = b.width * b.height;
  const minArea = Math.min(areaA, areaB);
  return minArea > 0 ? inter / minArea : 0;
}

async function compressImageToBlob(file: File): Promise<Blob> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image'));
      el.src = objectUrl;
    });

    const maxDim = 2200;
    let { naturalWidth: w, naturalHeight: h } = img;
    if (w <= maxDim && h <= maxDim) {
      return file;
    }

    const scale = maxDim / Math.max(w, h);
    w = Math.round(w * scale);
    h = Math.round(h * scale);

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.drawImage(img, 0, 0, w, h);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
    );
    return blob ?? file;
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

interface BillEditorProps {
  bill: Bill;
  people: Person[];
  readOnly?: boolean;
  isDriveSynced?: boolean;
  syncing?: boolean;
  onSyncBill?: () => void;
  onOpenShare?: () => void;
  onBack: () => void;
  onUpdateBill: (bill: Bill) => void;
  onUpdatePeople: (people: Person[]) => void;
}

export const BillEditor: React.FC<BillEditorProps> = ({
  bill,
  people,
  readOnly = false,
  isDriveSynced = false,
  syncing = false,
  onSyncBill,
  onOpenShare,
  onBack,
  onUpdateBill,
  onUpdatePeople,
}) => {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageElement, setImageElement] = useState<HTMLImageElement | null>(null);
  const [detectedPrices, setDetectedPrices] = useState<DetectedPrice[]>([]);
  const [scanStatus, setScanStatus] = useState<'idle' | 'scanning' | 'done'>('idle');
  const scanPromiseRef = useRef<Promise<DetectedPrice[]> | null>(null);

  const [activeTool, setActiveTool] = useState<ActiveTool>({ type: 'pan' });
  const [selectedHighlightId, setSelectedHighlightId] = useState<string | null>(null);
  const [expandedMobileSummary, setExpandedMobileSummary] = useState(false);
  const [showPeopleModal, setShowPeopleModal] = useState(false);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [newPersonName, setNewPersonName] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const prevObjectUrlRef = useRef<string | null>(null);

  // Mobile/browser Back button closes open popups & bottom drawer before leaving the receipt
  useBackToClose(selectedHighlightId !== null, () => setSelectedHighlightId(null));
  useBackToClose(expandedMobileSummary, () => setExpandedMobileSummary(false));
  useBackToClose(showPeopleModal, () => setShowPeopleModal(false));
  useBackToClose(showCameraModal, () => setShowCameraModal(false));

  const canUseLiveCamera =
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    Boolean(navigator.mediaDevices?.getUserMedia);

  const isFirefoxAndroid =
    typeof navigator !== 'undefined' &&
    /Android/i.test(navigator.userAgent) &&
    /Firefox/i.test(navigator.userAgent);

  // Load locally cached receipt image from IndexedDB; if missing on a synced bill,
  // lazily fetch once from Firestore and cache locally forever (zero redundant bandwidth).
  useEffect(() => {
    let cancelled = false;
    setImageUrl(null);
    setImageElement(null);
    setDetectedPrices([]);
    setScanStatus('idle');
    setSelectedHighlightId(null);

    void (async () => {
      let blob = await getReceiptImage(bill.id);
      if (!blob && bill.hasRemoteImage) {
        const fetched = await ensureBillImageCached(bill.groupId, bill);
        if (fetched) {
          blob = await getReceiptImage(bill.id);
        }
      }
      if (cancelled || !blob) return;
      const url = URL.createObjectURL(blob);
      if (prevObjectUrlRef.current && prevObjectUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(prevObjectUrlRef.current);
      }
      prevObjectUrlRef.current = url;
      setImageUrl(url);
    })();

    return () => {
      cancelled = true;
    };
  }, [bill.id, bill.hasRemoteImage]);

  // Revoke object URL on unmount
  useEffect(() => {
    return () => {
      if (prevObjectUrlRef.current && prevObjectUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(prevObjectUrlRef.current);
      }
    };
  }, []);

  // Pre-warm OCR and scan receipt when image loads (skipped in read-only viewer mode)
  useEffect(() => {
    let cancelled = false;
    if (imageUrl) {
      if (!readOnly) warmupOcrWorker();
      setDetectedPrices([]);
      setScanStatus(readOnly ? 'done' : 'scanning');
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        setImageElement(img);
        if (readOnly) return;
        const promise = scanReceiptPrices(img);
        scanPromiseRef.current = promise;
        promise
          .then((prices) => {
            if (cancelled) return;
            setDetectedPrices(prices);
            setScanStatus('done');
          })
          .catch(() => {
            if (cancelled) return;
            setScanStatus('done');
          });
      };
      img.src = imageUrl;
    } else {
      setImageElement(null);
      setDetectedPrices([]);
      setScanStatus('idle');
      scanPromiseRef.current = null;
    }
    return () => {
      cancelled = true;
    };
  }, [imageUrl, readOnly]);

  // Keep a ref to latest bill so async OCR updates never overwrite newer edits
  const billRef = useRef(bill);
  billRef.current = bill;

  const patchBill = (updater: (current: Bill) => Bill) => {
    if (readOnly) return;
    const next = updater(billRef.current);
    billRef.current = next;
    onUpdateBill({ ...next, updatedAt: Date.now() });
  };

  const isEvenMode = bill.billSplitMode === 'even';

  const evenSelectedIds = useMemo(() => {
    if (bill.evenSplitPersonIds && bill.evenSplitPersonIds.length > 0) {
      return new Set(bill.evenSplitPersonIds);
    }
    return new Set(people.map((p) => p.id));
  }, [bill.evenSplitPersonIds, people]);

  const toggleEvenPerson = (personId: string) => {
    if (readOnly) return;
    const current = new Set(evenSelectedIds);
    if (current.has(personId)) {
      if (current.size <= 1) return; // keep at least 1 person selected
      current.delete(personId);
    } else {
      current.add(personId);
    }
    patchBill((cur) => ({
      ...cur,
      evenSplitPersonIds: Array.from(current),
    }));
  };

  const setBillSplitMode = (mode: 'itemized' | 'even') => {
    if (readOnly) return;
    patchBill((cur) => ({
      ...cur,
      billSplitMode: mode,
      evenSplitPersonIds:
        mode === 'even' && (!cur.evenSplitPersonIds || cur.evenSplitPersonIds.length === 0)
          ? people.map((p) => p.id)
          : cur.evenSplitPersonIds,
    }));
    if (mode === 'even' && activeTool.type === 'person') {
      setActiveTool({ type: 'total' });
    }
  };

  const summary = useMemo(
    () =>
      computeBillSummary(bill.highlights, people, bill.manualTotal, bill.manualTip, {
        billSplitMode: bill.billSplitMode,
        evenSplitPersonIds: bill.evenSplitPersonIds,
      }),
    [
      bill.highlights,
      people,
      bill.manualTotal,
      bill.manualTip,
      bill.billSplitMode,
      bill.evenSplitPersonIds,
    ]
  );

  const selectedHighlight = useMemo(
    () => bill.highlights.find((h) => h.id === selectedHighlightId) ?? null,
    [bill.highlights, selectedHighlightId]
  );

  const handleLoadImage = async (file: File) => {
    setLoadError(null);
    try {
      const blob = await compressImageToBlob(file);
      await saveReceiptImage(bill.id, blob);
      const nextUrl = URL.createObjectURL(blob);
      if (prevObjectUrlRef.current && prevObjectUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(prevObjectUrlRef.current);
      }
      prevObjectUrlRef.current = nextUrl;
      setImageUrl(nextUrl);
      setSelectedHighlightId(null);
      setActiveTool({ type: 'pan' });
      patchBill((cur) => ({
        ...cur,
        highlights: [],
        manualTotal: null,
        manualTip: null,
        hasLocalImage: true,
      }));
    } catch {
      setLoadError('Could not load that photo. Try uploading from your gallery instead.');
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleLoadImage(file).finally(() => {
        e.target.value = '';
      });
    }
  };

  const handleLoadSample = async () => {
    const sampleDataUrl = generateSampleReceiptDataUrl();
    const res = await fetch(sampleDataUrl);
    const blob = await res.blob();
    await saveReceiptImage(bill.id, blob);
    const nextUrl = URL.createObjectURL(blob);
    if (prevObjectUrlRef.current && prevObjectUrlRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(prevObjectUrlRef.current);
    }
    prevObjectUrlRef.current = nextUrl;
    setImageUrl(nextUrl);
    setSelectedHighlightId(null);
    setActiveTool({ type: 'pan' });
    patchBill((cur) => ({
      ...cur,
      title: cur.title === 'New Bill' ? 'La Esquina Bistro' : cur.title,
      highlights: [],
      manualTotal: null,
      manualTip: null,
      hasLocalImage: true,
    }));
  };

  const handleAddStroke = (stroke: HighlightStroke, box: NormalizedBox) => {
    if (activeTool.type === 'pan' || activeTool.type === 'erase') return;

    if (activeTool.type === 'person') {
      const strokeCenterY = box.y + box.height / 2;
      const overlapping = billRef.current.highlights.find((h) => {
        if (h.role !== 'item') return false;
        const hCenterY = h.box.y + h.box.height / 2;
        const maxVert = Math.max(h.box.height, box.height) * 0.6;
        if (Math.abs(strokeCenterY - hCenterY) > maxVert) return false;
        return boxOverlapRatio(h.box, box) >= 0.45;
      });
      if (overlapping) {
        const pid = activeTool.personId;
        const alreadyAssigned = overlapping.assignees.includes(pid);
        const nextAssignees = alreadyAssigned
          ? overlapping.assignees
          : [...overlapping.assignees, pid];
        const nextShares = { ...overlapping.shares };
        if (!alreadyAssigned && nextShares[pid] === undefined) {
          nextShares[pid] = overlapping.splitMode === 'exact' ? 0 : 1;
        }
        patchBill((cur) => ({
          ...cur,
          highlights: cur.highlights.map((h) =>
            h.id === overlapping.id
              ? {
                  ...h,
                  strokes: [...h.strokes, stroke],
                  assignees: nextAssignees,
                  shares: nextShares,
                }
              : h
          ),
        }));
        return;
      }
    }

    const role: HighlightRole =
      activeTool.type === 'total'
        ? 'total'
        : activeTool.type === 'tip'
        ? 'tip'
        : activeTool.type === 'subtotal'
        ? 'subtotal'
        : 'item';

    const id = `hl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const newHighlight: Highlight = {
      id,
      role,
      strokes: [stroke],
      box,
      amount: null,
      ocrStatus: 'pending',
      assignees: activeTool.type === 'person' ? [activeTool.personId] : [],
      splitMode: 'equal',
      shares: activeTool.type === 'person' ? { [activeTool.personId]: 1 } : {},
    };

    patchBill((cur) => {
      const filtered =
        role === 'total' || role === 'tip' || role === 'subtotal'
          ? cur.highlights.filter((h) => h.role !== role)
          : cur.highlights;
      return {
        ...cur,
        highlights: [...filtered, newHighlight],
        manualTotal: role === 'total' ? null : cur.manualTotal,
        manualTip: role === 'tip' ? null : cur.manualTip,
      };
    });

    const resolveAmount = async () => {
      let prices = detectedPrices;
      if (prices.length === 0 && scanPromiseRef.current) {
        try {
          prices = await scanPromiseRef.current;
        } catch {
          prices = [];
        }
      }

      const matched = matchBoxToDetectedPrice(box, prices);
      if (matched) {
        patchBill((cur) => ({
          ...cur,
          highlights: cur.highlights.map((h) =>
            h.id === id
              ? {
                  ...h,
                  amount: matched.amount,
                  ocrRawText: matched.rawText,
                  label: matched.label,
                  box: matched.box,
                  ocrStatus: 'done',
                }
              : h
          ),
        }));
        return;
      }

      if (imageElement) {
        const dollarCount = prices.filter((p) => /[\$Ss]/.test(p.rawText)).length;
        const expectDollarPrefix = prices.length >= 2 && dollarCount / prices.length >= 0.4;
        try {
          const { amount, rawText } = await recognizeHighlightedAmount(
            imageElement,
            box,
            expectDollarPrefix
          );
          patchBill((cur) => ({
            ...cur,
            highlights: cur.highlights.map((h) =>
              h.id === id
                ? {
                    ...h,
                    amount,
                    ocrRawText: rawText,
                    ocrStatus: amount !== null ? 'done' : 'failed',
                  }
                : h
            ),
          }));
        } catch {
          patchBill((cur) => ({
            ...cur,
            highlights: cur.highlights.map((h) =>
              h.id === id ? { ...h, ocrStatus: 'failed' } : h
            ),
          }));
        }
      }
    };

    void resolveAmount();
  };

  const handleUpdateHighlight = (updated: Highlight) => {
    patchBill((cur) => ({
      ...cur,
      highlights: cur.highlights.map((h) => (h.id === updated.id ? updated : h)),
    }));
  };

  const handleDeleteHighlight = (id: string) => {
    patchBill((cur) => ({
      ...cur,
      highlights: cur.highlights.filter((h) => h.id !== id),
    }));
    if (selectedHighlightId === id) setSelectedHighlightId(null);
  };

  const handleUndo = () => {
    patchBill((cur) => ({
      ...cur,
      highlights: cur.highlights.slice(0, -1),
    }));
  };

  const handleAddPerson = () => {
    const trimmed = newPersonName.trim();
    if (!trimmed) return;
    const color = PERSON_PALETTE[people.length % PERSON_PALETTE.length];
    const newPerson: Person = {
      id: `p_${Date.now()}`,
      name: trimmed,
      color,
      paymentApps: [],
    };
    onUpdatePeople([...people, newPerson]);
    setActiveTool({ type: 'person', personId: newPerson.id });
    setNewPersonName('');
  };

  const togglePersonPaymentApp = (personId: string, app: PaymentApp) => {
    onUpdatePeople(
      people.map((p) => {
        if (p.id !== personId) return p;
        const has = p.paymentApps.includes(app);
        return {
          ...p,
          paymentApps: has
            ? p.paymentApps.filter((a) => a !== app)
            : [...p.paymentApps, app],
        };
      })
    );
  };

  return (
    <div className="flex h-full w-full flex-col bg-slate-950 text-slate-100">
      {/* Top Navigation Bar */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-2.5 py-2 backdrop-blur">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <button
            onClick={onBack}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-300 hover:bg-slate-800 hover:text-white"
            aria-label="Back to group"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          {readOnly ? (
            <span className="min-w-0 flex-1 truncate px-1.5 text-base font-bold text-white">
              {bill.title}
            </span>
          ) : (
            <input
              type="text"
              value={bill.title}
              onChange={(e) => patchBill((cur) => ({ ...cur, title: e.target.value }))}
              placeholder="Bill title..."
              className="min-w-0 flex-1 truncate rounded-lg bg-transparent px-1.5 py-1 text-base font-bold text-white outline-none focus:bg-slate-800"
            />
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {readOnly ? (
            <span className="flex h-9 items-center gap-1.5 rounded-full bg-slate-800 px-3 text-xs font-medium text-slate-300">
              <Lock className="h-3.5 w-3.5 text-amber-400" />
              View only
            </span>
          ) : (
            <>
              {/* Paid By selector */}
              <label
                className="flex h-10 items-center gap-1 rounded-xl border border-slate-700 bg-slate-800/80 px-2.5 text-xs text-slate-300"
                title="Who paid this bill?"
              >
                <Wallet className="h-4 w-4 text-emerald-400 shrink-0" />
                <select
                  value={bill.paidByPersonId}
                  onChange={(e) =>
                    patchBill((cur) => ({ ...cur, paidByPersonId: e.target.value }))
                  }
                  className="max-w-[84px] bg-transparent text-xs font-semibold text-white outline-none cursor-pointer"
                >
                  {people.map((p) => (
                    <option key={p.id} value={p.id} className="bg-slate-900 text-white">
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              {isDriveSynced && onSyncBill && (
                <button
                  onClick={onSyncBill}
                  disabled={syncing}
                  className="flex h-10 items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 px-2.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                  title="Upload latest changes"
                >
                  {syncing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CloudUpload className="h-4 w-4" />
                  )}
                  <span className="hidden sm:inline">{syncing ? 'Saving...' : 'Sync'}</span>
                </button>
              )}

              {onOpenShare && (
                <button
                  onClick={onOpenShare}
                  className={`flex h-10 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition active:scale-95 ${
                    isDriveSynced
                      ? 'border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
                      : 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
                  }`}
                  title="Share receipt link"
                >
                  <Share2 className="h-4 w-4" />
                  <span className="hidden sm:inline">Share</span>
                </button>
              )}

              {imageUrl && (
                <label
                  className="flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                  title="Replace receipt image"
                >
                  <Camera className="h-4 w-4" />
                  <span className="hidden sm:inline">Replace</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    onChange={handleFileInputChange}
                  />
                </label>
              )}

              <button
                onClick={() => setShowPeopleModal(true)}
                className="flex h-10 items-center gap-1 rounded-xl border border-slate-700 bg-slate-800/80 px-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                title="Manage people"
              >
                <Users className="h-4 w-4 text-amber-400" />
                <span>{people.length}</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* Mode Switcher Bar: Itemized Highlighter vs Split Total (÷) */}
      {!readOnly && (
        <div className="flex shrink-0 items-center justify-center border-b border-slate-800/80 bg-slate-900/60 px-3 py-1.5">
          <div className="grid w-full max-w-sm grid-cols-2 gap-1 rounded-xl bg-slate-950 p-1 ring-1 ring-slate-800">
            <button
              type="button"
              onClick={() => setBillSplitMode('itemized')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                !isEvenMode
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Highlighter className="h-3.5 w-3.5" />
              Itemized
            </button>
            <button
              type="button"
              onClick={() => setBillSplitMode('even')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                isEvenMode
                  ? 'bg-amber-400 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Divide className="h-3.5 w-3.5" />
              Split Total
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      {!imageUrl && isEvenMode ? (
        <div className="flex flex-1 min-h-0 flex-col lg:flex-row">
          <main className="flex-1 overflow-y-auto p-4 sm:p-6">
            <div className="mx-auto max-w-md space-y-5">
              {/* Total Amount Card */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Total Amount
                  </label>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-mono text-2xl text-slate-400">
                      $
                    </span>
                    <input
                      type="number"
                      inputMode="decimal"
                      enterKeyHint="done"
                      step="0.01"
                      min="0"
                      disabled={readOnly}
                      value={bill.manualTotal !== null ? bill.manualTotal : ''}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v.trim() === '') {
                          patchBill((cur) => ({ ...cur, manualTotal: null }));
                        } else {
                          const n = parseFloat(v);
                          if (!Number.isNaN(n) && n >= 0) {
                            patchBill((cur) => ({ ...cur, manualTotal: n }));
                          }
                        }
                      }}
                      placeholder="0.00"
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 py-3.5 pl-10 pr-4 font-mono text-2xl font-bold text-white outline-none focus:border-amber-400"
                    />
                  </div>
                </div>

                {/* Optional Tip */}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-medium text-slate-400">Tip:</span>
                    {[15, 18, 20, 22].map((pct) => {
                      const base = bill.manualTotal ?? 0;
                      return (
                        <button
                          key={pct}
                          type="button"
                          disabled={readOnly || base <= 0}
                          onClick={() =>
                            patchBill((cur) => ({
                              ...cur,
                              manualTip: Math.round(base * (pct / 100) * 100) / 100,
                            }))
                          }
                          className="rounded-lg bg-slate-800 px-2 py-1 text-xs font-semibold text-purple-300 hover:bg-purple-500/20 disabled:opacity-35"
                        >
                          {pct}%
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-xs text-slate-500">$</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min="0"
                      disabled={readOnly}
                      placeholder="0.00"
                      value={bill.manualTip !== null ? bill.manualTip : ''}
                      onChange={(e) => {
                        const v = e.target.value;
                        if (v.trim() === '') {
                          patchBill((cur) => ({ ...cur, manualTip: null }));
                        } else {
                          const n = parseFloat(v);
                          if (!Number.isNaN(n) && n >= 0) {
                            patchBill((cur) => ({ ...cur, manualTip: n }));
                          }
                        }
                      }}
                      className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-right font-mono text-xs font-semibold text-purple-300 outline-none focus:border-purple-400"
                    />
                  </div>
                </div>
              </div>

              {/* Split Between People Selector */}
              <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Split Evenly Between ({evenSelectedIds.size})
                    </h3>
                    {summary.effectiveTotal > 0 && evenSelectedIds.size > 0 && (
                      <p className="mt-0.5 font-mono text-sm font-bold text-amber-300">
                        {formatCurrency(summary.effectiveTotal / evenSelectedIds.size)} each
                      </p>
                    )}
                  </div>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => setShowPeopleModal(true)}
                      className="flex items-center gap-1 rounded-xl border border-dashed border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:border-amber-400/60 hover:text-amber-300"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Person
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {people.map((person) => {
                    const included = evenSelectedIds.has(person.id);
                    return (
                      <button
                        key={person.id}
                        type="button"
                        disabled={readOnly}
                        onClick={() => toggleEvenPerson(person.id)}
                        className={`flex h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition active:scale-95 ${
                          included
                            ? 'border-amber-400/60 bg-slate-800 text-white'
                            : 'border-slate-800 bg-slate-950 text-slate-500 opacity-60 hover:opacity-100'
                        }`}
                      >
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: person.color }}
                        />
                        <span>{person.name}</span>
                        {included && <Check className="h-3.5 w-3.5 text-amber-400" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional Receipt Photo Attachment */}
              {!readOnly && (
                <div className="flex items-center gap-2">
                  {canUseLiveCamera ? (
                    <button
                      type="button"
                      onClick={() => setShowCameraModal(true)}
                      className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-dashed border-slate-700 py-3 text-xs font-semibold text-slate-300 hover:border-amber-400/50 hover:text-amber-300"
                    >
                      <Camera className="h-4 w-4" /> Attach Receipt Photo
                    </button>
                  ) : (
                    <label className="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-700 py-3 text-xs font-semibold text-slate-300 hover:border-amber-400/50 hover:text-amber-300">
                      <Camera className="h-4 w-4" /> Attach Receipt Photo
                      <input
                        type="file"
                        accept="image/*"
                        {...(!isFirefoxAndroid ? { capture: 'environment' } : {})}
                        className="sr-only"
                        onChange={handleFileInputChange}
                      />
                    </label>
                  )}
                </div>
              )}
            </div>
          </main>

          <SummarySheet
            summary={summary}
            paidByPersonId={bill.paidByPersonId}
            manualTotal={bill.manualTotal}
            onChangeManualTotal={(val) => patchBill((cur) => ({ ...cur, manualTotal: val }))}
            manualTip={bill.manualTip}
            onChangeManualTip={(val) => patchBill((cur) => ({ ...cur, manualTip: val }))}
            expandedMobile={expandedMobileSummary}
            onToggleExpandedMobile={() => setExpandedMobileSummary((v) => !v)}
          />
        </div>
      ) : !imageUrl ? (
        <main className="flex flex-1 flex-col items-center justify-center p-6 text-center overflow-y-auto">
          <div className="w-full max-w-sm space-y-6">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-400 ring-1 ring-amber-400/30">
              <Sparkles className="h-8 w-8" />
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl font-bold tracking-tight text-white">
                Snap, highlight, split.
              </h2>
              <p className="text-sm text-slate-400">
                Highlight each person&apos;s items in their color, then highlight the final total.
                Receipt images stay local on your device.
              </p>
            </div>

            {loadError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                {loadError}
              </div>
            )}

            <div className="space-y-3 pt-2">
              {canUseLiveCamera ? (
                <button
                  onClick={() => setShowCameraModal(true)}
                  className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-amber-400 px-5 py-3.5 text-sm font-bold text-slate-950 shadow-lg shadow-amber-500/10 hover:bg-amber-300 active:scale-[0.98]"
                >
                  <Camera className="h-5 w-5" />
                  Take Receipt Photo
                </button>
              ) : (
                <label className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-2xl bg-amber-400 px-5 py-3.5 text-sm font-bold text-slate-950 shadow-lg shadow-amber-500/10 hover:bg-amber-300 active:scale-[0.98]">
                  <Camera className="h-5 w-5" />
                  Take Receipt Photo
                  <input
                    type="file"
                    accept="image/*"
                    {...(!isFirefoxAndroid ? { capture: 'environment' } : {})}
                    className="sr-only"
                    onChange={handleFileInputChange}
                  />
                </label>
              )}

              <label className="flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-2xl border border-slate-700 bg-slate-900 px-5 py-3.5 text-sm font-semibold text-white hover:bg-slate-800 active:scale-[0.98]">
                <Upload className="h-4 w-4" />
                Upload Image
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={handleFileInputChange}
                />
              </label>

              <button
                onClick={() => void handleLoadSample()}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-700 px-5 py-3 text-xs font-semibold text-slate-300 hover:border-amber-400/60 hover:text-amber-300 active:scale-[0.98]"
              >
                <FileText className="h-4 w-4" />
                Try Sample Receipt
              </button>
            </div>
          </div>
        </main>
      ) : (
        <div className="flex flex-1 min-h-0 flex-col lg:flex-row">
          {/* Left / Main: Canvas + Highlighter Toolbar */}
          <div className="flex flex-1 min-h-0 flex-col">
            <div className="relative flex-1 min-h-0">
              <ReceiptCanvas
                imageUrl={imageUrl}
                imageElement={imageElement}
                highlights={bill.highlights}
                detectedPrices={readOnly ? [] : detectedPrices}
                people={people}
                activeTool={readOnly ? { type: 'pan' } : activeTool}
                selectedHighlightId={readOnly ? null : selectedHighlightId}
                onAddStroke={handleAddStroke}
                onSelectHighlight={(id) => {
                  if (!readOnly) setSelectedHighlightId(id);
                }}
                onDeleteHighlight={handleDeleteHighlight}
              />

              {scanStatus === 'scanning' ? (
                <div className="pointer-events-none absolute left-3 top-3 z-20 flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-slate-900/90 px-3 py-1 text-xs font-medium text-amber-200 shadow-lg backdrop-blur">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Scanning receipt...
                </div>
              ) : scanStatus === 'done' && detectedPrices.length > 0 ? (
                <div className="pointer-events-none absolute left-3 top-3 z-20 flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-slate-900/90 px-3 py-1 text-xs font-medium text-emerald-300 shadow-lg backdrop-blur">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {detectedPrices.length} prices ready
                </div>
              ) : null}

              {bill.highlights.length === 0 && scanStatus === 'done' && (
                <div className="pointer-events-none absolute left-1/2 bottom-3 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border border-slate-700 bg-slate-900/90 px-3.5 py-1.5 text-xs font-medium text-slate-200 shadow-lg backdrop-blur">
                  Pick a person below &amp; highlight prices
                </div>
              )}
            </div>

            {/* Highlighter Palette Toolbar (or Read-Only banner for non-posters) */}
            {readOnly ? (
              (() => {
                const matchedPerson = bill.createdByUid
                  ? people.find((p) => p.uid === bill.createdByUid)
                  : undefined;
                const rawName = matchedPerson?.name || bill.createdByName || '';
                const posterLabel =
                  rawName &&
                  rawName.toLowerCase() !== 'me' &&
                  rawName.toLowerCase() !== 'you'
                    ? rawName
                    : null;
                return (
                  <div className="flex shrink-0 items-center justify-between border-t border-slate-800 bg-slate-900/95 px-4 py-2.5 text-xs text-slate-300">
                    <span className="flex items-center gap-1.5">
                      <Lock className="h-3.5 w-3.5 text-amber-400" />
                      {posterLabel ? (
                        <>
                          Posted by <strong>{posterLabel}</strong> — only the poster can edit
                          highlights.
                        </>
                      ) : (
                        <>View only — only the original poster can edit highlights.</>
                      )}
                    </span>
                  </div>
                );
              })()
            ) : (
            <div className="shrink-0 border-t border-slate-800 bg-slate-900/95 px-3 py-2.5 backdrop-blur space-y-2">
              {/* Row 1: People highlighters (Itemized) OR Split-Between toggles (Split Total) */}
              <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                {isEvenMode ? (
                  <>
                    <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Split ÷{evenSelectedIds.size}:
                    </span>
                    {people.map((person) => {
                      const included = evenSelectedIds.has(person.id);
                      return (
                        <button
                          key={person.id}
                          onClick={() => toggleEvenPerson(person.id)}
                          className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold transition active:scale-95 ${
                            included
                              ? 'border-amber-400/70 bg-slate-800 text-white shadow-md'
                              : 'border-slate-800 bg-slate-950 text-slate-500 opacity-60'
                          }`}
                        >
                          <span
                            className="h-2.5 w-2.5 rounded-full"
                            style={{ backgroundColor: person.color }}
                          />
                          {person.name}
                          {included && <Check className="h-3.5 w-3.5 text-amber-400" />}
                        </button>
                      );
                    })}
                  </>
                ) : (
                  people.map((person) => {
                    const isActive =
                      activeTool.type === 'person' && activeTool.personId === person.id;
                    return (
                      <button
                        key={person.id}
                        onClick={() => setActiveTool({ type: 'person', personId: person.id })}
                        className={`flex h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition active:scale-95 ${
                          isActive
                            ? 'border-white bg-slate-800 text-white shadow-md'
                            : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: person.color }}
                        />
                        {person.name}
                      </button>
                    );
                  })
                )}

                <button
                  onClick={() => setShowPeopleModal(true)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-dashed border-slate-700 text-slate-400 hover:border-slate-500 hover:text-white"
                  title="Add person"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>

              {/* Row 2: Special highlighters + Pan, Erase, Undo (always visible) */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    onClick={() => setActiveTool({ type: 'total' })}
                    className={`flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition active:scale-95 ${
                      activeTool.type === 'total'
                        ? 'border-rose-400 bg-rose-500/20 text-rose-200'
                        : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: SPECIAL_COLORS.total }}
                    />
                    Total
                  </button>

                  <button
                    onClick={() => setActiveTool({ type: 'tip' })}
                    className={`flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition active:scale-95 ${
                      activeTool.type === 'tip'
                        ? 'border-purple-400 bg-purple-500/20 text-purple-200'
                        : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: SPECIAL_COLORS.tip }}
                    />
                    Tip
                  </button>

                  <button
                    onClick={() => setActiveTool({ type: 'subtotal' })}
                    className={`flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition active:scale-95 ${
                      activeTool.type === 'subtotal'
                        ? 'border-slate-400 bg-slate-700/60 text-white'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700'
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: SPECIAL_COLORS.subtotal }}
                    />
                    Subtotal
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setActiveTool({ type: 'pan' })}
                    className={`flex h-9 items-center gap-1 rounded-full border px-3 text-xs font-semibold transition active:scale-95 ${
                      activeTool.type === 'pan'
                        ? 'border-amber-400 bg-amber-400/20 text-amber-300'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                    }`}
                    title="Pan / Move receipt"
                  >
                    <Hand className="h-4 w-4" />
                    <span className="hidden sm:inline">Pan</span>
                  </button>

                  <button
                    onClick={() => setActiveTool({ type: 'erase' })}
                    className={`flex h-9 w-9 items-center justify-center rounded-full border transition active:scale-95 ${
                      activeTool.type === 'erase'
                        ? 'border-rose-400 bg-rose-500/20 text-rose-300'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                    }`}
                    title="Tap a highlight to erase"
                  >
                    <Eraser className="h-4 w-4" />
                  </button>

                  <button
                    onClick={handleUndo}
                    disabled={bill.highlights.length === 0}
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-800 bg-slate-950 text-slate-300 transition hover:border-slate-700 hover:text-white active:scale-95 disabled:opacity-35"
                    title="Undo last highlight"
                  >
                    <Undo2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
            )}
          </div>

          {/* Right (Desktop) / Bottom (Mobile) Live Summary */}
          <SummarySheet
            summary={summary}
            paidByPersonId={bill.paidByPersonId}
            manualTotal={bill.manualTotal}
            onChangeManualTotal={(val) => patchBill((cur) => ({ ...cur, manualTotal: val }))}
            manualTip={bill.manualTip}
            onChangeManualTip={(val) => patchBill((cur) => ({ ...cur, manualTip: val }))}
            expandedMobile={expandedMobileSummary}
            onToggleExpandedMobile={() => setExpandedMobileSummary((v) => !v)}
          />
        </div>
      )}

      {/* In-app Live Camera Modal */}
      <CameraModal
        open={showCameraModal}
        onClose={() => setShowCameraModal(false)}
        onCapture={(file) => void handleLoadImage(file)}
      />

      {/* Highlight & Custom Split Editor Modal */}
      <HighlightEditorModal
        highlight={selectedHighlight}
        people={people}
        onClose={() => setSelectedHighlightId(null)}
        onUpdate={handleUpdateHighlight}
        onDelete={handleDeleteHighlight}
      />

      {/* Quick People Modal */}
      {showPeopleModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setShowPeopleModal(false)}
        >
          <div
            className="w-full max-w-md rounded-t-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl sm:rounded-2xl max-h-[85dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">People &amp; Payment Apps</h3>
              <button
                onClick={() => setShowPeopleModal(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-4 flex gap-2">
              <input
                type="text"
                value={newPersonName}
                onChange={(e) => setNewPersonName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddPerson();
                }}
                placeholder="Add person name..."
                className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-amber-400"
              />
              <button
                onClick={handleAddPerson}
                className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-300"
              >
                Add
              </button>
            </div>

            <div className="space-y-3">
              {people.map((person) => (
                <div
                  key={person.id}
                  className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="h-4 w-4 shrink-0 rounded-full"
                      style={{ backgroundColor: person.color }}
                    />
                    <input
                      type="text"
                      value={person.name}
                      onChange={(e) =>
                        onUpdatePeople(
                          people.map((p) =>
                            p.id === person.id ? { ...p, name: e.target.value } : p
                          )
                        )
                      }
                      className="w-full bg-transparent text-sm font-semibold text-white outline-none focus:underline"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ALL_PAYMENT_APPS.map((app) => {
                      const active = person.paymentApps.includes(app);
                      return (
                        <button
                          key={app}
                          onClick={() => togglePersonPaymentApp(person.id, app)}
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
                            active
                              ? 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-400/40'
                              : 'bg-slate-900 text-slate-500 hover:text-slate-300'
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
        </div>
      )}
    </div>
  );
};
