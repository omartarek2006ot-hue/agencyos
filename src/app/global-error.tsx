"use client";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ background: "#0c0c0d", color: "#f2f0eb", fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh" }}>
        <div style={{ textAlign: "center" }}>
          <h1 style={{ fontSize: 18 }}>AgencyOS hit an unexpected error</h1>
          <button onClick={reset} style={{ marginTop: 16, padding: "8px 16px", background: "#c6a664", border: 0, borderRadius: 6 }}>
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
