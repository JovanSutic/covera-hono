import { describe, it, expect, vi, beforeEach } from "vitest";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { apartmentsService, MAX_PHOTOS_PER_RESERVATION } from "./apartments.service";
import { toErrorResponse } from "@/core/errors/error.handler";
import { expectError } from "@/core/utils/assert-error";

const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";
const APARTMENT_ID = "660e8400-e29b-41d4-a716-446655440000";
const RESERVATION_ID = "770e8400-e29b-41d4-a716-446655440000";
const SHOT_A = "220e8400-e29b-41d4-a716-446655440000";
const SHOT_B = "221e8400-e29b-41d4-a716-446655440000";
const FOREIGN_SHOT = "222e8400-e29b-41d4-a716-446655440000";

/** A day out and a day back, so the two window refusals are unambiguous. */
const FUTURE_CHECK_IN = new Date(Date.now() + 24 * 60 * 60 * 1000);
const PAST_CHECK_IN = new Date(Date.now() - 24 * 60 * 60 * 1000);

vi.mock("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: vi.fn().mockResolvedValue("https://upload.example/presigned"),
}));

/**
 * A `db` that fails loudly on any use. `generateUploadTokens` takes no `db` at all, so
 * nothing can reach it; `syncUploadedPhotos` checks its limit before opening the
 * transaction, so nothing should. Handing this in makes "this call must not read the
 * database" an assertion instead of a comment.
 */
const dbThatThrowsOnUse = {
  select: () => {
    throw new Error("this call must not query the database");
  },
  transaction: () => {
    throw new Error("should not reach the transaction");
  },
} as any;

const asResponse = async (fn: () => Promise<unknown>): Promise<Response> => {
  let thrown: unknown;
  let didThrow = false;
  try {
    await fn();
  } catch (e) {
    thrown = e;
    didThrow = true;
  }
  if (!didThrow) throw new Error("expected the call to throw, but it did not");

  const { status, body } = toErrorResponse(thrown);
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
};

/** A `reservations` row as `db.query.reservations.findFirst` returns it. */
const reservationRow = (overrides: Record<string, unknown> = {}) => ({
  id: RESERVATION_ID,
  apartmentId: APARTMENT_ID,
  checkInDatetime: FUTURE_CHECK_IN,
  alternativeCheckInDatetime: null,
  photosApproved: false,
  ...overrides,
});

/**
 * Fake for the statements `syncUploadedPhotos` issues: one reservation lookup, one
 * read of the apartment's shots, then the transaction's read of the rows that
 * already exist plus its per-photo update/insert. `existing` is what the
 * transaction's select resolves to; the R2 deletes that follow the commit go to
 * the fake `s3`.
 */
const syncDb = ({
  reservation = reservationRow() as unknown,
  ownedShots = [{ id: SHOT_A }, { id: SHOT_B }] as { id: string }[],
  existing = [] as { id: string; shotId: string; storageKey: string }[],
} = {}) => {
  const insertValues = vi.fn().mockResolvedValue(undefined);
  const insert = vi.fn(() => ({ values: insertValues }));
  const updateWhere = vi.fn().mockResolvedValue(undefined);
  const updateSet = vi.fn(() => ({ where: updateWhere }));
  const update = vi.fn(() => ({ set: updateSet }));

  const tx = {
    select: vi.fn(() => ({
      from: () => ({ where: vi.fn().mockResolvedValue(existing) }),
    })),
    update,
    insert,
  };

  const transaction = vi.fn((cb: (t: unknown) => Promise<unknown>) => cb(tx));

  const db = {
    query: {
      reservations: { findFirst: vi.fn().mockResolvedValue(reservation) },
    },
    select: vi.fn(() => ({
      from: () => ({ where: vi.fn().mockResolvedValue(ownedShots) }),
    })),
    transaction,
  } as any;

  return { db, transaction, tx, update, updateSet, insert, insertValues };
};

const fakeS3 = () => {
  const send = vi.fn().mockResolvedValue({});
  return { s3: { send } as any, send };
};

const confirmBatch = (photos: { shotId: string; uploadedKey: string }[]) => ({
  reservationId: RESERVATION_ID,
  type: "checkin_state" as const,
  photos,
});

const confirm = (
  db: unknown,
  s3: unknown,
  photos: { shotId: string; uploadedKey: string }[],
) =>
  apartmentsService.syncUploadedPhotos(
    db as any,
    s3 as any,
    "bucket",
    APARTMENT_ID,
    confirmBatch(photos),
  );

