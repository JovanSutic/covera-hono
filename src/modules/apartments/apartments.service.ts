import { eq, and, inArray, notInArray, isNull } from "drizzle-orm";

import {
  apartments,
  locations,
  apartmentImages,
  apartmentShots,
  reservations,
  type Apartment,
  type NewApartment,
} from "@/db";
import { Variables, Bindings } from "@/types";
import {
  AppError,
  BadRequestException,
} from "@/core/errors/error.exceptions";
import { PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ConfirmUploadBody, UpdateApartment } from "./apartments.schema";
import { hasCheckInPassed } from "@/core/utils/stay-window";
import { apartmentErrors } from "./apartments.errors";

/**
 * The photo cap, and it is PER RESERVATION — not per apartment, despite what this
 * module's name suggests.
 *
 * `apartment_images` is keyed by `reservationId`; a row's apartment is only the
 * apartment the reservation happened in. An apartment accumulates one active set per
 * reservation it has ever had, so its active count grows without bound while any
 * single reservation's stays at or under this number.
 */
export const MAX_PHOTOS_PER_RESERVATION = 20;

export const apartmentsService = {
  async getAll(db: Variables["db"]) {
    const rows = await db
      .select({
        apartment: apartments,
        location: locations,
      })
      .from(apartments)
      .innerJoin(locations, eq(apartments.location, locations.id));

    return rows.map(({ apartment, location }) => ({
      ...apartment,
      location,
    }));
  },

  async getById(db: Variables["db"], id: string) {
    const [row] = await db
      .select({
        apartment: apartments,
        location: locations,
      })
      .from(apartments)
      .innerJoin(locations, eq(apartments.location, locations.id))
      .where(eq(apartments.id, id));

    if (!row) return null;

    return {
      ...row.apartment,
      location: row.location,
    };
  },

  async create(db: Variables["db"], apartment: NewApartment) {
    const [createdApartment] = await db
      .insert(apartments)
      .values(apartment)
      .returning();

    const result = await this.getById(db, createdApartment.id);

    if (!result) {
      throw new AppError(500, {
        code: "INTERNAL_SERVER_ERROR",
        message: "Something went wrong on our end. Please try again.",
        meta: { origin: "DEVELOPER", reason: "Apartment vanished between insert and read", id: createdApartment.id },
      });
    }

    return result;
  },

  async update(db: Variables["db"], id: string, patch: UpdateApartment) {
    const updated = await db
      .update(apartments)
      .set(patch)
      .where(eq(apartments.id, id))
      .returning();

    if (updated.length === 0) return undefined;

    return this.getById(db, id);
  },

  async generateUploadTokens(
    s3: Variables["s3"],
    bucketName: Bindings["R2_BUCKET_NAME"],
    apartmentId: string,
    fileTypes: string[],
  ): Promise<{ uploadUrl: string; key: string }[]> {
    // The cap here is on ONE BATCH of token requests, not on the apartment.
    //
    // It used to count every active photo on the apartment and refuse past 20, which
    // made this route permanently unreachable for any apartment with 20+ photos —
    // including photos belonging to reservations that closed long ago. That count is
    // the wrong quantity twice over: it is apartment-scoped where the limit is
    // reservation-scoped, and this route is not given a `reservationId`, so it has no
    // way to compute the right one. Minting a presigned URL writes nothing, so the
    // batch size is all that needs bounding here; the per-reservation limit is
    // enforced by `syncUploadedPhotos`, which is keyed by reservation and is the
    // call that actually INSERTs.
    if (fileTypes.length > MAX_PHOTOS_PER_RESERVATION) {
      throw new BadRequestException({
        code: "MAX_PHOTOS_EXCEEDED",
        message:
          `You can request at most ${MAX_PHOTOS_PER_RESERVATION} upload tokens at once, ` +
          `but ${fileTypes.length} were requested.`,
        meta: {
          origin: "DOMAIN",
          limit: MAX_PHOTOS_PER_RESERVATION,
          requested: fileTypes.length,
        },
      });
    }

    return Promise.all(
      fileTypes.map(async (fileType) => {
        const ext = fileType.split("/")[1] || "jpg";
        const uniqueId = crypto.randomUUID();
        const key = `apartments/${apartmentId}/${uniqueId}.${ext}`;

        const command = new PutObjectCommand({
          Bucket: bucketName,
          Key: key,
          ContentType: fileType,
        });

        const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 300 });

        return { uploadUrl, key };
      }),
    );
  },

  /**
   * Records the confirmed uploads for ONE reservation (D19–D22).
   *
   * A batch may name ANY SUBSET of the apartment's shots (D22). That is the whole
   * mechanism behind "the cleaner retook four of twelve, so only four travel": shots
   * the batch does not name are not read, not written and not deleted. The 20-photo
   * bound is therefore a bound on the BATCH, which is the quantity this call has.
   *
   * A shot already carrying an active image is REPLACED IN PLACE (D19): the same
   * `apartment_images` row takes the new `storage_key`. It used to be soft-deleted and
   * a second row inserted, which left one dead row per retake pointing at an object
   * that no longer existed. Replacing keeps invariant 14 — at most one active row per
   * `(reservationId, shotId)`.
   *
   * The replaced objects are removed from R2 (D20, D21). Their keys are collected
   * INSIDE the transaction but the deletes happen AFTER it commits: R2 has no
   * transaction, so deleting first would lose the photo if the write rolled back. A
   * failed delete is logged and swallowed — the database is the source of truth and
   * has already moved on.
   */
  async syncUploadedPhotos(
    db: Variables["db"],
    s3: Variables["s3"],
    bucketName: string,
    apartmentId: string,
    payload: ConfirmUploadBody,
  ): Promise<{ success: boolean; activeCount: number }> {
    const { reservationId, type, photos } = payload;

    if (photos.length > MAX_PHOTOS_PER_RESERVATION) {
      throw apartmentErrors.maxPhotos({
        limit: MAX_PHOTOS_PER_RESERVATION,
        count: photos.length,
      });
    }

    const reservation = await db.query.reservations.findFirst({
      where: eq(reservations.id, reservationId),
    });

    if (!reservation || reservation.apartmentId !== apartmentId) {
      throw apartmentErrors.reservationNotFound({ id: reservationId });
    }

    // D18: both refusals are decided BEFORE any write, and before a single upload
    // token is spent on a retake that will not be accepted.
    if (reservation.photosApproved) {
      throw apartmentErrors.photosLocked({ reservationId });
    }

    if (hasCheckInPassed(reservation, new Date())) {
      throw apartmentErrors.proofWindowClosed({ reservationId });
    }

    const targetShotIds = Array.from(new Set(photos.map((p) => p.shotId)));

    // D57: the named shots must belong to THIS apartment. Without it a caller could
    // write a row whose `apartmentId` and `shotId` disagree — a cross-apartment write
    // the ownership check on the route cannot see, because it only proves the caller
    // owns the apartment in the path.
    const ownedShots = await db
      .select({ id: apartmentShots.id })
      .from(apartmentShots)
      .where(
        and(
          eq(apartmentShots.apartmentId, apartmentId),
          inArray(apartmentShots.id, targetShotIds),
        ),
      );

    const ownedShotIds = new Set(ownedShots.map((shot) => shot.id));
    const foreign = targetShotIds.filter((shotId) => !ownedShotIds.has(shotId));

    if (foreign.length > 0) {
      throw apartmentErrors.shotNotFound({ apartmentId, missing: foreign });
    }

    const now = new Date();
    const incomingKeys = new Set(photos.map((photo) => photo.uploadedKey));

    const orphanedKeys = await db.transaction(async (tx: any) => {
      const existing = await tx
        .select({
          id: apartmentImages.id,
          shotId: apartmentImages.shotId,
          storageKey: apartmentImages.storageKey,
        })
        .from(apartmentImages)
        .where(
          and(
            eq(apartmentImages.apartmentId, apartmentId),
            eq(apartmentImages.reservationId, reservationId),
            eq(apartmentImages.status, "active"),
            isNull(apartmentImages.deletedAt),
            inArray(apartmentImages.shotId, targetShotIds),
          ),
        );

      const byShotId = new Map<string, { id: string; storageKey: string }>(
        existing.map((row: any) => [
          row.shotId,
          { id: row.id, storageKey: row.storageKey },
        ]),
      );

      // The objects this batch supersedes: an active row for a target shot whose key
      // is not one of the keys arriving. A re-sent identical key is not superseded,
      // which is what makes a retried confirm a no-op rather than a self-delete.
      const orphans = existing
        .filter((row: any) => !incomingKeys.has(row.storageKey))
        .map((row: any) => row.storageKey);

      for (const photo of photos) {
        const current = byShotId.get(photo.shotId);

        if (current) {
          await tx
            .update(apartmentImages)
            .set({
              storageKey: photo.uploadedKey,
              type,
              status: "active",
              deletedAt: null,
              uploadedAt: now,
            })
            .where(eq(apartmentImages.id, current.id));
          continue;
        }

        await tx.insert(apartmentImages).values({
          apartmentId,
          shotId: photo.shotId,
          reservationId,
          type,
          storageKey: photo.uploadedKey,
          status: "active",
          deletedAt: null,
          uploadedAt: now,
        });
      }

      return orphans;
    });

    // D20/D21: after the commit, and never fatal.
    await Promise.all(
      orphanedKeys.map(async (key: string) => {
        try {
          await s3.send(
            new DeleteObjectCommand({ Bucket: bucketName, Key: key }),
          );
        } catch (error) {
          console.error(
            `[photos] could not delete the replaced object ${key}`,
            error,
          );
        }
      }),
    );

    return { success: true, activeCount: photos.length };
  },

  async getByOwnerId(db: Variables["db"], ownerId: string) {
    const rows = await db
      .select({
        apartment: apartments,
        location: locations,
      })
      .from(apartments)
      .innerJoin(locations, eq(apartments.location, locations.id))
      .where(eq(apartments.owner, ownerId));

    return rows.map(({ apartment, location }) => ({
      ...apartment,
      location,
    }));
  },
};
