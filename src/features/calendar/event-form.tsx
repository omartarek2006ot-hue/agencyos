"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CalendarDays, Clock, FolderKanban, MapPin, Pencil, Plus, Save, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Avatar } from "@/components/ui/misc";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { ServerError, useActionSubmit, useRunAction } from "@/components/shared/action-form";
import { formatInTz, isoDateInTz, timeInTz } from "@/lib/tz";
import { EVENT_TYPES, EVENT_TYPE_LABELS, eventSchema, type EventInput } from "./schema";
import { deleteEvent, saveEvent } from "./actions";
import type { CalendarEvent } from "./queries";

export type EventFormOptions = {
  clients: { id: string; name: string }[];
  projects: { id: string; name: string; client_id: string }[];
  members: { id: string; name: string }[];
};

type Defaults = Partial<Pick<EventInput, "date" | "startTime" | "projectId" | "clientId" | "type">>;

export function NewEventButton({
  options, timeZone, defaults, label = "New event", variant = "primary",
}: {
  options: EventFormOptions;
  timeZone: string;
  defaults?: Defaults;
  label?: string;
  variant?: "primary" | "secondary";
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)}><Plus /> {label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {open && <EventForm options={options} timeZone={timeZone} defaults={defaults} onDone={() => setOpen(false)} />}
      </Dialog>
    </>
  );
}

function toInput(e: CalendarEvent, tz: string): EventInput {
  const date = isoDateInTz(e.starts_at, tz);
  const endDate = e.ends_at ? isoDateInTz(e.ends_at, tz) : "";
  return {
    title: e.title,
    type: e.type,
    allDay: e.all_day,
    date,
    endDate: e.all_day && endDate > date ? endDate : "",
    startTime: e.all_day ? "" : timeInTz(e.starts_at, tz),
    endTime: e.all_day || !e.ends_at ? "" : timeInTz(e.ends_at, tz),
    location: e.location ?? "",
    clientId: e.client?.id ?? "",
    projectId: e.project?.id ?? "",
    attendeeIds: e.attendees.map((a) => a.user_id),
    description: e.description ?? "",
  };
}

