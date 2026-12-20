export const NOTIFICATION_KINDS = [
  "task_assigned", "task_due", "approval_requested", "approval_decided", "invoice_overdue", "payment_received", "financial_alert", "integration",
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export const NOTIFICATION_LABEL: Record<NotificationKind, { label: string; description: string }> = {
  task_assigned: { label: "Task assigned to me", description: "Someone else assigns you a task." },
  task_due: { label: "Task due or overdue", description: "One of your open tasks is due today or overdue." },
  approval_requested: { label: "Approval requested", description: "Work is waiting for your review." },
  approval_decided: { label: "Approval decision", description: "A reviewer approved or asked for changes on something you submitted." },
  invoice_overdue: { label: "Invoice overdue", description: "A client invoice passes its due date." },
  payment_received: { label: "Payment received", description: "A client payment is recorded against an invoice." },
  financial_alert: { label: "Financial alerts", description: "A new budget, profit or data-quality alert opens." },
  integration: { label: "Integration problems", description: "An ad platform sync fails or its access is about to expire." },
};

export type NotificationItem = { id: string; kind: NotificationKind; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string };
