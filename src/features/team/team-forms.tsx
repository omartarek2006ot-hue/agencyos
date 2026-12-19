"use client";

import * as React from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CalendarClock, Pencil, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import {
  Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { ServerError, useActionSubmit } from "@/components/shared/action-form";
import { humanize } from "@/lib/utils";
import { EMPLOYMENT_TYPES } from "@/features/settings/schema";
import {
  AVAILABILITY, AVAILABILITY_LABELS, availabilitySchema, memberProfileSchema,
  type AvailabilityInput, type MemberProfileInput,
} from "./schema";
import { setAvailability, updateMemberProfile } from "./actions";

type MemberFields = {
  user_id: string;
  name: string;
  job_title: string | null;
  department: string | null;
  employment_type: string;
  weekly_capacity_hours: number;
  availability: string;
  availability_note: string | null;
  available_from: string | null;
};

export function AvailabilityButton({ member, self }: { member: MemberFields; self: boolean }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="secondary" size="sm"><CalendarClock /> {self ? "Set my availability" : "Set availability"}</Button>
      </DialogTrigger>
      {open && <AvailabilityForm member={member} self={self} onDone={() => setOpen(false)} />}
    </Dialog>
  );
}

function AvailabilityForm({ member, self, onDone }: { member: MemberFields; self: boolean; onDone: () => void }) {
  const form = useForm<AvailabilityInput>({
    resolver: zodResolver(availabilitySchema) as never,
    defaultValues: {
      availability: member.availability as AvailabilityInput["availability"],
      availabilityNote: member.availability_note ?? "",
      availableFrom: member.available_from ?? "",
    },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => setAvailability(member.user_id, v), onDone);
  const status = useWatch({ control: form.control, name: "availability" });
  const e = form.formState.errors;
  return (
    <DialogContent className="max-w-md">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>{self ? "Your availability" : `Availability — ${member.name}`}</DialogTitle>
          <DialogDescription>Shown on the team directory and used when assigning work.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4">
          <FormField id="av-status" label="Status" error={e.availability?.message} required>
            <NativeSelect {...form.register("availability")}>
              {AVAILABILITY.map((a) => <option key={a} value={a}>{AVAILABILITY_LABELS[a]}</option>)}
            </NativeSelect>
          </FormField>
          {status !== "available" && (
            <FormField id="av-from" label={status === "busy" ? "Free again from" : "Back on"} error={e.availableFrom?.message} hint="Optional">
              <Input type="date" {...form.register("availableFrom")} />
            </FormField>
          )}
          <FormField id="av-note" label="Note" error={e.availabilityNote?.message} hint="Optional, up to 200 characters">
            <Input maxLength={200} placeholder="e.g. On a shoot in Alexandria until Thursday" {...form.register("availabilityNote")} />
          </FormField>
          <ServerError message={serverError} />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Save /> Save</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function EditMemberButton({ member }: { member: MemberFields }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="secondary" size="sm"><Pencil /> Edit profile</Button>
      </DialogTrigger>
      {open && <MemberForm member={member} onDone={() => setOpen(false)} />}
    </Dialog>
  );
}

function MemberForm({ member, onDone }: { member: MemberFields; onDone: () => void }) {
  const form = useForm<MemberProfileInput>({
    resolver: zodResolver(memberProfileSchema) as never,
    defaultValues: {
      jobTitle: member.job_title ?? "",
      department: member.department ?? "",
      employmentType: member.employment_type as MemberProfileInput["employmentType"],
      weeklyCapacityHours: String(member.weekly_capacity_hours),
    },
  });
  const { submit, serverError } = useActionSubmit(form, (v) => updateMemberProfile(member.user_id, v), onDone);
  const e = form.formState.errors;
  return (
    <DialogContent className="max-w-lg">
      <form onSubmit={submit} noValidate className="flex min-h-0 flex-col">
        <DialogHeader>
          <DialogTitle>Edit {member.name}</DialogTitle>
          <DialogDescription>Role and account access are managed in Users &amp; Permissions.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          <FormField id="mf-title" label="Job title" error={e.jobTitle?.message}>
            <Input autoFocus {...form.register("jobTitle")} />
          </FormField>
          <FormField id="mf-dept" label="Department" error={e.department?.message}>
            <Input {...form.register("department")} />
          </FormField>
          <FormField id="mf-type" label="Employment type" error={e.employmentType?.message} required>
            <NativeSelect {...form.register("employmentType")}>
              {EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{humanize(t)}</option>)}
            </NativeSelect>
          </FormField>
          <FormField id="mf-cap" label="Weekly capacity (hours)" error={e.weeklyCapacityHours?.message} required>
            <Input inputMode="decimal" {...form.register("weeklyCapacityHours")} />
          </FormField>
          <ServerError message={serverError} className="sm:col-span-2" />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onDone}>Cancel</Button>
          <Button type="submit" loading={form.formState.isSubmitting}><Save /> Save changes</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
