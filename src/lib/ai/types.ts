/** Shared between the server (assistant loop) and the browser (chat UI). */
export type Source = { tool: string; summary: string; href?: string; ok: boolean };
export type TurnStatus = "complete" | "error" | "refused" | "truncated" | "limit";

/** Events streamed to the browser while an answer is produced, one JSON object per line. */
export type TurnEvent =
  | { type: "conversation"; id: string; title: string }
  | { type: "tool"; id: string; tool: string; state: "running" | "done" | "error"; summary?: string; href?: string }
  | { type: "text"; delta: string }
  | { type: "done"; messageId: number; status: TurnStatus; sources: Source[]; unverified: string[]; error?: string }
  | { type: "error"; message: string };

/** What each tool reads, in words, for progress messages. */
export const TOOL_LABEL: Record<string, string> = {
  agency_overview: "agency overview",
  list_clients: "clients",
  list_projects: "projects",
  project_details: "project details",
  list_tasks: "tasks",
  team_workload: "team workload",
  campaign_performance: "campaign financials",
  finance_summary: "financial summary",
  financial_alerts: "financial alerts",
  invoices_summary: "invoices",
  forecast: "forecast",
  ad_integration_status: "ad platform connections",
  content_pipeline: "content pipeline",
};
