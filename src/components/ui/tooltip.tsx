"use client";

import * as React from "react";
import { Tooltip as P } from "radix-ui";

export function TooltipProvider({ children }: { children: React.ReactNode }) {
  return <P.Provider delayDuration={250}>{children}</P.Provider>;
}

export function Tooltip({ content, children, side = "top" }: { content: React.ReactNode; children: React.ReactNode; side?: "top" | "right" | "bottom" | "left" }) {
  return (
    <P.Root>
      <P.Trigger asChild>{children}</P.Trigger>
      <P.Portal>
        <P.Content
          side={side}
          sideOffset={6}
          className="z-50 max-w-xs rounded-md border border-border-strong bg-surface-3 px-2 py-1 text-xs text-foreground shadow-lg"
        >
          {content}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
