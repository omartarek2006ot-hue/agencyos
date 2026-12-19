import { cn } from "@/lib/utils";

export function FormMessage({ tone = "error", children, className }: { tone?: "error" | "info"; children?: React.ReactNode; className?: string }) {
  if (!children) return null;
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "rounded-md border px-3 py-2 text-[13px]",
        tone === "error" ? "border-danger/30 bg-danger-soft text-danger" : "border-gold/30 bg-gold-soft text-gold",
        className,
      )}
    >
      {children}
    </p>
  );
}
