import React, { useCallback, useEffect, useRef } from "react";
import type { InkPoint, InkStroke } from "../types";

export function drawStroke(ctx: CanvasRenderingContext2D, stroke: InkStroke, isDarkSurface: boolean) {
  const pts = stroke.points;
  if (!pts.length) return;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  let color = stroke.color;
  if (isDarkSurface && (color === "#18181b" || color === "#09090b" || color === "#000000")) {
    color = "#f4f4f5";
  }

  if (stroke.tool === "highlighter") {
    ctx.strokeStyle = color;
    ctx.lineWidth = stroke.width;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.strokeStyle = color;
  ctx.fillStyle = color;

  if (pts.length === 1) {
    const r = Math.max(0.8, (stroke.width * (0.65 + pts[0].p * 0.7)) / 2);
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const midX = (p0.x + p1.x) / 2;
    const midY = (p0.y + p1.y) / 2;
    const prevMidX = i === 1 ? p0.x : (pts[i - 2].x + p0.x) / 2;
    const prevMidY = i === 1 ? p0.y : (pts[i - 2].y + p0.y) / 2;
    const avgP = (p0.p + p1.p) / 2;
    ctx.lineWidth = Math.max(0.8, stroke.width * (0.55 + avgP * 0.85));
    ctx.beginPath();
    ctx.moveTo(prevMidX, prevMidY);
    ctx.quadraticCurveTo(p0.x, p0.y, midX, midY);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Lightweight transparent annotation overlay directly on top of the question stem
 * for Apple Pencil underlining / circling key conditions.
 */
export interface StemInkOverlayProps {
  active: boolean;
  strokes: InkStroke[];
  onChange: (next: InkStroke[]) => void;
  color?: string;
}

export const StemInkOverlay: React.FC<StemInkOverlayProps> = ({
  active,
  strokes,
  onChange,
  color = "#b91c1c",
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const currentRef = useRef<InkStroke | null>(null);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);
    const isDark = document.documentElement.classList.contains("dark");
    for (const s of strokesRef.current) drawStroke(ctx, s, isDark);
    if (currentRef.current) drawStroke(ctx, currentRef.current, isDark);
    ctx.restore();
  }, []);

  useEffect(() => {
    redraw();
  }, [strokes, redraw]);

  useEffect(() => {
    const parent = canvasRef.current?.parentElement;
    if (!parent) return;
    const ro = new ResizeObserver(() => redraw());
    ro.observe(parent);
    return () => ro.disconnect();
  }, [redraw]);

  const toPt = (e: React.PointerEvent<HTMLCanvasElement>): InkPoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.round((e.clientX - rect.left) * 10) / 10,
      y: Math.round((e.clientY - rect.top) * 10) / 10,
      p: e.pointerType === "pen" ? Math.max(0.15, e.pressure || 0.5) : 0.5,
    };
  };

  if (!active && strokes.length === 0) return null;

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={(e) => {
        if (!active) return;
        if (navigator.maxTouchPoints > 0 && e.pointerType === "touch") return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drawingRef.current = true;
        currentRef.current = {
          id: `st-${Date.now()}`,
          tool: "pen",
          color,
          width: 2.2,
          points: [toPt(e)],
        };
        redraw();
      }}
      onPointerMove={(e) => {
        if (!drawingRef.current || !currentRef.current) return;
        e.preventDefault();
        const pt = toPt(e);
        const last = currentRef.current.points[currentRef.current.points.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) {
          currentRef.current.points.push(pt);
          redraw();
        }
      }}
      onPointerUp={() => {
        if (!drawingRef.current) return;
        drawingRef.current = false;
        if (currentRef.current) {
          const next = [...strokesRef.current, currentRef.current];
          currentRef.current = null;
          onChange(next);
        }
      }}
      onPointerCancel={() => {
        drawingRef.current = false;
        currentRef.current = null;
      }}
      className="absolute inset-0 w-full h-full z-10 select-none"
      style={{
        pointerEvents: active ? "auto" : "none",
        touchAction: active ? "pan-y" : "auto",
        cursor: active ? "crosshair" : "default",
      }}
    />
  );
};
