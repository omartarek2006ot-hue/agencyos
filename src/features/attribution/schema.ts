import { z } from "zod";

export const ATTRIBUTION_MODELS = ["last_touch", "first_touch", "position_based"] as const;
export type AttributionModel = (typeof ATTRIBUTION_MODELS)[number];
export const MODEL_LABEL: Record<AttributionModel, string> = {
  last_touch: "Last touch", first_touch: "First touch", position_based: "Position based",
};
export const MODEL_HELP: Record<AttributionModel, string> = {
  last_touch: "All credit to the last ad touch before the sale.",
  first_touch: "All credit to the first ad touch in the window.",
  position_based: "First and last touches share most of the credit; the rest is split over the touches in between.",
};

const int = (min: number, max: number, label: string) =>
  z.string().trim().regex(/^\d{1,3}$/, `${label} must be a whole number`)
    .refine((v) => Number(v) >= min && Number(v) <= max, `${label} must be between ${min} and ${max}`);
const pct = (label: string) =>
  z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/, `${label} must be a percentage like 40`)
    .refine((v) => Number(v) <= 100, `${label} cannot exceed 100`);

export const attributionSettingsSchema = z.object({
  clientId: z.string().optional().transform((v) => v || undefined).pipe(z.uuid().optional()),
  model: z.enum(ATTRIBUTION_MODELS),
  clickWindowDays: int(1, 90, "Click window"),
  viewWindowDays: int(0, 30, "View window"),
  positionFirstPct: pct("First touch share"),
  positionLastPct: pct("Last touch share"),
  notes: z.string().trim().max(1000).optional().transform((v) => v || undefined),
}).refine((v) => Number(v.positionFirstPct) + Number(v.positionLastPct) <= 100, {
  path: ["positionLastPct"], message: "First and last shares together cannot exceed 100%",
});
export type AttributionSettingsInput = z.input<typeof attributionSettingsSchema>;
