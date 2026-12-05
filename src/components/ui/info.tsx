"use client";

import { Info as InfoIcon } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

const GAP = 8; // between the button and the tip
const EDGE = 8; // minimum distance from the viewport edge
const WIDTH = 256;

/**
 * Small "how is this calculated" hint. Opens on hover, keyboard focus and tap; Escape or a tap elsewhere
 * closes it. The tip is portalled to <body> with fixed coordinates, so a card's mask or overflow never
 * clips it, and it is clamped to the viewport (flips below the button when there is no room above).
 */
export function Info({ children, className, side = "top", label = "How this is calculated" }: { children: ReactNode; className?: string; side?: "top" | "bottom"; label?: string }) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false); // opened by a tap/click: stays until dismissed
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const place = useCallback(() => {
    const b = btn.current?.getBoundingClientRect();
    const t = tip.current;
    if (!b || !t) return;
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const w = Math.min(WIDTH, vw - EDGE * 2);
    t.style.width = `${w}px`;
    const h = t.offsetHeight;
    const left = Math.max(EDGE, Math.min(b.left + b.width / 2 - w / 2, vw - w - EDGE));
    const roomAbove = b.top - GAP - EDGE;
    const roomBelow = vh - b.bottom - GAP - EDGE;
    let s: "top" | "bottom" = side;
    if (s === "top" && roomAbove < h && roomBelow > roomAbove) s = "bottom";
    if (s === "bottom" && roomBelow < h && roomAbove > roomBelow) s = "top";
    const top = s === "top" ? Math.max(EDGE, b.top - GAP - h) : Math.min(vh - h - EDGE, b.bottom + GAP);
    // Written straight to the element: positioning is layout, not React state.
    t.style.left = `${left}px`;
    t.style.top = `${top}px`;
    t.style.visibility = "visible";
    t.dataset.side = s;
  }, [side]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setPinned(false);
      }
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (btn.current?.contains(target) || tip.current?.contains(target)) return;
      setOpen(false);
      setPinned(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  const show = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setOpen(true);
  };
  const hide = () => {
    if (pinned) return;
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setOpen(false), 80);
  };

  return (
    <span className={cn("relative inline-flex align-middle", className)}>
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        data-info=""
        onPointerEnter={(e) => e.pointerType === "mouse" && show()}
        onPointerLeave={(e) => e.pointerType === "mouse" && hide()}
        onFocus={show}
        onBlur={() => {
          setPinned(false);
          hide();
        }}
        onClick={() => {
          if (pinned) {
            setPinned(false);
            setOpen(false);
          } else {
            setPinned(true);
            show();
          }
        }}
        className="inline-flex size-4 items-center justify-center rounded-full text-current opacity-70 hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 [@media(pointer:coarse)]:relative [@media(pointer:coarse)]:after:absolute [@media(pointer:coarse)]:after:-inset-3 [@media(pointer:coarse)]:after:content-['']"
      >
        <InfoIcon className="size-3.5" aria-hidden />
      </button>
      {open && typeof document !== "undefined"
        ? createPortal(
            <span
              ref={tip}
              id={id}
              role="tooltip"
              onPointerEnter={show}
              onPointerLeave={hide}
              style={{ position: "fixed", left: 0, top: 0, visibility: "hidden", maxWidth: `calc(100vw - ${EDGE * 2}px)` }}
              className="info-tip z-[100] block rounded-[var(--radius-control)] border border-border bg-surface px-3 py-2 text-left font-[family-name:var(--font-ui)] text-xs leading-relaxed font-normal tracking-normal text-fg-2 normal-case shadow-[var(--shadow-pop)]"
            >
              {children}
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}