describe("generateUploadTokens per-batch limit", () => {
  beforeEach(() => vi.clearAllMocks());

  const request = (fileTypes: string[]) =>
    apartmentsService.generateUploadTokens(
      {} as any,
      "bucket" as any,
      VALID_UUID,
      fileTypes,
    );

  it("returns 400 MAX_PHOTOS_EXCEEDED when one batch asks for more than the limit", async () => {
    const fileTypes = Array.from(
      { length: MAX_PHOTOS_PER_RESERVATION + 1 },
      () => "image/jpeg",
    );

    const res = await asResponse(() => request(fileTypes));

    const body = await expectError(res, 400, "MAX_PHOTOS_EXCEEDED",
      /at most 20 upload tokens at once, but 21 were requested/);

    expect(body.error.meta.limit).toBe(MAX_PHOTOS_PER_RESERVATION);
    expect(body.error.meta.requested).toBe(MAX_PHOTOS_PER_RESERVATION + 1);
  });

  it("permits a batch that lands exactly on the limit", async () => {
    const fileTypes = Array.from(
      { length: MAX_PHOTOS_PER_RESERVATION },
      () => "image/jpeg",
    );

    const tokens = await request(fileTypes);

    expect(tokens).toHaveLength(MAX_PHOTOS_PER_RESERVATION);
    expect(tokens[0]!.uploadUrl).toBe("https://upload.example/presigned");
  });

  /**
   * The regression this guards. The old guard counted every active photo on the
   * APARTMENT and refused once that reached 20, so an apartment holding 20 photos
   * from reservations that had long since closed could never mint another token —
   * photos became unaddable for good. Nothing on this route may depend on how many
   * photos the apartment already has, so `db` is not a parameter here at all and this
   * call has to succeed untouched by any pre-existing count.
   */
  it("does not consult the apartment's existing photo count", async () => {
    const tokens = await apartmentsService.generateUploadTokens(
      {} as any,
      "bucket" as any,
      VALID_UUID,
      ["image/jpeg"],
    );

    expect(tokens).toHaveLength(1);
    expect(tokens[0]!.key).toMatch(
      new RegExp(`^apartments/${VALID_UUID}/[0-9a-f-]{36}\\.jpeg$`),
    );
  });
});

describe("syncUploadedPhotos per-reservation limit", () => {
  const photo = (i: number) => ({ shotId: VALID_UUID, uploadedKey: `key-${i}` });
  const photosOf = (n: number) => Array.from({ length: n }, (_, i) => photo(i));

  it("returns 400 MAX_PHOTOS_EXCEEDED when too many photos are submitted", async () => {
    const res = await asResponse(() =>
      apartmentsService.syncUploadedPhotos(
        dbThatThrowsOnUse,
        {} as any,
        "bucket",
        VALID_UUID,
        {
          reservationId: VALID_UUID,
          type: "checkin_state",
          photos: photosOf(MAX_PHOTOS_PER_RESERVATION + 1),
        },
      ),
    );

    const body = await expectError(res, 400, "MAX_PHOTOS_EXCEEDED",
      /already has 21 photos and the limit is 20/);

    expect(body.error.meta.limit).toBe(MAX_PHOTOS_PER_RESERVATION);
    expect(body.error.meta.count).toBe(MAX_PHOTOS_PER_RESERVATION + 1);
  });

  /**
   * The limit belongs to the reservation, not the apartment: this batch is accepted on
   * its own size, with no reference to how many photos the apartment has accumulated
   * from its other reservations. Every write in the transaction is keyed by
   * `reservationId`, so a prior reservation's photos cannot consume this one's budget.
   */
  it("admits a full batch without consulting the apartment's other photos", async () => {
    const { db, tx } = syncDb({ ownedShots: [{ id: VALID_UUID }] });

    const result = await confirm(
      db,
      fakeS3().s3,
      photosOf(MAX_PHOTOS_PER_RESERVATION),
    );

    expect(result).toEqual({
      success: true,
      activeCount: MAX_PHOTOS_PER_RESERVATION,
    });
    expect(tx.insert).toHaveBeenCalledTimes(MAX_PHOTOS_PER_RESERVATION);
  });
});

