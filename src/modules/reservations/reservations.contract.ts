import { createRoute } from "@hono/zod-openapi";
import {
  ApartmentParamSchema,
  CreateReservationSchema,
  DeleteReservationResponseSchema,
  PaginatedReservationsSchema,
  ReservationParamSchema,
  ReservationPhotosSchema,
  ReservationQuerySchema,
  ReservationSchema,
  ReservationWithInspectionSchema,
  ReferencePhotosSchema,
  UpdateReservationSchema,
} from "./reservations.schema";
import { authGuard } from "@/middleware/authGuard";
import { errorResponses, AUTHED, ROLE, APARTMENT_SCOPED, VALIDATION } from "@/core/errors/error.responses";
import { rolesGuard } from "@/middleware/roleGuard";
import { apartmentGuard } from "@/middleware/apartmentGuard";
import { specialAccessGuard } from "@/middleware/specialAccessGuard";
import { AccessIdQuerySchema } from "../special_access/special_access.schema";

const getReservationsByApartmentErrors = errorResponses([
  ...AUTHED,
  ...ROLE,
  ...APARTMENT_SCOPED,
  ...VALIDATION,
]);
const createReservationErrors = errorResponses([
  ...AUTHED,
  ...ROLE,
  ...VALIDATION,
  "APARTMENT_NOT_FOUND",
  "FORBIDDEN_APARTMENT_ACCESS",
  "RESERVATION_OVERLAP",
  "RESERVATION_INVALID_RANGE",
  "RELATED_RECORD_INVALID",
]);
const updateReservationErrors = errorResponses([
  ...AUTHED,
  ...ROLE,
  ...VALIDATION,
  "SPECIAL_ACCESS_INVALID",
  "SPECIAL_ACCESS_SCOPE_MISMATCH",
  "RESERVATION_NOT_FOUND",
  "RESERVATION_OVERLAP",
  "RESERVATION_INVALID_RANGE",
]);
const deleteReservationErrors = errorResponses([
  ...AUTHED,
  ...ROLE,
  ...VALIDATION,
  "RESERVATION_NOT_FOUND",
]);
const getReservationByIdErrors = errorResponses([
  ...AUTHED,
  ...ROLE,
  ...VALIDATION,
  "SPECIAL_ACCESS_INVALID",
  "SPECIAL_ACCESS_SCOPE_MISMATCH",
  "RESERVATION_NOT_FOUND",
  "APARTMENT_NOT_FOUND",
  "FORBIDDEN_APARTMENT_ACCESS",
]);
/**
 * The approve route resolves the reservation and asserts ownership itself, then
 * refuses on the collection or the clock — so it declares no access-link codes
 * (D11: a link holder may not approve).
 */
const approvePhotosErrors = errorResponses([
  ...AUTHED,
  ...ROLE,
  ...VALIDATION,
  "RESERVATION_NOT_FOUND",
  "PHOTOS_INCOMPLETE",
  "APPROVAL_WINDOW_CLOSED",
]);

/**
 * The photo read resolves the reservation, then asserts ownership against the
 * apartment it belongs to — so it declares exactly the same codes as the detail
 * route it sits beside, for the same reasons (`D5` in `reservations.route.ts`).
 */
export const getReservationPhotosRoute = createRoute({
  method: "get",
  path: "/{id}/photos",
  tags: ["Reservations"],
  middleware: [
    specialAccessGuard({
      scope: "inspection_proof",
      bind: { kind: "reservationParam", param: "id" },
      roles: ["admin", "host"],
    }),
  ] as const,
  request: {
    params: ReservationParamSchema,
    query: AccessIdQuerySchema,
  },
  responses: {
    200: {
      description: "The photo proofs submitted for this reservation",
      content: {
        "application/json": {
          schema: ReservationPhotosSchema,
        },
      },
    },
    ...getReservationByIdErrors,
  },
});

/**
 * D23/D27: the previous stay's photo for each of this stay's shots, in one call. The
 * binding is `reservationParam`, not `apartmentParam`: an apartment-bound grant would
 * let a link minted for one stay read another stay's reference photos in the same
 * apartment.
 */
