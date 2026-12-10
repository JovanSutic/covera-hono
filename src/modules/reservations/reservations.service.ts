import { eq, desc, asc, count, lt, gte, and, isNull } from "drizzle-orm";
import {
  reservations,
  apartmentShots,
  apartmentImages,
  Reservation,
  NewReservation,
} from "@/db";
import { Variables } from "@/types";
import type {
  ReservationQuery,
  PaginatedReservations,
  ReservationWithInspection,
  ReservationPhotos,
} from "./reservations.schema"; // adjust path as needed
import { buildProofShots } from "@/core/utils/proof-shots";
import {
  effectiveCheckIn,
  findPreviousStayId,
  hasCheckInPassed,
} from "@/core/utils/stay-window";
import { reservationErrors } from "./reservations.errors";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const SORTABLE_COLUMNS = {
  checkInDatetime: reservations.checkInDatetime,
  checkOutDatetime: reservations.checkOutDatetime,
  createdAt: reservations.createdAt,
} as const;

export const reservationsService = {
  async getByApartmentId(
    db: Variables["db"],
    apartmentId: string,
    query: ReservationQuery,
  ): Promise<PaginatedReservations> {
    const { page, limit, sortBy, order, history } = query;
    const offset = (page - 1) * limit;

    const sortColumn = SORTABLE_COLUMNS[sortBy] ?? reservations.checkInDatetime;
    const orderFn = order === "asc" ? asc : desc;

    const now = new Date();

    // Filter strategy:
    // - history = true: return ALL reservations for the apartment (no time filter)
    // - history = false: return active/upcoming reservations only (checkOutDatetime >= now)
    const whereClause = history
      ? eq(reservations.apartmentId, apartmentId)
      : and(
          eq(reservations.apartmentId, apartmentId),
          gte(reservations.checkOutDatetime, now),
        );

    const [countResult, data] = await Promise.all([
      db.select({ total: count() }).from(reservations).where(whereClause),
      db.query.reservations.findMany({
        where: whereClause,
        orderBy: [orderFn(sortColumn)],
        limit,
        offset,
        with: {
          inspection: true,
        },
      }),
    ]);

    const totalItems = Number(countResult[0]?.total ?? 0);
    const totalPages = Math.ceil(totalItems / limit);

    return {
      data,
      pagination: {
        page,
        limit,
        totalItems,
        totalPages,
      },
    };
  },

  async getById(db: Variables["db"], id: string): Promise<Reservation | null> {
    const [reservation] = await db
      .select()
      .from(reservations)
      .where(eq(reservations.id, id));

    return reservation || null;
  },

  /**
   * One reservation with its inspection attached — the shape the reservation page
   * reads (D4). `getById` above deliberately stays relation-free: `apartmentGuard`
   * calls it for ownership resolution and needs only the row.
   */
  async getByIdWithInspection(
    db: Variables["db"],
    id: string,
  ): Promise<ReservationWithInspection | null> {
    const reservation = await db.query.reservations.findFirst({
      where: eq(reservations.id, id),
      with: {
        inspection: true,
      },
    });

    return reservation || null;
  },

  /**
   * The photos submitted FOR this reservation, in the same shape the inspection
   * tree exposes them (`ShotWithAssets[]`) so the host's photo dialog renders
   * either source with no branching.
   *
   * Why this exists: `apartment_images` is keyed by `reservationId`, but until this
   * read landed the ONLY route that exposed it was `GET /inspections/{id}?detailed`.
   * An inspection row is created by a separate host action that the backend refuses
   * before the reservation is COVERED — so a covered reservation with photos and no
   * inspection had them on disk and nowhere to read them.
   *
   * Deliberate choices, each load-bearing:
   * - JOINED in one query rather than three sequential reads: the images, the
   *   apartment's shots and each shot's assets are all keyed off data the first
   *   row already carries, so nothing here needs a second round trip.
   * - ONLY shots with at least one active image are returned. The inspection
   *   tree keeps unphotographed shots (its contract); a photo read that returned
   *   them would put empty cards in the dialog.
   * - `status: "active"` AND `deletedAt IS NULL`, the exact predicate
   *   `summarizeShotProofs` and `RoomPhotoItem` apply. Filtering in SQL means the
   *   client cannot count an image it will then refuse to render.
   */
  async getProofPhotos(
    db: Variables["db"],
    id: string,
  ): Promise<ReservationPhotos> {
    const reservation = await db.query.reservations.findFirst({
      where: eq(reservations.id, id),
      with: {
        images: true,
        apartment: {
          with: {
            shots: {
              with: {
                shotAssets: {
                  with: { asset: { with: { assetType: true } } },
                },
              },
            },
          },
        },
      },
    });

    if (!reservation || !reservation.apartment) return [];

    const activeImages = (reservation.images ?? []).filter(
      (image) => image.status === "active" && !image.deletedAt,
    );

    const photographedShotIds = new Set(activeImages.map((image) => image.shotId));

    return buildProofShots(
      reservation.apartment.shots.filter((shot) => photographedShotIds.has(shot.id)),
      activeImages,
    ) as ReservationPhotos;
  },

  /**
   * D10–D15: the host ends the photo collection. ONE write sets the lock, the status
   * and the proof flag, and it is the only path to COVERED (D12).
   *
   * Returns `null` only when the reservation does not exist, so the caller can answer
   * 404 through the same branch it uses everywhere else. An ALREADY-approved
   * reservation returns unchanged rather than throwing (D15): the write is idempotent
   * and a double-tap must not read as a failure.
   *
   * `now` is a parameter for the same reason `getProofWindowState` takes one — the
   * caller owns the clock and the rule is testable without faking timers.
   */
  async approvePhotos(
    db: Variables["db"],
    id: string,
    now: Date = new Date(),
  ): Promise<Reservation | null> {
    const reservation = await this.getById(db, id);

    if (!reservation) return null;
    if (reservation.photosApproved) return reservation;

    // D14: the deadline is the effective check-in, the same instant the guide's
    // window closes on.
    if (hasCheckInPassed(reservation, now)) {
      throw reservationErrors.approvalWindowClosed({ id });
    }

    // D13: every shot of the APARTMENT must have an active check-in photo FOR THIS
    // RESERVATION. Both halves are load-bearing: the shots are the apartment's
    // configuration (what the stay requires), and the images are keyed by
    // reservationId (what this stay has actually collected).
    const shots = await db
      .select({ id: apartmentShots.id })
      .from(apartmentShots)
      .where(eq(apartmentShots.apartmentId, reservation.apartmentId));

    const images = await db
      .select({ shotId: apartmentImages.shotId })
      .from(apartmentImages)
      .where(
        and(
          eq(apartmentImages.reservationId, id),
          eq(apartmentImages.status, "active"),
          eq(apartmentImages.type, "checkin_state"),
          isNull(apartmentImages.deletedAt),
        ),
      );

    const photographed = new Set(images.map((image) => image.shotId));
    const missing = shots
      .map((shot) => shot.id)
      .filter((shotId) => !photographed.has(shotId));

    if (missing.length > 0) {
      throw reservationErrors.photosIncomplete({ id, missing });
    }

    const [updated] = await db
      .update(reservations)
      .set({
        photosApproved: true,
        status: "COVERED",
        hasPhotoProof: true,
        updatedAt: now,
      })
      .where(eq(reservations.id, id))
      .returning();

    return updated ?? null;
  },

  /**
   * D23–D26: for every shot of THIS reservation's apartment, the newest active
   * check-in photo of the same shot in the most recent earlier stay (D25).
   *
   * Matching on `shotId` is the honest join: an apartment's shots are its
   * configuration, not per-reservation rows, so the same shot id appears in every
   * stay. `getProofPhotos` is reused for the previous stay rather than re-mapping the
   * tree — that mapper's own comment warns that two copies of it is how one payload
   * silently stops carrying `images`.
   */
  async getReferencePhotos(
    db: Variables["db"],
    s3: Variables["s3"],
    bucketName: string,
    id: string,
  ): Promise<{ photos: Array<{ shotId: string; storageKey: string; downloadUrl: string }> }> {
    const reservation = await this.getById(db, id);

    if (!reservation) return { photos: [] };

    const previousId = await findPreviousStayId(
      db,
      reservation.apartmentId,
      effectiveCheckIn(reservation),
    );

    if (!previousId) return { photos: [] };

    const shots = (await this.getProofPhotos(db, previousId)) as Array<{
      id: string;
      images: Array<{ type: string; storageKey: string; uploadedAt: Date }>;
    }>;

    const newestPerShot = new Map<string, string>();

    for (const shot of shots) {
      const candidates = shot.images
        .filter((image) => image.type === "checkin_state")
        .sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : -1));

      const newest = candidates[0];

      if (newest) newestPerShot.set(shot.id, newest.storageKey);
    }

    return {
      photos: await Promise.all(
        [...newestPerShot.entries()].map(async ([shotId, storageKey]) => ({
          shotId,
          storageKey,
          // D26: signed, short-lived, and handed out WITH its key — the same pair
          // `getBaselinePhotos` returns, for the same reason: an anonymous caller
          // must never need bucket credentials.
          downloadUrl: await getSignedUrl(
            s3,
            new GetObjectCommand({ Bucket: bucketName, Key: storageKey }),
            { expiresIn: 300 },
          ),
        })),
      ),
    };
  },

  async create(
    db: Variables["db"],
    reservation: NewReservation,
  ): Promise<Reservation> {
    const [createdReservation] = await db
      .insert(reservations)
      .values(reservation)
      .returning();

    return createdReservation;
  },

  async update(
    db: Variables["db"],
    id: string,
    data: Partial<NewReservation>,
  ): Promise<Reservation | null> {
    const [updatedReservation] = await db
      .update(reservations)
      .set({
        ...data,
        updatedAt: new Date(),
      })
      .where(eq(reservations.id, id))
      .returning();

    return updatedReservation || null;
  },

  async delete(
    db: Variables["db"],
    id: string,
  ): Promise<{ success: boolean; id: string } | null> {
    const [deletedReservation] = await db
      .delete(reservations)
      .where(eq(reservations.id, id))
      .returning({ id: reservations.id });

    if (!deletedReservation) {
      return null;
    }

    return {
      success: true,
      id: deletedReservation.id,
    };
  },
};