describe("syncUploadedPhotos", () => {
  it("refuses once the host has approved, before opening the transaction", async () => {
    const { db, transaction } = syncDb({
      reservation: reservationRow({ photosApproved: true }),
    });

    await expect(
      confirm(db, fakeS3().s3, [{ shotId: SHOT_A, uploadedKey: "new-1" }]),
    ).rejects.toMatchObject({ code: "PHOTOS_LOCKED" });

    // D18: the refusal is decided before a single upload token is spent on a retake
    // that will not be accepted.
    expect(transaction).not.toHaveBeenCalled();
  });

  it("refuses once the effective check-in has passed, before opening the transaction", async () => {
    const { db, transaction } = syncDb({
      reservation: reservationRow({ checkInDatetime: PAST_CHECK_IN }),
    });

    await expect(
      confirm(db, fakeS3().s3, [{ shotId: SHOT_A, uploadedKey: "new-1" }]),
    ).rejects.toMatchObject({ code: "PROOF_WINDOW_CLOSED" });

    expect(transaction).not.toHaveBeenCalled();
  });

  it("refuses a shot that does not belong to the apartment, writing nothing", async () => {
    const { db, transaction, update, insert } = syncDb({
      ownedShots: [{ id: SHOT_A }],
    });

    await expect(
      confirm(db, fakeS3().s3, [{ shotId: FOREIGN_SHOT, uploadedKey: "new-1" }]),
    ).rejects.toMatchObject({
      code: "APARTMENT_SHOT_NOT_FOUND",
      meta: expect.objectContaining({ missing: [FOREIGN_SHOT] }),
    });

    // D57: without this the row written would carry an apartmentId and a shotId that
    // disagree — a cross-apartment write the route's ownership check cannot see.
    expect(transaction).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });

  it("inserts one row per photo on a first-time batch and deletes nothing", async () => {
    const { db, insert, insertValues } = syncDb({ existing: [] });
    const { s3, send } = fakeS3();

    const result = await confirm(db, s3, [
      { shotId: SHOT_A, uploadedKey: "new-1" },
      { shotId: SHOT_B, uploadedKey: "new-2" },
    ]);

    expect(result).toEqual({ success: true, activeCount: 2 });
    expect(insert).toHaveBeenCalledTimes(2);
    expect(insertValues.mock.calls.map(([row]: any[]) => row.storageKey)).toEqual([
      "new-1",
      "new-2",
    ]);
    // Nothing was superseded, so nothing leaves R2.
    expect(send).not.toHaveBeenCalled();
  });

  it("replaces an existing row in place and deletes only the superseded object", async () => {
    const { db, update, updateSet, insert, insertValues } = syncDb({
      existing: [{ id: "img-1", shotId: SHOT_A, storageKey: "old-1" }],
    });
    const { s3, send } = fakeS3();

    const result = await confirm(db, s3, [
      { shotId: SHOT_A, uploadedKey: "new-1" },
      { shotId: SHOT_B, uploadedKey: "new-2" },
    ]);

    expect(result).toEqual({ success: true, activeCount: 2 });

    // Replaced in place, not soft-deleted-and-reinserted: one update on the row that
    // already exists, and an insert only for the shot that had none. This is what
    // keeps invariant 14 — at most one active row per (reservationId, shotId).
    expect(update).toHaveBeenCalledTimes(1);
    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        storageKey: "new-1",
        status: "active",
        deletedAt: null,
      }),
    );
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insertValues).toHaveBeenCalledWith(
      expect.objectContaining({ shotId: SHOT_B, storageKey: "new-2" }),
    );

    // Exactly the object the batch superseded leaves R2 — the one that was there
    // before, and not the one that just arrived.
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toBeInstanceOf(DeleteObjectCommand);
    expect(send.mock.calls[0][0].input).toEqual({
      Bucket: "bucket",
      Key: "old-1",
    });
  });

  it("re-sending the key a row already holds deletes nothing", async () => {
    const { db, update, insert } = syncDb({
      existing: [{ id: "img-1", shotId: SHOT_A, storageKey: "new-1" }],
    });
    const { s3, send } = fakeS3();

    await confirm(db, s3, [{ shotId: SHOT_A, uploadedKey: "new-1" }]);

    expect(update).toHaveBeenCalledTimes(1);
    expect(insert).not.toHaveBeenCalled();
    // The difference between `!incomingKeys.has(row.storageKey)` and an unconditional
    // "delete everything for these shots": a retried confirm is a no-op, not a
    // self-delete of the object it just re-confirmed.
    expect(send).not.toHaveBeenCalled();
  });
});
