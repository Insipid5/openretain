"use client";

import { useEffect } from "react";
import { brand } from "@/config/brand";

/** Marks the slip as printed for this browser session, so later visits show it at rest. */
export function PrintOnce() {
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        sessionStorage.setItem(`${brand.slug}-printed`, "1");
      } catch {
        // Private mode without storage: the slip prints on every visit, which is fine.
      }
    }, 1500);
    return () => clearTimeout(t);
  }, []);
  return null;
}
