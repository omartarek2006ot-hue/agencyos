"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Check, RefreshCw, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { ServerError, useActionSubmit, useRunAction } from "@/components/shared/action-form";
import { acknowledgeAlert, recheckAlerts, saveAlertRule, saveAlertWebhook, sendTestAlert } from "./actions";
import { RULE_META, SEVERITIES, ruleSchema, webhookSchema, type AlertKind, type RuleInput, type Severity, type WebhookInput } from "./schema";

export function AcknowledgeButton({ id }: { id: string }) {
  const { run, busy } = useRunAction();
  return (
    <Button size="sm" variant="secondary" loading={busy === "ack"} onClick={() => run("ack", () => acknowledgeAlert(id))}>
      <Check /> Acknowledge
    </Button>
  );
}

export function RecheckButton() {
  const { run, busy } = useRunAction();
  return <Button variant="secondary" loading={busy === "check"} onClick={() => run("check", () => recheckAlerts())}><RefreshCw /> Check now</Button>;
}

export function RuleRow({ kind, enabled, threshold, minAmount, currency, canEdit }: {
  kind: AlertKind; enabled: boolean; threshold: string; minAmount: string; currency: string; canEdit: boolean;
}) {
  const meta = RULE_META[kind];
  const defaults = { kind, enabled, threshold: String(Number(threshold)), minAmount: String(Number(minAmount)) };
  const form = useForm<RuleInput>({ resolver: zodResolver(ruleSchema), defaultValues: defaults });
  const { submit, serverError } = useActionSubmit(form, saveAlertRule, () => form.reset(form.getValues()));
  const e = form.formState.errors;
  const id = `rule-${kind}`;
  return (
    <form onSubmit={submit} noValidate className="grid gap-3 border-b border-border px-4 py-3 last:border-0 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-start">
      <div>
        <label className="flex items-center gap-2 text-[13px] font-medium">
          <input type="checkbox" className="size-4 accent-[var(--color-gold)]" disabled={!canEdit} {...form.register("enabled")} />
          {meta.label}
        </label>
        <p className="mt-0.5 pl-6 text-[12px] text-muted">{meta.description}</p>
        <ServerError message={serverError} className="mt-1" />
      </div>
      {meta.threshold ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-t`} className="text-[12px] text-muted">{meta.threshold.label} ({meta.threshold.unit})</Label>
          <Input id={`${id}-t`} inputMode="decimal" disabled={!canEdit} aria-invalid={!!e.threshold} className="h-8" {...form.register("threshold")} />
          {e.threshold && <p className="text-[12px] text-danger">{e.threshold.message}</p>}
        </div>
      ) : <div className="text-[12px] text-subtle md:pt-6">No threshold</div>}
      {meta.min ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-m`} className="text-[12px] text-muted">{meta.min.label} ({currency})</Label>
          <Input id={`${id}-m`} inputMode="decimal" disabled={!canEdit} aria-invalid={!!e.minAmount} className="h-8" {...form.register("minAmount")} />
          {e.minAmount && <p className="text-[12px] text-danger">{e.minAmount.message}</p>}
        </div>
      ) : <div />}
      {canEdit && (
        <div className="md:pt-5">
          <Button type="submit" size="sm" variant="secondary" disabled={!form.formState.isDirty} loading={form.formState.isSubmitting}>Save</Button>
        </div>
      )}
    </form>
  );
}

export function WebhookForm({ host, enabled, minSeverity, ready }: { host: string | null; enabled: boolean; minSeverity: Severity; ready: boolean }) {
  const form = useForm<WebhookInput>({ resolver: zodResolver(webhookSchema), defaultValues: { url: "", enabled, minSeverity } });
  const { submit, serverError } = useActionSubmit(form, (v) => saveAlertWebhook(v), () => form.reset({ ...form.getValues(), url: "" }));
  const { run, busy } = useRunAction();
  const e = form.formState.errors;
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <ServerError message={serverError} />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="webhook-url">Webhook URL {host ? <span className="font-normal text-muted">(current: {host}; leave empty to keep it)</span> : null}</Label>
        <Input id="webhook-url" type="url" placeholder="https://hooks.slack.com/services/…" autoComplete="off" disabled={!ready} aria-invalid={!!e.url} {...form.register("url")} />
        <p className="text-[12px] text-subtle">Stored encrypted on the server and never shown again. Messages are Slack-compatible JSON ({`{ "text": … }`}).</p>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" className="size-4 accent-[var(--color-gold)]" disabled={!ready} {...form.register("enabled")} /> Send new alerts
        </label>
        <div className="flex flex-col gap-1">
          <Label htmlFor="webhook-sev" className="text-[12px] text-muted">Minimum severity</Label>
          <NativeSelect id="webhook-sev" className="h-8 w-36" disabled={!ready} {...form.register("minSeverity")}>
            {SEVERITIES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
          </NativeSelect>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={!ready} loading={form.formState.isSubmitting}>Save delivery</Button>
        {host && (
          <>
            <Button type="button" size="sm" variant="secondary" loading={busy === "test"} onClick={() => run("test", () => sendTestAlert())}><Send /> Send test</Button>
            <Button type="button" size="sm" variant="ghost" loading={busy === "remove"}
              onClick={() => run("remove", () => saveAlertWebhook({ enabled: false, minSeverity: form.getValues("minSeverity"), removeUrl: true }))}>Remove webhook</Button>
          </>
        )}
      </div>
    </form>
  );
}
