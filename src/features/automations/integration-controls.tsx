"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { History, Link2, Link2Off, PlugZap, RefreshCw, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { ServerError, useActionSubmit, useRunAction } from "@/components/shared/action-form";
import { ActionError } from "@/lib/call-action";
import {
  disconnectConnection, mapCampaign, refreshConnectionAccounts, setAccountClient, setAccountSelected, syncAccountCampaigns,
  syncAccountPerformance, syncAccountRecent, unmapCampaign,
} from "./actions";
import { syncRangeSchema, SYNC_RANGE_MAX_DAYS, type SyncRangeInput } from "./schema";

// --- Connections ---------------------------------------------------------------

export function ConnectionActions({ id, platform, status, label }: { id: string; platform: string; status: string; label: string }) {
  const { run, busy } = useRunAction();
  const [confirm, setConfirm] = React.useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "connected" && (
        <Button size="sm" variant="secondary" loading={busy === "refresh"} onClick={() => run("refresh", () => refreshConnectionAccounts(id))}>
          <RefreshCw /> Refresh accounts
        </Button>
      )}
      {status !== "connected" && (
        // A plain link: the OAuth flow is a full-page redirect to the platform.
        <Button size="sm" asChild>
          <a href={`/api/integrations/${platform}/connect`}><PlugZap /> Reconnect</a>
        </Button>
      )}
      {status !== "disconnected" && (
        <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}><Unplug /> Disconnect</Button>
      )}
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={`Disconnect ${label}?`}
        description="The stored access token is deleted and its accounts stop syncing. Data already imported, accounts and campaign mappings are kept, so reconnecting picks up where it left off."
        confirmLabel="Disconnect"
        onConfirm={async () => {
          const res = await run("disconnect", () => disconnectConnection(id));
          if (!res.ok) throw new ActionError(res.error);
        }} />
    </div>
  );
}

// --- Account selection -----------------------------------------------------------

export function AccountSelectToggle({ id, selected, name }: { id: string; selected: boolean; name: string }) {
  const { run, busy } = useRunAction();
  // Optimistic: show the new state at once, fall back to the server's value if the change is refused.
  const [value, setValue] = React.useState(selected);
  const [prev, setPrev] = React.useState(selected);
  if (selected !== prev) { setPrev(selected); setValue(selected); }
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-[13px]">
      <input type="checkbox" className="size-4 accent-[var(--color-gold)]" checked={value} disabled={busy !== null}
        aria-label={`Sync ${name}`}
        onChange={async (e) => {
          const next = e.target.checked;
          setValue(next);
          const res = await run("toggle", () => setAccountSelected(id, next));
          if (!res.ok) setValue(selected);
        }} />
      <span className={value ? "text-foreground" : "text-muted"}>{value ? "Syncing" : "Off"}</span>
    </label>
  );
}

export function AccountClientSelect({ id, clientId, clients, name }: { id: string; clientId: string | null; clients: { id: string; name: string }[]; name: string }) {
  const { run, busy } = useRunAction();
  return (
    <NativeSelect aria-label={`Client for ${name}`} value={clientId ?? ""} disabled={busy !== null} className="h-8 min-w-40 text-[13px]"
      onChange={(e) => run("client", () => setAccountClient(id, e.target.value || null))}>
      <option value="">Any client</option>
      {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </NativeSelect>
  );
}

// --- Sync controls ------------------------------------------------------------------

export function AccountSyncButtons({ id, name, canSync, defaultRange }: { id: string; name: string; canSync: boolean; defaultRange: SyncRangeInput }) {
  const { run, busy } = useRunAction();
  const [open, setOpen] = React.useState(false);
  if (!canSync) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" loading={busy === "sync"} disabled={busy !== null} onClick={() => run("sync", () => syncAccountRecent(id))}>
        <RefreshCw /> Sync last 7 days
      </Button>
      <Button size="sm" variant="secondary" loading={busy === "campaigns"} disabled={busy !== null} onClick={() => run("campaigns", () => syncAccountCampaigns(id))}>
        Refresh campaigns
      </Button>
      <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => setOpen(true)}><History /> Refresh history…</Button>
      <HistoryDialog open={open} onOpenChange={setOpen} id={id} name={name} defaultRange={defaultRange} />
    </div>
  );
}

function HistoryDialog({ open, onOpenChange, id, name, defaultRange }: { open: boolean; onOpenChange: (o: boolean) => void; id: string; name: string; defaultRange: SyncRangeInput }) {
  const form = useForm<SyncRangeInput>({ resolver: zodResolver(syncRangeSchema), defaultValues: defaultRange });
  const { submit, serverError } = useActionSubmit(form, (v) => syncAccountPerformance(id, v), () => onOpenChange(false));
  const e = form.formState.errors;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Refresh history · {name}</DialogTitle>
          <DialogDescription>
            Re-imports daily results for mapped campaigns. Days that changed on the platform are updated (the previous figures stay in the
            financial audit log); unchanged days are left alone. Up to {SYNC_RANGE_MAX_DAYS} days at a time.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate>
          <DialogBody className="grid grid-cols-2 gap-3">
            <ServerError message={serverError} className="col-span-2" />
            <FormField id="hist-from" label="From" error={e.from?.message} required><Input type="date" {...form.register("from")} /></FormField>
            <FormField id="hist-to" label="To" error={e.to?.message} required><Input type="date" {...form.register("to")} /></FormField>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" loading={form.formState.isSubmitting}>Refresh</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// --- Campaign mapping ---------------------------------------------------------------

export function MappingControl({
  externalId, externalName, mappingId, campaignName, options, canEdit,
}: {
  externalId: string; externalName: string; mappingId: string | null; campaignName: string | null;
  options: { id: string; label: string }[]; canEdit: boolean;
}) {
  const { run, busy } = useRunAction();
  const [choice, setChoice] = React.useState("");
  const [confirm, setConfirm] = React.useState(false);
  if (mappingId) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-[13px] text-foreground"><Link2 className="size-3.5 text-success" aria-hidden />{campaignName}</span>
        {canEdit && (
          <>
            <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}><Link2Off /> Unmap</Button>
            <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={`Unmap “${externalName}”?`}
              description={`Platform results imported through this mapping are removed from “${campaignName}” (they are logged in the financial audit trail and can be imported again by mapping it back).`}
              confirmLabel="Unmap"
              onConfirm={async () => {
                const res = await run("unmap", () => unmapCampaign(mappingId));
                if (!res.ok) throw new ActionError(res.error);
              }} />
          </>
        )}
      </div>
    );
  }
  if (!canEdit) return <span className="text-[13px] text-subtle">Not mapped</span>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <NativeSelect aria-label={`AgencyOS campaign for ${externalName}`} value={choice} onChange={(e) => setChoice(e.target.value)} className="h-8 min-w-48 text-[13px]">
        <option value="">Choose a campaign…</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </NativeSelect>
      <Button size="sm" variant="secondary" disabled={!choice || busy !== null} loading={busy === "map"}
        onClick={() => run("map", () => mapCampaign(externalId, choice)).then((r) => r.ok && setChoice(""))}>
        Map
      </Button>
    </div>
  );
}
