import { describe, it, expect, vi } from "vitest";
import { reservationsService } from "./reservations.service";
import { apartmentImages, apartmentShots, reservations } from "@/db";

const RESERVATION_ID = "770e8400-e29b-41d4-a716-446655440000";
const APARTMENT_ID = "660e8400-e29b-41d4-a716-446655440000";
const PHOTOGRAPHED_SHOT_ID = "220e8400-e29b-41d4-a716-446655440000";
const UNPHOTOGRAPHED_SHOT_ID = "221e8400-e29b-41d4-a716-446655440000";
const MISSING_SHOT_ID = "222e8400-e29b-41d4-a716-446655440000";

const CHECK_IN = new Date("2026-12-10T15:00:00.000Z");
/** An earlier alternative check-in: the instant the approve window really closes on (D14). */
const EARLY_CHECK_IN = new Date("2026-12-10T11:00:00.000Z");
const ONE_MINUTE_BEFORE_CHECK_IN = new Date(CHECK_IN.getTime() - 60_000);

const ASSET_TYPE = {
  id: "440e8400-e29b-41d4-a716-446655440000",
  code: "SMART_LOCK",
  category: "ELECTRONICS",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

/** A row as the relational query returns it: the catalogue row hangs off `assetType`. */
const ASSET_ROW = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  apartmentId: APARTMENT_ID,
  name: "Front door smart lock",
  category: "ELECTRONICS",
  roomLocation: "ENTRANCE_HALLWAY",
  description: null,
  photoProofRequirement: "CLOSEUP",
  approximateValueCents: null,
  assetTypeId: ASSET_TYPE.id,
  ageBracket: null,
  valueTier: null,
  isActive: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  assetType: ASSET_TYPE,
};

const shot = (id: string, title: string, shotAssets: unknown[] = []) => ({
  id,
  apartmentId: APARTMENT_ID,
  roomLocation: "ENTRANCE_HALLWAY",
  shotType: "CLOSEUP",
  title,
  instructions: "Photograph it",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  shotAssets,
});

const image = (
  id: string,
  shotId: string,
  overrides: Record<string, unknown> = {},
) => ({
  id,
  apartmentId: APARTMENT_ID,
  shotId,
  reservationId: RESERVATION_ID,
  type: "checkin_state",
  storageKey: `reservations/${RESERVATION_ID}/${id}.jpg`,
  uploadedAt: "2026-01-02T10:00:00.000Z",
  status: "active",
  deletedAt: null,
  ...overrides,
});

/** The relational query result: reservation → images + apartment.shots[].shotAssets. */
const reservationRow = (overrides: Record<string, unknown> = {}) => ({
  id: RESERVATION_ID,
  apartmentId: APARTMENT_ID,
  images: [image("a1", PHOTOGRAPHED_SHOT_ID)],
  apartment: {
    id: APARTMENT_ID,
    name: "Sunny Loft",
    shots: [
      shot(PHOTOGRAPHED_SHOT_ID, "Front door", [{ asset: ASSET_ROW }]),
      shot(UNPHOTOGRAPHED_SHOT_ID, "Kitchen"),
    ],
  },
  ...overrides,
});

const mockDb = (result: unknown = reservationRow()) => {
  const findFirst = vi.fn().mockResolvedValue(result);
  return { db: { query: { reservations: { findFirst } } } as any, findFirst };
};

