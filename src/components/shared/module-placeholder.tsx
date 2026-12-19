import { Hammer } from "lucide-react";
import { PageHeader } from "./page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

/**
 * Shown for modules scheduled in a later build phase. Deliberately explicit:
 * nothing on this page pretends to be working functionality.
 */
export function ModulePlaceholder({
  title,
  eyebrow,
  phase,
  description,
  features,
}: {
  title: string;
  eyebrow: string;
  phase: number;
  description: string;
  features: string[];
}) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={eyebrow} title={title} description={description} actions={<Badge tone="gold">Scheduled · Phase {phase}</Badge>} />
      <Card className="p-6">
        <div className="flex items-start gap-4">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-surface-2">
            <Hammer className="size-4 text-gold" aria-hidden />
          </div>
          <div>
            <p className="text-sm font-medium">This module is planned for Phase {phase}</p>
            <p className="mt-1 text-[13px] text-muted">
              The navigation, permissions and database foundations are in place. The following capabilities will be built in that phase:
            </p>
            <ul className="mt-4 grid gap-x-8 gap-y-1.5 text-[13px] text-foreground/85 sm:grid-cols-2">
              {features.map((f) => (
                <li key={f} className="flex gap-2">
                  <span className="mt-2 size-1 shrink-0 rounded-full bg-gold" aria-hidden />
                  {f}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Card>
    </div>
  );
}
