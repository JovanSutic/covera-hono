import { z } from "@hono/zod-openapi";

import {
  SelectApartmentSchema,
  InsertApartmentSchema,
  SelectLocationSchema,
} from "@/db";

export const ApartmentSchema = SelectApartmentSchema.openapi("Apartment");

export const LocationSchema = SelectLocationSchema.openapi("Location");

export const ApartmentWithLocationSchema = SelectApartmentSchema.extend({
  location: LocationSchema,
}).openapi("ApartmentWithLocation");

export const ApartmentsListSchema = z
  .array(ApartmentWithLocationSchema)
  .openapi("ApartmentsList");

export const ApartmentsWithLocationListSchema = ApartmentsListSchema;

export const CreateApartmentSchema = InsertApartmentSchema.omit({
  id: true,
  createdAt: true,
}).openapi("CreateApartment");

/**
 * D7/D8 (pre-launch prep): `PATCH /apartments/{id}`. There was no apartment update
 * endpoint at all, so once the times above define every reservation's check-in and
 * check-out, a wrong value could only be fixed by hand in the database.
 *
 * Every field is optional — a partial body is the point of PATCH, and it matches
 * `UpdateReservationSchema`'s shape.
 *
 * The time shape is validated here rather than trusted, and it is `HH:MM`: `z.iso.time()`
 * with the default precision also accepts `15:00:00`, which the input never sends. The
 * FE's zod schema mirrors this, but this one wins at runtime.
 */
export const TimeOfDaySchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be HH:MM in 24-hour form")
  .openapi({ example: "15:00" });

export const UpdateApartmentSchema = z
  .object({
    name: z.string().min(1).optional(),
    address: z.string().min(1).optional(),
    externalId: z.string().nullable().optional(),
    currency: z.enum(["EUR", "USD", "GBP", "RSD", "CHF", "CAD", "AUD"]).optional(),
    checkInTime: TimeOfDaySchema.optional(),
    checkOutTime: TimeOfDaySchema.optional(),
  })
  .openapi("UpdateApartment");

export type UpdateApartment = z.infer<typeof UpdateApartmentSchema>;

export const RequestUploadTokensSchema = z.object({
  fileTypes: z
    .array(
      z
        .string()
        .regex(
          /^image\/(jpeg|png|webp|jpg)$/,
          "Only JPEG, PNG, and WebP are allowed",
        ),
    )
    .min(1, "Must request at least one upload token"),
});

export const UploadTokensResponseSchema = z.object({
  tokens: z.array(
    z.object({
      uploadUrl: z.string().url(),
      key: z.string(),
    }),
  ),
});

export const ConfirmUploadPhotoItemSchema = z.object({
  shotId: z.uuid("Invalid shotId UUID"),
  uploadedKey: z.string().min(1, "Storage key cannot be empty"),
});

export const ConfirmUploadBodySchema = z.object({
  reservationId: z.uuid("Invalid reservationId UUID"),
  type: z.enum(["checkin_state", "damage"]).default("checkin_state"),
  photos: z
    .array(ConfirmUploadPhotoItemSchema)
    .min(1, "Must confirm at least one uploaded photo"),
});

export type ConfirmUploadBody = z.infer<typeof ConfirmUploadBodySchema>;

export const ConfirmUploadResponseSchema = z.object({
  success: z.boolean(),
  activeCount: z.number(),
});