describe("reservationsService.getProofPhotos", () => {
  it("nests the catalogue row as asset_type, like the inspection tree does", async () => {
    const { db } = mockDb();

    const result = await reservationsService.getProofPhotos(db, RESERVATION_ID);

    expect(result[0].assets[0].asset_type).toEqual(ASSET_TYPE);
  });

  it("does not leak the relational alias `assetType` into the payload", async () => {
    const { db } = mockDb();

    const result = await reservationsService.getProofPhotos(db, RESERVATION_ID);

    expect(result[0].assets[0]).not.toHaveProperty("assetType");
  });

  it("returns ONLY shots that carry an active image", async () => {
    const { db } = mockDb();

    const result = await reservationsService.getProofPhotos(db, RESERVATION_ID);

    // The kitchen shot exists on the apartment but was never photographed. The
    // inspection tree keeps it; a photo read must not, or the dialog renders an
    // empty card for every unshot room.
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(PHOTOGRAPHED_SHOT_ID);
  });

  it("drops soft-deleted images, so the count cannot exceed what renders", async () => {
    const { db } = mockDb(
      reservationRow({
        images: [
          image("a1", PHOTOGRAPHED_SHOT_ID),
          image("a2", PHOTOGRAPHED_SHOT_ID, {
            status: "soft_deleted",
            deletedAt: "2026-01-03T10:00:00.000Z",
          }),
        ],
      }),
    );

    const result = await reservationsService.getProofPhotos(db, RESERVATION_ID);

    expect(result[0].images).toHaveLength(1);
    expect(result[0].images[0].id).toBe("a1");
  });

  it("drops an image whose status is active but which carries a deletedAt", async () => {
    const { db } = mockDb(
      reservationRow({
        images: [
          image("a1", PHOTOGRAPHED_SHOT_ID, { deletedAt: "2026-01-03T10:00:00.000Z" }),
        ],
      }),
    );

    const result = await reservationsService.getProofPhotos(db, RESERVATION_ID);

    // Both halves of the predicate are load-bearing: `summarizeShotProofs` and
    // `RoomPhotoItem` require active AND not deleted, and a shot kept alive by a
    // half-applied soft delete would show an empty card.
    expect(result).toEqual([]);
  });

  it("excludes an image belonging to a different shot than the one it hangs off", async () => {
    const { db } = mockDb(
      reservationRow({
        // Two images on one shot and none on the other: the filter is per shot, not
        // "the reservation has photos, so return every shot".
        images: [
          image("a1", PHOTOGRAPHED_SHOT_ID),
          image("a2", PHOTOGRAPHED_SHOT_ID),
        ],
      }),
    );

    const result = await reservationsService.getProofPhotos(db, RESERVATION_ID);

    expect(result).toHaveLength(1);
    expect(result[0].images.map((entry: { id: string }) => entry.id)).toEqual([
      "a1",
      "a2",
    ]);
  });

  it("returns an empty list when the reservation has no images", async () => {
    const { db } = mockDb(reservationRow({ images: [] }));

    const result = await reservationsService.getProofPhotos(db, RESERVATION_ID);

    expect(result).toEqual([]);
  });

  it("returns an empty list rather than throwing when the reservation is gone", async () => {
    const { db } = mockDb(null);

    // The route resolves the reservation and asserts ownership BEFORE calling this,
    // so a missing row here means it was deleted mid-request. An empty list is the
    // honest answer; throwing would report a 500 for a read that is simply empty.
    await expect(
      reservationsService.getProofPhotos(db, RESERVATION_ID),
    ).resolves.toEqual([]);
  });

  it("asks the relational query for images and the apartment's shots", async () => {
    const { db, findFirst } = mockDb();

    await reservationsService.getProofPhotos(db, RESERVATION_ID);

    const args = findFirst.mock.calls[0][0];
    expect(args.with.images).toBe(true);
    // The asset catalogue must be reached through the junction, or every shot comes
    // back with an empty `assets` and the dialog loses its asset chips.
    expect(
      args.with.apartment.with.shots.with.shotAssets.with.asset.with.assetType,
    ).toBe(true);
  });
});

/** A plain `reservations` row, as `getById`'s flat select returns it. */
const reservationRecord = (overrides: Record<string, unknown> = {}) => ({
  id: RESERVATION_ID,
  apartmentId: APARTMENT_ID,
  checkInDatetime: CHECK_IN,
  alternativeCheckInDatetime: null,
  photosApproved: false,
  status: "PENDING_PROOF",
  hasPhotoProof: false,
  ...overrides,
});

/**
 * Fake for the three statements `approvePhotos` issues: the flat `select` for the
 * row, one `select` per catalogue table, and the single `update`. The two
 * catalogue selects are told apart by the table they read `from`, which is the
 * only thing that distinguishes them.
 */
