import { QueryClientProvider } from "@tanstack/react-query";

import { ConfirmProvider } from "@/app/confirm";
import { AppRouter } from "@/app/router";
import { queryClient } from "@/lib/query-client";
import { Toaster } from "@/ui/sonner";
import { TooltipProvider } from "@/ui/tooltip";

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={200}>
        <ConfirmProvider>
          <AppRouter />
        </ConfirmProvider>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
