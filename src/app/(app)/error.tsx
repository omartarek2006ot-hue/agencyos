"use client";

import { ErrorState } from "@/components/shared/error-state";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <ErrorState
      title="This page could not be loaded"
      message={error.digest ? `Reference: ${error.digest}` : "Please try again. If the problem continues, contact your administrator."}
      onRetry={reset}
    />
  );
}