function EventForm({
  event, options, timeZone, defaults, onDone,
}: {
  event?: CalendarEvent;
  options: EventFormOptions;
  timeZone: string;
  defaults?: Defaults;
  onDone: () => void;
}) {
  const projects = React.useMemo(() => {
    const list = [...options.projects];
    if (event?.project && !list.some((p) => p.id === event.project!.id)) list.unshift({ id: event.project.id, name: event.project.name, client_id: event.client?.id ?? "" });
    return list;
  }, [options.projects, event]);
  const clients = React.useMemo(() => {
    const list = [...options.clients];
    if (event?.client && !list.some((c) => c.id === event.client!.id)) list.unshift(event.client);
    return list;
  }, [options.clients, event]);
  const members = React.useMemo(() => {
    const list = [...options.members];
    for (const a of event?.attendees ?? []) {
      if (!list.some((m) => m.id === a.user_id)) list.push({ id: a.user_id, name: `${a.profile?.full_name || "Former member"} (inactive)` });
    }
    return list;
  }, [options.members, event]);

  const form = useForm<EventInput>({
    resolver: zodResolver(eventSchema) as never,
    defaultValues: event ? toInput(event, timeZone) : {
      title: "",
      type: defaults?.type ?? "meeting",
      allDay: false,
      date: defaults?.date ?? isoDateInTz(new Date(), timeZone),
      endDate: "",
      startTime: defaults?.startTime ?? "10:00",
      endTime: "",
      location: "",
      clientId: defaults?.clientId ?? "",
      projectId: defaults?.projectId ?? "",
      attendeeIds: [],
      description: "",
    },
  });
  const router = useRouter();
  const { submit, serverError } = useActionSubmit(
    form,
    (v) => saveEvent(event?.id ?? null, v),
    (data) => {
      onDone();
      // After creating, jump to the day of the new event if it is elsewhere.
      if (!event) router.push(`/calendar?view=day&date=${data.date}`);
    },
  );
  const e = form.formState.errors;
  const allDay = useWatch({ control: form.control, name: "allDay" });
  const projectId = useWatch({ control: form.control, name: "projectId" });
  const attendeeIds = useWatch({ control: form.control, name: "attendeeIds" }) ?? [];
  const project = projects.find((p) => p.id === projectId);
  React.useEffect(() => {
    if (project) form.setValue("clientId", project.client_id);
  }, [project, form]);

  const toggleAttendee = (id: string) => {
    const next = attendeeIds.includes(id) ? attendeeIds.filter((x) => x !== id) : [...attendeeIds, id];
    form.setValue("attendeeIds", next, { shouldDirty: true });
  };

  return (
    <DialogContent className="max-w-xl">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{event ? "Edit event" : "New event"}</DialogTitle>
          <DialogDescription>Times are in the organization&apos;s time zone ({timeZone}).</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="ev-title" label="Title" error={e.title?.message} required className="sm:col-span-2">
            <Input autoFocus maxLength={200} {...form.register("title")} />
          </FormField>
          <FormField id="ev-type" label="Type" error={e.type?.message} required>
            <NativeSelect {...form.register("type")}>
              {EVENT_TYPES.map((t) => <option key={t} value={t}>{EVENT_TYPE_LABELS[t]}</option>)}
            </NativeSelect>
          </FormField>
          <div className="flex items-end pb-2">
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" className="size-4 accent-gold" {...form.register("allDay")} /> All-day
            </label>
          </div>
          <FormField id="ev-date" label={allDay ? "Start date" : "Date"} error={e.date?.message} required>
            <Input type="date" {...form.register("date")} />
          </FormField>
          {allDay ? (
            <FormField id="ev-end-date" label="End date" error={e.endDate?.message} hint="Optional, for multi-day events">
              <Input type="date" {...form.register("endDate")} />
            </FormField>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <FormField id="ev-start" label="Starts" error={e.startTime?.message} required>
                <Input type="time" {...form.register("startTime")} />
              </FormField>
              <FormField id="ev-end" label="Ends" error={e.endTime?.message}>
                <Input type="time" {...form.register("endTime")} />
              </FormField>
            </div>
          )}
          <FormField id="ev-location" label="Location" error={e.location?.message} className="sm:col-span-2">
            <Input maxLength={200} placeholder="Studio, client office or video link" {...form.register("location")} />
          </FormField>
          <FormField id="ev-project" label="Project or campaign" error={e.projectId?.message}>
            <NativeSelect {...form.register("projectId")}>
              <option value="">None</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="ev-client" label="Client" error={e.clientId?.message} hint={projectId ? "Set from the project" : undefined}>
            <NativeSelect disabled={!!projectId} {...form.register("clientId")}>
              <option value="">None</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </FormField>
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-[13px] font-medium">Attendees</legend>
            {members.length === 0 ? (
              <p className="text-xs text-subtle">No team members to invite.</p>
            ) : (
              <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border border-border p-2 sm:grid-cols-2">
                {members.map((m) => (
                  <label key={m.id} className="flex items-center gap-2 rounded px-1.5 py-1 text-[13px] hover:bg-surface-2">
                    <input type="checkbox" className="size-4 accent-gold" checked={attendeeIds.includes(m.id)} onChange={() => toggleAttendee(m.id)} />
                    <span className="truncate">{m.name}</span>
                  </label>
                ))}
              </div>
            )}
            {e.attendeeIds?.message && <p className="mt-1 text-xs text-danger">{e.attendeeIds.message}</p>}
          </fieldset>
          <FormField id="ev-desc" label="Notes" error={e.description?.message} className="sm:col-span-2">
            <Textarea rows={3} {...form.register("description")} />
          </FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}>{event ? <><Save /> Save changes</> : <><Plus /> Add event</>}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

/** Event details, opened from the calendar via ?event=<id>; closing removes the parameter. */
export function EventDialog({
  event, closeHref, canWrite, options, timeZone,
}: {
  event: CalendarEvent | null;
  closeHref: string;
  canWrite: boolean;
  options: EventFormOptions;
  timeZone: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);
  const { run, busy } = useRunAction();
  const close = React.useCallback(() => {
    setEditing(false);
    router.replace(closeHref, { scroll: false });
  }, [router, closeHref]);
  if (!event) return null;

  const day = formatInTz(event.starts_at, timeZone, "date");
  const when = event.all_day
    ? event.ends_at && isoDateInTz(event.ends_at, timeZone) > isoDateInTz(event.starts_at, timeZone)
      ? `${day} – ${formatInTz(event.ends_at, timeZone, "date")} · All day`
      : `${day} · All day`
    : `${formatInTz(event.starts_at, timeZone, "weekdayTime")}${event.ends_at ? `–${timeInTz(event.ends_at, timeZone)}` : ""} · ${day}`;

  return (
    <>
      <Dialog open onOpenChange={(o) => { if (!o) close(); }}>
        {editing ? (
          <EventForm event={event} options={options} timeZone={timeZone} onDone={() => setEditing(false)} />
        ) : (
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <Badge tone="neutral" className="mb-1 w-fit">{EVENT_TYPE_LABELS[event.type]}</Badge>
              <DialogTitle>{event.title}</DialogTitle>
              <DialogDescription className="flex items-center gap-1.5"><Clock className="size-3.5" aria-hidden /> {when}</DialogDescription>
            </DialogHeader>
            <DialogBody className="flex flex-col gap-3 text-[13px]">
              {event.location && <Line icon={MapPin}>{event.location}</Line>}
              {(event.project || event.client) && (
                <Line icon={FolderKanban}>
                  {event.project ? <Link href={`/projects/${event.project.id}`} className="hover:text-gold">{event.project.name}</Link> : null}
                  {event.project && event.client ? " · " : null}
                  {event.client ? <Link href={`/clients/${event.client.id}`} className="hover:text-gold">{event.client.name}</Link> : null}
                </Line>
              )}
              <Line icon={Users}>
                {event.attendees.length === 0 ? <span className="text-subtle">No attendees</span> : (
                  <span className="flex flex-wrap gap-2">
                    {event.attendees.map((a) => (
                      <Link key={a.user_id} href={`/team/${a.user_id}`} className="inline-flex items-center gap-1.5 hover:text-gold">
                        <Avatar name={a.profile?.full_name} src={a.profile?.avatar_url} size={20} /> {a.profile?.full_name || "Former member"}
                      </Link>
                    ))}
                  </span>
                )}
              </Line>
              {event.description && <p className="whitespace-pre-line rounded-md bg-surface-2 p-3 text-muted">{event.description}</p>}
              <Line icon={CalendarDays}><span className="text-xs text-subtle">Added by {event.creator?.full_name || "a former member"}</span></Line>
            </DialogBody>
            <DialogFooter>
              {canWrite && (
                <>
                  <Button variant="ghost" className="mr-auto text-danger hover:text-danger" onClick={() => setConfirm(true)} loading={busy === "delete"}><Trash2 /> Delete</Button>
                  <Button variant="secondary" onClick={() => setEditing(true)}><Pencil /> Edit</Button>
                </>
              )}
              <Button variant={canWrite ? "primary" : "secondary"} onClick={close}>Close</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete “${event.title}”?`}
        description="The event is removed from everyone's calendar."
        confirmLabel="Delete event"
        onConfirm={async () => {
          const res = await run("delete", () => deleteEvent(event.id), { refresh: false });
          if (res.ok) close();
        }}
      />
    </>
  );
}

function Line({ icon: Icon, children }: { icon: React.ElementType; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-subtle" aria-hidden />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}
