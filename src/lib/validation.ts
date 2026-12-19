import { z } from "zod";
import { isValidAmount } from "@/lib/money";

/** Optional text: trims, and turns empty strings into undefined. */
export const optionalText = (max = 2000) =>
  z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));

export const optionalUuid = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined))
  .pipe(z.uuid("Invalid selection").optional());

export const optionalDate = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined))
  .pipe(z.iso.date("Enter a valid date").optional());

/** Money typed by a user, kept as a string (never parsed to float). */
export const optionalAmount = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v.replace(/,/g, "") : undefined))
  .refine((v) => v === undefined || isValidAmount(v), "Enter an amount like 15000 or 15000.50");

export const currencyCode = z.string().regex(/^[A-Z]{3}$/, "Choose a currency");
