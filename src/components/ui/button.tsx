import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-control)] text-[13.5px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
  {
    variants: {
      variant: {
        primary: "bg-primary text-on-primary hover:bg-primary/88",
        accent: "bg-accent text-on-accent hover:bg-accent/90",
        outline: "border-[1.5px] border-fg/75 bg-transparent text-fg hover:bg-fg hover:text-bg",
        quiet: "border border-border-strong bg-surface text-fg hover:bg-surface-2",
        ghost: "text-fg-2 hover:bg-surface-2 hover:text-fg",
        link: "h-auto px-0 text-fg underline decoration-border-strong underline-offset-[3px] hover:decoration-current",
        danger: "border-[1.5px] border-bad/60 bg-transparent text-bad hover:bg-bad-soft",
        nav: "border-[1.5px] border-[var(--nav-muted)] bg-transparent text-[var(--nav-fg)] hover:bg-[var(--nav-hover)]",
      },
      size: {
        sm: "h-8 px-3 text-[13px]",
        md: "h-9 px-4",
        lg: "h-11 px-5 text-[14.5px]",
        icon: "size-9",
      },
    },
    compoundVariants: [{ variant: "link", className: "h-auto px-0" }],
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export function Button({
  className,
  variant,
  size,
  asChild,
  ...props
}: ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "button";
  return <Comp data-variant={variant ?? "primary"} className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

export { buttonVariants };
