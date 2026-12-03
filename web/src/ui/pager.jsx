import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";

// Prev/next pager: the backend reports only whether neighbouring pages exist.
export function Pager({ page, hasPrev, hasNext, onChange, className }) {
  return (
    <div className={cn("flex items-center justify-end gap-2", className)}>
      <span className="mr-1 text-xs text-muted-foreground">Page {page}</span>
      <Button variant="outline" size="icon" className="size-8" disabled={!hasPrev} onClick={() => onChange(page - 1)} aria-label="Previous page">
        <ChevronLeft />
      </Button>
      <Button variant="outline" size="icon" className="size-8" disabled={!hasNext} onClick={() => onChange(page + 1)} aria-label="Next page">
        <ChevronRight />
      </Button>
    </div>
  );
}