export const getReferencePhotosRoute = createRoute({
  method: "get",
  path: "/{id}/reference-photos",
  tags: ["Reservations"],
  middleware: [
    specialAccessGuard({
      scope: "inspection_proof",
      bind: { kind: "reservationParam", param: "id" },
      roles: ["admin", "host"],
    }),
  ] as const,
  request: {
    params: ReservationParamSchema,
    query: AccessIdQuerySchema,
  },
  responses: {
    200: {
      description: "The previous stay's photo for each shot of this stay",
      content: {
        "application/json": {
          schema: ReferencePhotosSchema,
        },
      },
    },
    ...getReservationByIdErrors,
  },
});

/**
 * D10/D11: the host ends the photo collection. No body — the resource is the whole
 * input. Guarded by `authGuard` + `rolesGuard` and NOT by `specialAccessGuard`, so a
 * photographer holding an access link cannot approve their own work.
 */
export const approvePhotosRoute = createRoute({
  method: "post",
  path: "/{id}/photos/approve",
  tags: ["Reservations"],
  middleware: [authGuard, rolesGuard(["admin", "host"])] as const,
  request: {
    params: ReservationParamSchema,
  },
  responses: {
    200: {
      description: "The reservation, now approved and covered",
      content: {
        "application/json": {
          schema: ReservationSchema,
        },
      },
    },
    ...approvePhotosErrors,
  },
});

export const getReservationsByApartmentRoute = createRoute({
  method: "get",
  path: "/apartment/{apartmentId}",
  tags: ["Reservations"],
  middleware: [
    authGuard,
    rolesGuard(["admin", "host"]),
    apartmentGuard(true),
  ] as const,
  request: {
    params: ApartmentParamSchema,
    query: ReservationQuerySchema,
  },
  responses: {
    200: {
      description: "List all reservations for a specific apartment with pagination and sorting",
      content: {
        "application/json": {
          schema: PaginatedReservationsSchema,
        },
      },
    },
    ...getReservationsByApartmentErrors,
  },
});

export const getReservationByIdRoute = createRoute({
  method: "get",
  path: "/{id}",
  tags: ["Reservations"],
  middleware: [
    specialAccessGuard({
      scope: "inspection_proof",
      bind: { kind: "reservationParam", param: "id" },
      roles: ["admin", "host"],
    }),
  ] as const,
  request: {
    params: ReservationParamSchema,
    query: AccessIdQuerySchema,
  },
  responses: {
    200: {
      description: "A single reservation with its inspection",
      content: {
        "application/json": {
          schema: ReservationWithInspectionSchema,
        },
      },
    },
    ...getReservationByIdErrors,
  },
});

export const createReservationRoute = createRoute({
  method: "post",
  path: "/",
  tags: ["Reservations"],
  middleware: [authGuard, rolesGuard(["host"])] as const,
  request: {
    body: {
      content: {
        "application/json": {
          schema: CreateReservationSchema,
        },
      },
    },
  },
  responses: {
    201: {
      description: "Reservation created successfully",
      content: {
        "application/json": {
          schema: ReservationSchema,
        },
      },
    },
    ...createReservationErrors,
  },
});

export const updateReservationRoute = createRoute({
  method: "patch",
  path: "/{id}",
  tags: ["Reservations"],
  middleware: [
    specialAccessGuard({
      scope: "inspection_proof",
      bind: { kind: "reservationParam", param: "id" },
      roles: ["host"],
    }),
  ] as const,
  request: {
    params: ReservationParamSchema,
    query: AccessIdQuerySchema,
    body: {
      description:
        "The fields to change. A request carrying `?accessId=` may change ONLY " +
        "`hasPhotoProof` and `status` (`COVERED`) — any other field is a `400 " +
        "VALIDATION_ERROR`. The session path is unrestricted.",
      content: {
        "application/json": {
          schema: UpdateReservationSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Reservation updated successfully",
      content: {
        "application/json": {
          schema: ReservationSchema,
        },
      },
    },
    ...updateReservationErrors,
  },
});

export const deleteReservationRoute = createRoute({
  method: "delete",
  path: "/{id}",
  tags: ["Reservations"],
  middleware: [authGuard, rolesGuard(["host"])] as const,
  request: {
    params: ReservationParamSchema,
  },
  responses: {
    200: {
      description: "Reservation deleted successfully",
      content: {
        "application/json": {
          schema: DeleteReservationResponseSchema,
        },
      },
    },
    ...deleteReservationErrors,
  },
});
