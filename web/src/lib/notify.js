import { toast } from "sonner";

// Shows backend errors, which arrive either as a string or as a
// { field: message } map (the backend's `formErrors`).
export const notifyError = (error) => {
  if (!error) return;
  if (typeof error === "object") {
    Object.entries(error).forEach(([key, value]) => toast.error(`${key}: ${value}`, { id: `error:${key}:${value}` }));
    return;
  }
  // The same message twice (a retried request) is one toast.
  toast.error(String(error), { id: `error:${String(error)}` });
};

export const notifySuccess = (message) => {
  if (message) toast.success(message);
};
