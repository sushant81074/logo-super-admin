import { createContext, useCallback, useContext, useRef, useState } from "react";

import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/ui/alert-dialog";
import { Button } from "@/ui/button";

const ConfirmContext = createContext(null);

/**
 * `const confirm = useConfirm(); if (await confirm({ title, description })) …`
 * Every action that moves money or changes a live game asks first.
 */
export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null);
  const resolver = useRef(null);

  const confirm = useCallback(
    (options) =>
      new Promise((resolve) => {
        resolver.current = resolve;
        setRequest({ confirmLabel: "Confirm", tone: "default", ...options });
      }),
    [],
  );

  const close = (answer) => {
    resolver.current?.(answer);
    resolver.current = null;
    setRequest(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <AlertDialog open={Boolean(request)} onOpenChange={(open) => !open && close(false)}>
        <AlertDialogContent>
          <div className="space-y-2">
            <AlertDialogTitle>{request?.title}</AlertDialogTitle>
            {request?.description && <AlertDialogDescription>{request.description}</AlertDialogDescription>}
          </div>
          <div className="flex justify-end gap-2">
            <AlertDialogCancel onClick={() => close(false)}>Cancel</AlertDialogCancel>
            <Button variant={request?.tone === "danger" ? "destructive" : "default"} onClick={() => close(true)}>
              {request?.confirmLabel}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </ConfirmContext.Provider>
  );
}

export const useConfirm = () => useContext(ConfirmContext);
