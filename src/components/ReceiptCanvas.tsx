import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Loader2, ZoomIn, ZoomOut, RotateCcw } from 'lucide-react';
import {
  ActiveTool,
  Highlight,
  HighlightStroke,
  NormalizedBox,
  NormalizedPoint,
  Person,
  SPECIAL_COLORS,
} from '../types';
import { DetectedPrice } from '../utils/ocr';
import { formatCurrency } from '../utils/math';

interface ReceiptCanvasProps {
  imageUrl: string;
  imageElement: HTMLImageElement | null;
  highlights: Highlight[];
  detectedPrices: DetectedPrice[];
  people: Person[];
  activeTool: ActiveTool;
  selectedHighlightId: string | null;
  onAddStroke: (stroke: HighlightStroke, box: NormalizedBox) => void;
  onSelectHighlight: (id: string) => void;
  onDeleteHighlight: (id: string) => void;
}

interface Transform {
  x: number;
  y: number;
  scale: number;
}

export const ReceiptCanvas: React.FC<ReceiptCanvasProps> = ({
  imageUrl,
  imageElement,
  highlights,
  detectedPrices,
  people,
  activeTool,
  selectedHighlightId,
  onAddStroke,
  onSelectHighlight,
  onDeleteHighlight,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [transform, setTransform] = useState<Transform>({ x: 0, y: 0, scale: 1 });
  const [draftPoints, setDraftPoints] = useState<NormalizedPoint[] | null>(null);

  // Track active pointers for smooth 2-finger pinch-zoom + pan on mobile
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const isDrawingRef = useRef(false);
  const isPanningRef = useRef(false);
  const lastPanRef = useRef<{ x: number; y: number } | null>(null);
  const pinchRef = useRef<{
    distance: number;
    midX: number;
    midY: number;
    startTransform: Transform;
  } | null>(null);

  // Compute base fitted image dimensions inside container (at scale=1)
  const getBaseRect = useCallback(() => {
    if (!imageElement || containerSize.width === 0 || containerSize.height === 0) {
      return { width: 0, height: 0, offsetX: 0, offsetY: 0 };
    }
    const pad = 16;
    const availW = Math.max(100, containerSize.width - pad * 2);
    const availH = Math.max(100, containerSize.height - pad * 2);
    const imgRatio = imageElement.naturalWidth / imageElement.naturalHeight;
    const boxRatio = availW / availH;

    let width: number;
    let height: number;
    if (imgRatio > boxRatio) {
      width = availW;
      height = availW / imgRatio;
    } else {
      height = availH;
      width = availH * imgRatio;
    }

    return {
      width,
      height,
      offsetX: (containerSize.width - width) / 2,
      offsetY: (containerSize.height - height) / 2,
    };
  }, [imageElement, containerSize]);

  // Observe container resize
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setContainerSize({ width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Reset zoom when image changes
  useEffect(() => {
    setTransform({ x: 0, y: 0, scale: 1 });
  }, [imageUrl]);

  const getActiveColor = useCallback((): string => {
    if (activeTool.type === 'person') {
      return people.find((p) => p.id === activeTool.personId)?.color ?? '#facc15';
    }
    if (activeTool.type === 'total') return SPECIAL_COLORS.total;
    if (activeTool.type === 'tip') return SPECIAL_COLORS.tip;
    if (activeTool.type === 'subtotal') return SPECIAL_COLORS.subtotal;
    return '#facc15';
  }, [activeTool, people]);

  // Convert client pointer coordinates -> normalized 0..1 image coordinates
  const clientToNormalized = useCallback(
    (clientX: number, clientY: number): NormalizedPoint | null => {
      const container = containerRef.current;
      if (!container) return null;
      const rect = container.getBoundingClientRect();
      const base = getBaseRect();
      if (base.width === 0 || base.height === 0) return null;

      const localX = clientX - rect.left;
      const localY = clientY - rect.top;

      const imgX = (localX - transform.x) / transform.scale - base.offsetX;
      const imgY = (localY - transform.y) / transform.scale - base.offsetY;

      return {
        x: Math.max(0, Math.min(1, imgX / base.width)),
        y: Math.max(0, Math.min(1, imgY / base.height)),
      };
    },
    [getBaseRect, transform]
  );

  // Convert normalized 0..1 image coordinates -> container CSS pixel coordinates
  const normalizedToContainer = useCallback(
    (nx: number, ny: number) => {
      const base = getBaseRect();
      const x = (base.offsetX + nx * base.width) * transform.scale + transform.x;
      const y = (base.offsetY + ny * base.height) * transform.scale + transform.y;
      return { x, y };
    },
    [getBaseRect, transform]
  );

  // Zoom-adaptive highlighter thickness: thinner when zoomed in on dense receipts
  const getCurrentStrokeWidthRatio = useCallback((): number => {
    return Math.max(0.008, Math.min(0.028, 0.022 / transform.scale));
  }, [transform.scale]);

  // Draw highlighter strokes onto the overlay canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imageElement) return;
    const base = getBaseRect();
    if (base.width === 0 || base.height === 0) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(base.width * dpr);
    canvas.height = Math.round(base.height * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.scale(dpr, dpr);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const drawStroke = (stroke: HighlightStroke, isSelected = false) => {
      if (stroke.points.length === 0) return;
      const lineWidth = Math.max(5, stroke.widthRatio * base.width);

      ctx.save();
      ctx.globalAlpha = isSelected ? 0.55 : 0.4;
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = lineWidth;

      ctx.beginPath();
      const first = stroke.points[0];
      ctx.moveTo(first.x * base.width, first.y * base.height);

      if (stroke.points.length === 1) {
        ctx.lineTo(first.x * base.width + 0.5, first.y * base.height);
      } else {
        for (let i = 1; i < stroke.points.length; i++) {
          const pt = stroke.points[i];
          ctx.lineTo(pt.x * base.width, pt.y * base.height);
        }
      }
      ctx.stroke();
      ctx.restore();
    };

    // Subtle dotted guides around detected prices so users can see what's ready to highlight
    for (const dp of detectedPrices) {
      ctx.save();
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(
        dp.box.x * base.width - 2,
        dp.box.y * base.height - 2,
        dp.box.width * base.width + 4,
        dp.box.height * base.height + 4
      );
      ctx.restore();
    }

    for (const h of highlights) {
      const isSelected = h.id === selectedHighlightId;
      for (const stroke of h.strokes) {
        drawStroke(stroke, isSelected);
      }

      // Only draw an outline while a highlight is actively selected for editing
      if (isSelected) {
        ctx.save();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.strokeRect(
          h.box.x * base.width,
          h.box.y * base.height,
          h.box.width * base.width,
          h.box.height * base.height
        );
        ctx.restore();
      }
    }

    if (draftPoints && draftPoints.length > 0) {
      drawStroke({
        color: getActiveColor(),
        points: draftPoints,
        widthRatio: getCurrentStrokeWidthRatio(),
      });
    }
  }, [
    highlights,
    detectedPrices,
    draftPoints,
    selectedHighlightId,
    imageElement,
    getBaseRect,
    getActiveColor,
    getCurrentStrokeWidthRatio,
  ]);

  // Compute bounding box from stroke points
  const computeStrokeBox = (points: NormalizedPoint[], widthRatio: number): NormalizedBox => {
    const base = getBaseRect();
    const aspect = base.width > 0 && base.height > 0 ? base.width / base.height : 0.65;
    const halfX = widthRatio * 0.5;
    const halfY = widthRatio * aspect * 0.45;

    let minX = 1;
    let minY = 1;
    let maxX = 0;
    let maxY = 0;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }

    const x = Math.max(0, minX - halfX);
    const y = Math.max(0, minY - halfY);
    const x2 = Math.min(1, maxX + halfX);
    const y2 = Math.min(1, maxY + halfY);

    return {
      x,
      y,
      width: Math.max(0.02, x2 - x),
      height: Math.max(0.015, y2 - y),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Ignore taps on floating pills or zoom buttons
    if ((e.target as HTMLElement).closest('[data-ui-overlay="true"]')) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // 2 fingers -> pinch zoom + pan
    if (pointersRef.current.size === 2) {
      isDrawingRef.current = false;
      setDraftPoints(null);
      const pts = Array.from(pointersRef.current.values());
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      const rect = containerRef.current!.getBoundingClientRect();
      pinchRef.current = {
        distance: Math.hypot(dx, dy),
        midX: (pts[0].x + pts[1].x) / 2 - rect.left,
        midY: (pts[0].y + pts[1].y) / 2 - rect.top,
        startTransform: { ...transform },
      };
      return;
    }

    // Middle mouse button or Pan tool -> pan
    if (e.button === 1 || activeTool.type === 'pan') {
      isPanningRef.current = true;
      lastPanRef.current = { x: e.clientX, y: e.clientY };
      return;
    }

    // Erase tool -> tap inside any highlight box to delete
    if (activeTool.type === 'erase') {
      const pt = clientToNormalized(e.clientX, e.clientY);
      if (!pt) return;
      for (let i = highlights.length - 1; i >= 0; i--) {
        const b = highlights[i].box;
        if (pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height) {
          onDeleteHighlight(highlights[i].id);
          return;
        }
      }
      return;
    }

    // Highlighter drawing
    const pt = clientToNormalized(e.clientX, e.clientY);
    if (!pt) return;
    isDrawingRef.current = true;
    setDraftPoints([pt]);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Handle 2-finger pinch-zoom
    if (pointersRef.current.size === 2 && pinchRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const rect = containerRef.current!.getBoundingClientRect();
      const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
      const midY = (pts[0].y + pts[1].y) / 2 - rect.top;

      const { distance, midX: startMidX, midY: startMidY, startTransform } = pinchRef.current;
      const factor = distance > 0 ? dist / distance : 1;
      const nextScale = Math.max(0.8, Math.min(5, startTransform.scale * factor));
      const ratio = nextScale / startTransform.scale;

      setTransform({
        scale: nextScale,
        x: midX - (startMidX - startTransform.x) * ratio,
        y: midY - (startMidY - startTransform.y) * ratio,
      });
      return;
    }

    // Handle 1-finger / mouse pan
    if (isPanningRef.current && lastPanRef.current) {
      const dx = e.clientX - lastPanRef.current.x;
      const dy = e.clientY - lastPanRef.current.y;
      lastPanRef.current = { x: e.clientX, y: e.clientY };
      setTransform((t) => ({ ...t, x: t.x + dx, y: t.y + dy }));
      return;
    }

    // Handle highlighter stroke
    if (isDrawingRef.current) {
      const pt = clientToNormalized(e.clientX, e.clientY);
      if (!pt) return;
      setDraftPoints((prev) => {
        if (!prev) return [pt];
        const last = prev[prev.length - 1];
        if (Math.hypot(pt.x - last.x, pt.y - last.y) < 0.004) return prev;
        return [...prev, pt];
      });
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);

    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }

    if (isPanningRef.current) {
      isPanningRef.current = false;
      lastPanRef.current = null;
    }

    if (isDrawingRef.current && draftPoints && draftPoints.length > 0) {
      isDrawingRef.current = false;
      const widthRatio = getCurrentStrokeWidthRatio();
      const stroke: HighlightStroke = {
        color: getActiveColor(),
        points: draftPoints,
        widthRatio,
      };
      const box = computeStrokeBox(draftPoints, widthRatio);
      setDraftPoints(null);
      onAddStroke(stroke, box);
    } else {
      isDrawingRef.current = false;
      setDraftPoints(null);
    }
  };

  // Desktop mouse wheel zoom centered on cursor
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const cursorX = e.clientX - rect.left;
    const cursorY = e.clientY - rect.top;

    const zoomFactor = e.deltaY < 0 ? 1.15 : 0.87;
    setTransform((prev) => {
      const nextScale = Math.max(0.8, Math.min(5, prev.scale * zoomFactor));
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: cursorX - (cursorX - prev.x) * ratio,
        y: cursorY - (cursorY - prev.y) * ratio,
      };
    });
  };

  const zoomBy = (factor: number) => {
    const cx = containerSize.width / 2;
    const cy = containerSize.height / 2;
    setTransform((prev) => {
      const nextScale = Math.max(0.8, Math.min(5, prev.scale * factor));
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      };
    });
  };

  const base = getBaseRect();

  const cursorClass =
    activeTool.type === 'pan'
      ? 'cursor-grab active:cursor-grabbing'
      : activeTool.type === 'erase'
      ? 'cursor-not-allowed'
      : 'cursor-crosshair';

  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUpOrCancel}
      onPointerCancel={handlePointerUpOrCancel}
      onWheel={handleWheel}
      className={`relative h-full w-full overflow-hidden select-none touch-none bg-slate-950 ${cursorClass}`}
    >
      {/* Subtle dot grid background */}
      <div
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage: 'radial-gradient(#475569 1px, transparent 1px)',
          backgroundSize: '20px 20px',
        }}
      />

      {/* Transformed receipt image + canvas overlay */}
      {imageElement && base.width > 0 && (
        <div
          className="pointer-events-none absolute left-0 top-0 origin-top-left will-change-transform"
          style={{
            transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
          }}
        >
          <div
            className="relative shadow-2xl shadow-black/70 rounded-sm overflow-hidden"
            style={{
              left: base.offsetX,
              top: base.offsetY,
              width: base.width,
              height: base.height,
            }}
          >
            <img
              src={imageUrl}
              alt="Receipt"
              draggable={false}
              className="block h-full w-full object-contain"
            />
            <canvas
              ref={canvasRef}
              className="absolute inset-0 h-full w-full mix-blend-multiply"
            />
          </div>
        </div>
      )}

      {/* Floating tap-to-edit pills for each highlight */}
      {imageElement &&
        base.width > 0 &&
        highlights.map((h) => {
          const pos = normalizedToContainer(h.box.x + h.box.width, h.box.y + h.box.height / 2);
          const assignedPeople = h.assignees
            .map((pid) => people.find((p) => p.id === pid))
            .filter(Boolean) as Person[];
          const isSelected = h.id === selectedHighlightId;

          const borderColor =
            h.role === 'total'
              ? SPECIAL_COLORS.total
              : h.role === 'tip'
              ? SPECIAL_COLORS.tip
              : h.role === 'subtotal'
              ? SPECIAL_COLORS.subtotal
              : assignedPeople[0]?.color ?? '#facc15';

          return (
            <button
              key={h.id}
              data-ui-overlay="true"
              onClick={(e) => {
                e.stopPropagation();
                if (activeTool.type === 'erase') {
                  onDeleteHighlight(h.id);
                } else {
                  onSelectHighlight(h.id);
                }
              }}
              style={{
                left: Math.min(containerSize.width - 12, pos.x + 6),
                top: pos.y,
                borderColor,
              }}
              className={`absolute -translate-y-1/2 z-10 flex items-center gap-1.5 rounded-full border-2 bg-slate-900/95 px-2 py-0.5 text-xs font-semibold text-white shadow-lg backdrop-blur transition-transform active:scale-95 ${
                isSelected ? 'ring-2 ring-white scale-105' : 'hover:scale-105'
              }`}
              title="Tap to edit amount or custom split"
            >
              {h.role === 'total' && (
                <span className="rounded bg-rose-500/20 px-1 text-[10px] font-bold uppercase tracking-wide text-rose-300">
                  Total
                </span>
              )}
              {h.role === 'tip' && (
                <span className="rounded bg-purple-500/25 px-1 text-[10px] font-bold uppercase tracking-wide text-purple-300">
                  Tip
                </span>
              )}
              {h.role === 'subtotal' && (
                <span className="rounded bg-slate-500/30 px-1 text-[10px] font-bold uppercase tracking-wide text-slate-300">
                  Sub
                </span>
              )}
              {h.role === 'item' && assignedPeople.length > 0 && (
                <span className="flex -space-x-1">
                  {assignedPeople.map((p) => (
                    <span
                      key={p.id}
                      className="inline-block h-2.5 w-2.5 rounded-full ring-1 ring-slate-900"
                      style={{ backgroundColor: p.color }}
                    />
                  ))}
                </span>
              )}
              {h.ocrStatus === 'pending' ? (
                <Loader2 className="h-3 w-3 animate-spin text-amber-300" />
              ) : h.amount !== null ? (
                <span className="font-mono">{formatCurrency(h.amount)}</span>
              ) : (
                <span className="font-mono text-amber-300">? Tap</span>
              )}
              {h.role === 'item' && assignedPeople.length > 1 && (
                <span className="text-[10px] text-slate-400">
                  {h.splitMode === 'equal'
                    ? `÷${assignedPeople.length}`
                    : h.splitMode === 'ratio'
                    ? 'ratio'
                    : 'custom'}
                </span>
              )}
            </button>
          );
        })}

      {/* Floating zoom controls (top-right) */}
      <div
        data-ui-overlay="true"
        className="absolute right-3 top-3 z-20 flex flex-col gap-1.5 rounded-xl border border-slate-800 bg-slate-900/90 p-1 shadow-lg backdrop-blur"
      >
        <button
          onClick={() => zoomBy(1.25)}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white active:scale-95"
          aria-label="Zoom in"
        >
          <ZoomIn className="h-4 w-4" />
        </button>
        <button
          onClick={() => zoomBy(0.8)}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white active:scale-95"
          aria-label="Zoom out"
        >
          <ZoomOut className="h-4 w-4" />
        </button>
        {transform.scale !== 1 || transform.x !== 0 || transform.y !== 0 ? (
          <button
            onClick={() => setTransform({ x: 0, y: 0, scale: 1 })}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-amber-300 hover:bg-slate-800 active:scale-95"
            aria-label="Reset view"
            title="Reset zoom"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        ) : null}
      </div>
    </div>
  );
};
