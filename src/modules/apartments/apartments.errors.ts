import { defineErrors } from "@/core/errors/error.define";
import { StandardErrorSchema } from "@/core/errors/error.schema";

export const apartmentErrors = defineErrors(
  {
    notFound: {
      status: 404 as const,
      code: "APARTMENT_NOT_FOUND" as const,
      description: "Apartment does not exist.",
      message: "Apartment does not exist.",
    },
    userNotFound: {
      status: 404 as const,
      code: "USER_NOT_FOUND" as const,
      description: "User does not exist.",
      message: "User does not exist.",
    },
    locationNotFound: {
      status: 404 as const,
      code: "LOCATION_NOT_FOUND" as const,
      description: "Location does not exist.",
      message: "Location does not exist.",
    },
    maxPhotos: {
      status: 400 as const,
      code: "MAX_PHOTOS_EXCEEDED" as const,
      description: "The per-reservation photo limit would be exceeded.",
      message: (ctx: { limit: number; count: number }) =>
        `This reservation already has ${ctx.count} photos and the limit is ${ctx.limit}. ` +
        "Remove some photos before adding more.",
    },
    photosLocked: {
      status: 409 as const,
      code: "PHOTOS_LOCKED" as const,
      description:
        "The reservation's photos have been approved and can no longer change.",
      message:
        "The host has already approved these photos, so they can no longer be changed.",
    },
    proofWindowClosed: {
      status: 409 as const,
      code: "PROOF_WINDOW_CLOSED" as const,
      description: "The reservation's check-in has passed.",
      message:
        "Photos can only be taken before the reservation's check-in, which has passed.",
    },
    reservationNotFound: {
      status: 404 as const,
      code: "RESERVATION_NOT_FOUND" as const,
      description: "Reservation does not exist.",
      message: "Reservation does not exist.",
    },
    shotNotFound: {
      status: 400 as const,
      code: "APARTMENT_SHOT_NOT_FOUND" as const,
      description: "A named shot does not belong to this apartment.",
      message: (ctx: { apartmentId: string; missing: string[] }) =>
        `${ctx.missing.length} of the named shots do not belong to this apartment.`,
    },
  },
  StandardErrorSchema,
);
