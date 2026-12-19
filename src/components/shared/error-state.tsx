"use client";

import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ErrorState({ title = "Something went wrong", message, onRetry }: { title?: string; message?: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-danger/30 bg-danger-soft/40 px-6 py-12 text-center">
      <AlertTriangle className="mb-3 size-5 text-danger" aria-hidden />
      <p className="text-sm font-medium">{title}</p>
      {message && <p className="mt-1 max-w-md text-[13px] text-muted">{message}</p>}
      {onRetry && (
        <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
