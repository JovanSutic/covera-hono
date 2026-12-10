import { z } from "@hono/zod-openapi";
import { SelectReservationSchema, InsertReservationSchema } from "@/db";
import {
  InspectionSchema,
  ShotWithAssetsSchema,
} from "../inspections/inspections.schema";

// 1. Base Reservation Schema
export const ReservationSchema = SelectReservationSchema.openapi("Reservation");

/**
 * The reservation's photo proofs, in the inspection tree's own shot shape — the
 * host's photo dialog renders whichever of the two it was handed, so this must stay
 * structurally identical to `DetailedInspection.shots`. Reference, not redefinition:
 * a second schema for the same payload is how the two drift.
 */
export const ReservationPhotosSchema = z
  .array(ShotWithAssetsSchema)
  .openapi("ReservationPhotos");

/**
 * D23 (feature 58): the previous stay's photo for each of this stay's shots, in ONE
 * call. Per-shot routes would have been twelve round trips on a phone standing in a
 * hallway.
 *
 * A shot with no counterpart in the previous stay is ABSENT from `photos` rather than
 * present with a null url (D25), so the client's "no reference yet" branch is a
 * length check and not a null check.
 */
export const ReferencePhotoSchema = z
  .object({
    shotId: z.uuid(),
    storageKey: z.string(),
    downloadUrl: z.string(),
  })
  .openapi("ReferencePhoto");

export const ReferencePhotosSchema = z
  .object({ photos: z.array(ReferencePhotoSchema) })
  .openapi("ReferencePhotos");

export const ReservationWithInspectionSchema = SelectReservationSchema.extend({
  inspection: InspectionSchema.nullable().optional(),
}).openapi("ReservationWithInspection");

export const ReservationsListSchema = z
  .array(ReservationWithInspectionSchema)
  .openapi("ReservationsList");

// --- Pagination & Query Schemas ---

export const ReservationQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1).openapi({
      description: "Page number (1-indexed)",
      default: 1,
    }),
    limit: z.coerce.number().int().min(1).max(100).default(20).openapi({
      description: "Number of items per page (max 100)",
      default: 20,
    }),
    sortBy: z
      .enum(["checkInDatetime", "checkOutDatetime", "createdAt"])
      .default("checkInDatetime")
      .openapi({
        description: "Field to sort reservations by",
        default: "checkInDatetime",
      }),
    order: z.enum(["asc", "desc"]).default("desc").openapi({
      description: "Sort direction",
      default: "desc",
    }),
    history: z.coerce.boolean().default(false).openapi({
      description: "Whether to include past reservations (history)",
      default: false,
    }),
  })
  .openapi("ReservationQuery");

export const PaginatedReservationsSchema = z
  .object({
    data: z.array(ReservationWithInspectionSchema),
    pagination: z.object({
      page: z.number().openapi({ example: 1 }),
      limit: z.number().openapi({ example: 20 }),
      totalItems: z.number().openapi({ example: 42 }),
      totalPages: z.number().openapi({ example: 3 }),
    }),
  })
  .openapi("PaginatedReservations");

export type ReservationPhotos = z.infer<typeof ReservationPhotosSchema>;
export type ReservationQuery = z.infer<typeof ReservationQuerySchema>;
export type PaginatedReservations = z.infer<typeof PaginatedReservationsSchema>;
export type ReservationWithInspection = z.infer<
  typeof ReservationWithInspectionSchema
>;

// --- Existing Schemas ---

export const CreateReservationSchema = InsertReservationSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
})
  .extend({
    checkInDatetime: z.coerce.date(),
    checkOutDatetime: z.coerce.date(),
    alternativeCheckInDatetime: z.coerce.date().optional(),
    alternativeCheckOutDatetime: z.coerce.date().optional(),
  })
  .openapi("CreateReservation");

export const UpdateReservationSchema =
  CreateReservationSchema.partial().openapi("UpdateReservation");

/**
 * What an access link may change about a reservation: exactly the one field the
 * inspection guide's submit chain sends when it finishes.
 *
 * It used to allow `status: "COVERED"` as well. Feature 58's D17 removes it: the
 * host's approval is now the ONLY path to COVERED (D12), and a link holder who could
 * still write the status would bypass the lock completely — the lock's whole point is
 * that the person who took the photos is not the person who signs them off.
 *
 * `strictObject`, not `object`: a plain object STRIPS unknown keys, so `safeParse`
 * would succeed on a body carrying `status` and the write would slip through. Strict
 * is what makes the rule enforceable.
 */
export const ProofCompletionSchema = z
  .strictObject({
    hasPhotoProof: z.boolean().optional(),
  })
  .openapi("ProofCompletion");

export const ReservationParamSchema = z.object({
  id: z.uuid().openapi({
    param: {
      name: "id",
      in: "path",
    },
    example: "123e4567-e89b-12d3-a456-426614174000",
  }),
});

export const ApartmentParamSchema = z.object({
  apartmentId: z.uuid().openapi({
    param: {
      name: "apartmentId",
      in: "path",
    },
    example: "123e4567-e89b-12d3-a456-426614174000",
  }),
});

export const DeleteReservationResponseSchema = z
  .object({
    success: z.boolean(),
    id: z.uuid(),
  })
  .openapi("DeleteReservationResponse");
