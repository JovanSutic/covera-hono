import { createModuleApp } from "@/core/utils/module-app";
import {
  getReservationsByApartmentRoute,
  getReservationByIdRoute,
  getReservationPhotosRoute,
  getReferencePhotosRoute,
  approvePhotosRoute,
  createReservationRoute,
  updateReservationRoute,
  deleteReservationRoute,
} from "./reservations.contract";
import { reservationsService } from "./reservations.service";
import { reservationErrors } from "./reservations.errors";
import {
  assertApartmentOwnership,
  assertNoOverlappingReservation,
  checkExistence,
} from "@/core/utils/db-validator";
import { ProofCompletionSchema } from "./reservations.schema";
import { BadRequestException } from "@/core/errors/error.exceptions";

const app = createModuleApp();

app.openapi(getReservationsByApartmentRoute, async (c) => {
  const db = c.get("db");
  const { apartmentId } = c.req.valid("param");
  const query = c.req.valid("query");

  await checkExistence(db, "apartments", apartmentId);

  const paginatedReservations = await reservationsService.getByApartmentId(
    db,
    apartmentId,
    query,
  );

  return c.json(paginatedReservations, 200);
});

/**
 * Resolves one reservation and asserts the caller may read it — the shared front half
 * of both reservation-scoped reads. Extracted rather than duplicated because the two
 * routes must fail identically: a divergence here would make the photo read answer 403
 * where the detail route answers 404, and the client cannot tell those apart.
 *
 * D5: ownership is asserted here rather than by apartmentGuard(true), because that
 * guard resolves an unknown id through the apartments table first and would report
 * APARTMENT_NOT_FOUND for a reservation that simply does not exist.
 */
async function resolveOwnedReservation(c: any, id: string) {
  const db = c.get("db");
  const user = c.get("user");

  if (!user) {
    throw reservationErrors.unauthenticated();
  }

  const reservation = await reservationsService.getById(db, id);

  if (!reservation) {
    throw reservationErrors.notFound({ id });
  }

  await assertApartmentOwnership(db, reservation.apartmentId, {
    userId: user.id,
    role: user.role,
    allowAdmin: true,
  });

  return db;
}

// Keep the list route ahead of this one: "/apartment/{apartmentId}" and "/{id}" do not
// conflict (the list has a static first segment), but declaring the static path first
// keeps the reading order matching the contract's order.
app.openapi(getReservationByIdRoute, async (c) => {
  const { id } = c.req.valid("param");

  const db = await resolveOwnedReservation(c, id);

  const withInspection = await reservationsService.getByIdWithInspection(db, id);

  if (!withInspection) {
    throw reservationErrors.notFound({ id });
  }

  return c.json(withInspection, 200);
});

app.openapi(getReservationPhotosRoute, async (c) => {
  const { id } = c.req.valid("param");

  const db = await resolveOwnedReservation(c, id);

  const photos = await reservationsService.getProofPhotos(db, id);

  return c.json(photos, 200);
});

app.openapi(getReferencePhotosRoute, async (c) => {
  const { id } = c.req.valid("param");
  const s3 = c.get("s3");
  const bucketName = c.get("r2BucketName");

  const db = await resolveOwnedReservation(c, id);

  const references = await reservationsService.getReferencePhotos(
    db,
    s3,
    bucketName,
    id,
  );

  return c.json(references, 200);
});

app.openapi(approvePhotosRoute, async (c) => {
  const { id } = c.req.valid("param");

  // The same shared front half both reservation-scoped reads use: it asserts
  // ownership and answers RESERVATION_NOT_FOUND before anything is written.
  const db = await resolveOwnedReservation(c, id);

  const approved = await reservationsService.approvePhotos(db, id);

  if (!approved) {
    throw reservationErrors.notFound({ id });
  }

  return c.json(approved, 200);
});

app.openapi(createReservationRoute, async (c) => {
  const db = c.get("db");
  const body = c.req.valid("json");
  const user = c.get("user");

  if (!user) {
    throw reservationErrors.unauthenticated();
  }

  await assertApartmentOwnership(db, body.apartmentId, {
    userId: user.id,
    role: user.role,
    allowAdmin: true,
  });

  await assertNoOverlappingReservation(db, {
    apartmentId: body.apartmentId,
    checkInDatetime: body.checkInDatetime,
    checkOutDatetime: body.checkOutDatetime,
    alternativeCheckInDatetime: body.alternativeCheckInDatetime,
    alternativeCheckOutDatetime: body.alternativeCheckOutDatetime,
  });

  const newReservation = await reservationsService.create(db, body);

  return c.json(newReservation, 201);
});

app.openapi(updateReservationRoute, async (c) => {
  const db = c.get("db");
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");

  // A token request is narrowed to the two fields the guide's submit chain sends.
  // The query is read here rather than through `c.req.valid`, because it is the
  // GUARD's transport rather than this route's declared contract — the guard has
  // already validated the token and set `user` to the apartment's owner, so there
  // is nothing left to check but the body.
  //
  // The failure is a 400 with the envelope's `details[]`, not a second 403: the
  // credential is valid and the request is malformed, which is what a validator
  // would have produced had JSON Schema been able to express the rule.
  if (c.req.query("accessId")) {
    const completion = ProofCompletionSchema.safeParse(body);

    if (!completion.success) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message:
          "An access link may only record that the proofs are done. It can set " +
          "hasPhotoProof, and nothing else.",
        details: completion.error.issues.map((issue) => ({
          field: issue.path.join(".") || "body",
          message: issue.message,
        })),
        meta: { origin: "DOMAIN", via: "access-link" },
      });
    }
  }

  const updatedReservation = await reservationsService.update(db, id, body);

  if (!updatedReservation) {
    throw reservationErrors.notFound({ id });
  }

  return c.json(updatedReservation, 200);
});

app.openapi(deleteReservationRoute, async (c) => {
  const db = c.get("db");
  const { id } = c.req.valid("param");

  const result = await reservationsService.delete(db, id);

  if (!result) {
    throw reservationErrors.notFound({ id });
  }

  return c.json(result, 200);
});

export default app;
