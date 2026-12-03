import { Inbox } from "lucide-react";

import { cn } from "@/lib/utils";

export function EmptyState({ title = "No Data Found", description, icon: Icon = Inbox, className }) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 py-12 text-center", className)}>
      <span className="flex size-12 items-center justify-center rounded-2xl border bg-secondary text-muted-foreground">
        <Icon className="size-5" />
      </span>
      <p className="text-sm font-semibold">{title}</p>
      {description && <p className="max-w-xs text-xs text-muted-foreground">{description}</p>}
    </div>
  );
}
