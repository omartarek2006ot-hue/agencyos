"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import { callAction } from "@/lib/call-action";
import type { ActionResult } from "@/lib/actions";

/**
 * Wires a react-hook-form instance to a server action: client validation first,
 * then the action; server field errors are mapped back onto the form.
 */
export function useActionSubmit<T extends FieldValues, R>(
  form: UseFormReturn<T>,
  action: (values: T) => Promise<ActionResult<R>>,
  onSuccess?: (data: R) => void,
  { refresh = true }: { refresh?: boolean } = {},
) {
  const router = useRouter();
  const [serverError, setServerError] = React.useState<string | null>(null);
  const submit = form.handleSubmit(async () => {
    setServerError(null);
    const res = await callAction(() => action(form.getValues()));
    if (!res.ok) {
      setServerError(res.error);
      Object.entries(res.fieldErrors ?? {}).forEach(([k, msgs]) => form.setError(k as Path<T>, { message: msgs[0] }));
      return;
    }
    toast.success(res.message ?? "Saved");
    onSuccess?.(res.data);
    if (refresh) router.refresh();
  });
  return { submit, serverError, setServerError };
}

export function ServerError({ message, className }: { message: string | null | undefined; className?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className={`rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger ${className ?? ""}`}>
      {message}
    </p>
  );
}

/** Runs a one-off server action (status change, delete...) with toasts and refresh. */
export function useRunAction() {
  const router = useRouter();
  const [busy, setBusy] = React.useState<string | null>(null);
  const run = React.useCallback(
    async <R,>(key: string, fn: () => Promise<ActionResult<R>>, { refresh = true }: { refresh?: boolean } = {}) => {
      setBusy(key);
      try {
        const res = await callAction(fn);
        if (res.ok) {
          if (res.message) toast.success(res.message);
          if (refresh) router.refresh();
        } else toast.error(res.error);
        return res;
      } finally {
        setBusy(null);
      }
    },
    [router],
  );
  return { run, busy };
}
