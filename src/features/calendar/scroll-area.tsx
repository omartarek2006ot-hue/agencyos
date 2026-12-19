"use client";

import * as React from "react";

/** Scrollable time grid that opens scrolled to the working day instead of midnight. */
export function TimeScrollArea({ initialTop, className, children }: { initialTop: number; className?: string; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (ref.current) ref.current.scrollTop = initialTop;
  }, [initialTop]);
  return <div ref={ref} className={className}>{children}</div>;
}
