"use client";

import * as React from "react";
import { AlertDialog as P } from "radix-ui";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { ActionError } from "@/lib/call-action";
import { Button } from "./button";

/** Confirmation dialog for destructive or irreversible actions. */
export function ConfirmDialog({
  trigger,
  title,
  description,
  confirmLabel = "Confirm",
  tone = "danger",
  onConfirm,
  open,
  onOpenChange,
}: {
  trigger?: React.ReactNode;
  title: string;
  description: React.ReactNode;
  confirmLabel?: string;
  tone?: "danger" | "primary";
  onConfirm: () => Promise<void> | void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [pending, setPending] = React.useState(false);
  const [internalOpen, setInternalOpen] = React.useState(false);
  const isOpen = open ?? internalOpen;
  const setOpen = onOpenChange ?? setInternalOpen;
  return (
    <P.Root open={isOpen} onOpenChange={setOpen}>
      {trigger && <P.Trigger asChild>{trigger}</P.Trigger>}
      <P.Portal>
        <P.Overlay className="fixed inset-0 z-50 bg-black/70" />
        <P.Content
          className={cn(
            "fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border-strong bg-surface p-5 shadow-2xl shadow-black/50",
          )}
        >
          <P.Title className="text-base font-semibold">{title}</P.Title>
          <P.Description className="mt-2 text-sm text-muted">{description}</P.Description>
          <div className="mt-5 flex justify-end gap-2">
            <P.Cancel asChild>
              <Button variant="secondary" disabled={pending}>Cancel</Button>
            </P.Cancel>
            <Button
              variant={tone}
              loading={pending}
              onClick={async () => {
                setPending(true);
                try {
                  await onConfirm();
                  setOpen(false);
                } catch (err) {
                  if (err instanceof ActionError) {
                    // A deliberate refusal: show why, and close (retrying will not help).
                    toast.error(err.message);
                    setOpen(false);
                  } else {
                    console.error(err);
                    toast.error("Something went wrong. Please try again.");
                  }
                } finally {
                  setPending(false);
                }
              }}
            >
              {confirmLabel}
            </Button>
          </div>
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
