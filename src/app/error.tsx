"use client";

import { ErrorState } from "@/components/shared/error-state";

export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-lg items-center px-6">
      <div className="w-full">
        <ErrorState
          title="Something went wrong"
          message={error.digest ? `Reference: ${error.digest}` : "Please try again."}
          onRetry={reset}
        />
      </div>
    </main>
  );
}
