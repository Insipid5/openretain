import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/* Fields are styled in globals.css (@layer base), so plain <input>s inside forms match these. */
export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input className={cn(className)} {...props} />;
}

export function Select({ className, ...props }: ComponentProps<"select">) {
  return <select className={cn(className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return <textarea className={cn(className)} {...props} />;
}

export function Label({ className, ...props }: ComponentProps<"label">) {
  return <label className={cn("text-[13px] font-medium text-fg", className)} {...props} />;
}

/** A label wrapping its field (so getByLabel works without ids), with an optional hint below. */
export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn("field", className)}>
      <span>{label}</span>
      {children}
      {hint ? <span className="hint">{hint}</span> : null}
    </label>
  );
}