const approveDb = ({
  record = reservationRecord() as unknown,
  shots = [{ id: PHOTOGRAPHED_SHOT_ID }, { id: UNPHOTOGRAPHED_SHOT_ID }],
  images = [{ shotId: PHOTOGRAPHED_SHOT_ID }],
} = {}) => {
  const updateReturning = vi.fn().mockResolvedValue([]);
  const updateWhere = vi.fn(() => ({ returning: updateReturning }));
  const updateSet = vi.fn(() => ({ where: updateWhere }));
  const update = vi.fn(() => ({ set: updateSet }));

  const select = vi.fn(() => ({
    from: (table: unknown) => ({
      where: () =>
        Promise.resolve(
          table === apartmentShots
            ? shots
            : table === apartmentImages
              ? images
              : record
                ? [record]
                : [],
        ),
    }),
  }));

  return { db: { select, update } as any, update, updateSet, updateReturning };
};

describe("reservationsService.approvePhotos", () => {
  it("returns null and writes nothing when the reservation is gone", async () => {
    const { db, update } = approveDb({ record: null });

    await expect(
      reservationsService.approvePhotos(db, RESERVATION_ID, ONE_MINUTE_BEFORE_CHECK_IN),
    ).resolves.toBeNull();

    // The caller answers 404 off this null; issuing the update first would have
    // written a row for a reservation that does not exist.
    expect(update).not.toHaveBeenCalled();
  });

  it("returns the row unchanged and does not write when it is already approved", async () => {
    const approved = reservationRecord({ photosApproved: true, status: "COVERED" });
    const { db, update } = approveDb({ record: approved });

    // `now` is PAST check-in: the idempotent early return (D15) has to win over the
    // window refusal, or a retried approve would start failing once the window shut.
    const result = await reservationsService.approvePhotos(
      db,
      RESERVATION_ID,
      EARLY_CHECK_IN,
    );

    expect(result).toBe(approved);
    expect(update).not.toHaveBeenCalled();
  });

  it("refuses with the missing shot ids when the collection is incomplete", async () => {
    const { db, update } = approveDb({
      shots: [
        { id: PHOTOGRAPHED_SHOT_ID },
        { id: UNPHOTOGRAPHED_SHOT_ID },
        { id: MISSING_SHOT_ID },
      ],
      images: [{ shotId: PHOTOGRAPHED_SHOT_ID }, { shotId: UNPHOTOGRAPHED_SHOT_ID }],
    });

    await expect(
      reservationsService.approvePhotos(db, RESERVATION_ID, ONE_MINUTE_BEFORE_CHECK_IN),
    ).rejects.toMatchObject({
      code: "PHOTOS_INCOMPLETE",
      meta: expect.objectContaining({ missing: [MISSING_SHOT_ID] }),
    });

    expect(update).not.toHaveBeenCalled();
  });

  it("sets the lock, the status and the proof flag in one write", async () => {
    const { db, updateSet, updateReturning } = approveDb({
      shots: [{ id: PHOTOGRAPHED_SHOT_ID }],
      images: [{ shotId: PHOTOGRAPHED_SHOT_ID }],
    });
    updateReturning.mockResolvedValue([
      reservationRecord({ photosApproved: true, status: "COVERED", hasPhotoProof: true }),
    ]);

    const result = await reservationsService.approvePhotos(
      db,
      RESERVATION_ID,
      ONE_MINUTE_BEFORE_CHECK_IN,
    );

    expect(result?.photosApproved).toBe(true);
    expect(result?.status).toBe("COVERED");
    expect(updateSet).toHaveBeenCalledWith({
      photosApproved: true,
      status: "COVERED",
      hasPhotoProof: true,
      updatedAt: ONE_MINUTE_BEFORE_CHECK_IN,
    });
  });

  it("refuses at the effective check-in, honouring the alternative over the plain one", async () => {
    const record = reservationRecord({
      checkInDatetime: CHECK_IN,
      alternativeCheckInDatetime: EARLY_CHECK_IN,
    });
    const { db, update } = approveDb({ record });

    // `now` is BEFORE the plain check-in but AT the alternative. Reading the plain
    // one would let the approval through an hour after the window the guide closes on.
    await expect(
      reservationsService.approvePhotos(db, RESERVATION_ID, EARLY_CHECK_IN),
    ).rejects.toMatchObject({ code: "APPROVAL_WINDOW_CLOSED" });

    expect(update).not.toHaveBeenCalled();
  });
});
