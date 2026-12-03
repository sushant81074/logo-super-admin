import { Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

// Dims its children and shows a spinner while `loading` is true.
export function LoadingOverlay({ loading, children, className }) {
  return (
    <div className={cn("relative", className)} aria-busy={loading}>
      {children}
      {loading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center rounded-[inherit] bg-background/50 backdrop-blur-[1px]">
          <Loader2 className="size-6 animate-spinner text-primary" />
        </div>
      )}
    </div>
  );
}
