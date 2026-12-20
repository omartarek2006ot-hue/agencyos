"use client";

import * as React from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { ServerError, useActionSubmit, useRunAction } from "@/components/shared/action-form";
import { resetClientAttribution, saveAttributionSettings } from "./actions";
import { ATTRIBUTION_MODELS, MODEL_HELP, MODEL_LABEL, attributionSettingsSchema, type AttributionSettingsInput } from "./schema";

export function AttributionSettingsButton({
  clientId, clientName, initial, inherited,
}: {
  clientId?: string; clientName?: string; initial: AttributionSettingsInput; inherited: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const { run, busy } = useRunAction();
  const form = useForm<AttributionSettingsInput>({ resolver: zodResolver(attributionSettingsSchema), defaultValues: { ...initial, clientId } });
  const { submit, serverError } = useActionSubmit(form, saveAttributionSettings, () => setOpen(false));
  const e = form.formState.errors;
  const model = useWatch({ control: form.control, name: "model" });
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => { form.reset({ ...initial, clientId }); setOpen(true); }}>
        <Settings2 /> {clientName ? `Settings for ${clientName}` : "Default settings"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{clientName ? `Attribution for ${clientName}` : "Default attribution settings"}</DialogTitle>
            <DialogDescription>
              {clientName
                ? inherited ? "This client follows the default settings. Saving here gives it its own." : "This client has its own settings."
                : "Used for every client without its own settings."}
              {" "}Changing settings recalculates the report; recorded sales and platform figures never change.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} noValidate>
            <DialogBody className="grid grid-cols-2 gap-3">
              <ServerError message={serverError} className="col-span-2" />
              <FormField id="attr-model" label="Model" error={e.model?.message} hint={MODEL_HELP[model]} className="col-span-2" required>
                <NativeSelect {...form.register("model")}>
                  {ATTRIBUTION_MODELS.map((m) => <option key={m} value={m}>{MODEL_LABEL[m]}</option>)}
                </NativeSelect>
              </FormField>
              <FormField id="attr-click" label="Click window (days)" error={e.clickWindowDays?.message} hint="1–90" required>
                <Input inputMode="numeric" {...form.register("clickWindowDays")} />
              </FormField>
              <FormField id="attr-view" label="View window (days)" error={e.viewWindowDays?.message} hint="0 ignores views" required>
                <Input inputMode="numeric" {...form.register("viewWindowDays")} />
              </FormField>
              {model === "position_based" && (
                <>
                  <FormField id="attr-first" label="First touch share %" error={e.positionFirstPct?.message} required>
                    <Input inputMode="decimal" {...form.register("positionFirstPct")} />
                  </FormField>
                  <FormField id="attr-last" label="Last touch share %" error={e.positionLastPct?.message} required>
                    <Input inputMode="decimal" {...form.register("positionLastPct")} />
                  </FormField>
                </>
              )}
              <FormField id="attr-notes" label="Notes" error={e.notes?.message} className="col-span-2">
                <Textarea rows={2} {...form.register("notes")} />
              </FormField>
            </DialogBody>
            <DialogFooter>
              {clientId && !inherited && (
                <Button type="button" variant="ghost" className="mr-auto" loading={busy === "reset"}
                  onClick={async () => { const r = await run("reset", () => resetClientAttribution(clientId)); if (r.ok) setOpen(false); }}>
                  Use default
                </Button>
              )}
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="submit" loading={form.formState.isSubmitting}>Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
