import { Toaster as Sonner } from "sonner";

const Toaster = (props) => (
  <Sonner
    theme="dark"
    position="top-right"
    richColors
    closeButton
    className="toaster group"
    toastOptions={{
      classNames: {
        toast: "group toast group-[.toaster]:bg-popover group-[.toaster]:text-popover-foreground group-[.toaster]:border-border group-[.toaster]:shadow-lg",
        description: "group-[.toast]:text-muted-foreground",
      },
    }}
    {...props}
  />
);

export { Toaster };
