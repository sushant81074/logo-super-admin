import { cn } from "@/lib/utils";

const sizes = {
  xs: "h-6 px-1.5 text-[9px] tracking-[0.18em]",
  sm: "h-8 px-2.5 text-[11px] tracking-[0.2em]",
  md: "h-10 px-3 text-sm tracking-[0.22em]",
  lg: "h-12 px-4 text-base tracking-[0.24em]",
};

// Neutral placeholder used wherever a logo would appear.
export function LogoMark({ size = "md", className }) {
  return (
    <span
      role="img"
      aria-label="LOGO"
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-lg border border-primary/40 bg-primary/10 font-display font-bold uppercase leading-none text-primary",
        sizes[size],
        className,
      )}
    >
      LOGO
    </span>
  );
}
