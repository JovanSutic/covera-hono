import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTestApp } from "@/core/utils/test-factory";
import reservationsApp from "./reservations.route";
import { usersService } from "../users/users.service";
import { apartmentErrors } from "../apartments/apartments.errors";
import { reservationErrors } from "./reservations.errors";
import { ForbiddenException } from "@/core/errors/error.exceptions";

const {
  mockGetByApartmentId,
  mockGetById,
  mockGetByIdWithInspection,
  mockGetProofPhotos,
  mockApprovePhotos,
  mockGetReferencePhotos,
  mockCreate,
  mockUpdate,
  mockDelete,
  mockGetApartmentById,
  mockCheckExistence,
  mockAssertApartmentOwnership,
  mockAssertNoOverlappingReservation,
} = vi.hoisted(() => {
  return {
    mockGetByApartmentId: vi.fn(),
    mockGetById: vi.fn(),
    mockGetByIdWithInspection: vi.fn(),
    mockGetProofPhotos: vi.fn(),
    mockApprovePhotos: vi.fn(),
    mockGetReferencePhotos: vi.fn(),
    mockCreate: vi.fn(),
    mockUpdate: vi.fn(),
    mockDelete: vi.fn(),
    mockGetApartmentById: vi.fn(),
    mockCheckExistence: vi.fn(),
    mockAssertApartmentOwnership: vi.fn(),
    mockAssertNoOverlappingReservation: vi.fn(),
  };
});

vi.mock("./reservations.service", () => ({
  reservationsService: {
    getByApartmentId: mockGetByApartmentId,
    getById: mockGetById,
    getByIdWithInspection: mockGetByIdWithInspection,
    getProofPhotos: mockGetProofPhotos,
    approvePhotos: mockApprovePhotos,
    getReferencePhotos: mockGetReferencePhotos,
    create: mockCreate,
    update: mockUpdate,
    delete: mockDelete,
  },
}));

vi.mock("../apartments/apartments.service", () => ({
  apartmentsService: {
    getById: mockGetApartmentById,
  },
}));

vi.mock("../users/users.service", () => ({
  usersService: {
    getByAuthId: vi.fn(),
  },
}));

const mockedUserService = usersService as unknown as {
  getByAuthId: ReturnType<typeof vi.fn>;
};

vi.mock("@/core/utils/db-validator", () => ({
  checkExistence: mockCheckExistence,
  assertApartmentOwnership: mockAssertApartmentOwnership,
  assertNoOverlappingReservation: mockAssertNoOverlappingReservation,
}));

const {
  mockResolveByToken,
  mockResolveApartmentOwner,
  mockResolveIncidentReservation,
} = vi.hoisted(() => ({
  mockResolveByToken: vi.fn(),
  mockResolveApartmentOwner: vi.fn(),
  mockResolveIncidentReservation: vi.fn(),
}));

vi.mock("../special_access/special_access.service", () => ({
  specialAccessService: {
    resolveByToken: mockResolveByToken,
    resolveApartmentOwner: mockResolveApartmentOwner,
    resolveIncidentReservation: mockResolveIncidentReservation,
  },
}));

const mockGetUser = vi.fn();
const mockUpdateUserById = vi.fn();

const VALID_USER_ID = "550e8400-e29b-41d4-a716-446655440000";
const VALID_APARTMENT_ID = "660e8400-e29b-41d4-a716-446655440000";
const VALID_RESERVATION_ID = "770e8400-e29b-41d4-a716-446655440000";
const MOCK_JWT = "Bearer validation-mock-token-string";

let currentTestUser = {
  id: VALID_USER_ID,
  email: "host@example.com",
  role: "host" as "admin" | "host" | "guest",
};

export const setTestUser = (
  role: "admin" | "host" | "guest",
  overrides?: Partial<typeof currentTestUser>,
) => {
  currentTestUser = {
    id: overrides?.id || VALID_USER_ID,
    email: overrides?.email || `${role}@example.com`,
    role,
  };
};

const testApp = createTestApp({
  contextOverrides: () => ({
    getUser: mockGetUser,
    updateUserById: mockUpdateUserById,
    authUser: currentTestUser,
  }),
});

testApp.route("/reservations", reservationsApp);

const setupSuccessfulGuards = (
  role: "admin" | "host" | "guest" = "host",
  id: string = VALID_USER_ID,
) => {
  setTestUser(role, { id });

  mockGetUser.mockResolvedValue({
    data: {
      user: {
        id,
        email: `${role}@example.com`,
        role,
        user_metadata: { role },
        app_metadata: { role },
      },
    },
    error: null,
  });

  mockedUserService.getByAuthId.mockResolvedValue({
    id,
    authId: id,
    role,
    status: "confirmed",
  });

  // Default apartment mock for ownership checks
  mockGetApartmentById.mockResolvedValue({
    id: VALID_APARTMENT_ID,
    ownerId: id,
    name: "Downtown Loft",
  });
};

describe("Reservations routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckExistence.mockResolvedValue(true);
    setupSuccessfulGuards("host");
  });

  describe("GET /reservations/apartment/:apartmentId", () => {
    it("should return reservations for apartment owner", async () => {
      mockGetApartmentById.mockResolvedValueOnce({
        id: VALID_APARTMENT_ID,
        owner: VALID_USER_ID,
        name: "Downtown Loft",
      });

      const mockPaginatedResponse = {
        data: [
          {
            id: VALID_RESERVATION_ID,
            apartmentId: VALID_APARTMENT_ID,
            guestName: "John Doe",
            guestEmail: "john@example.com",
            checkInDatetime: new Date().toISOString(),
            checkOutDatetime: new Date().toISOString(),
            status: "UPCOMING",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
        pagination: {
          page: 1,
          limit: 20,
          totalItems: 1,
          totalPages: 1,
        },
      };

      mockGetByApartmentId.mockResolvedValue(mockPaginatedResponse);

      const res = await testApp.request(
        `/reservations/apartment/${VALID_APARTMENT_ID}`,
        {
          headers: { Authorization: MOCK_JWT },
        },
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(Array.isArray(body.data)).toBe(true);
      expect(body.data.length).toBe(1);
      expect(body.data[0].guestName).toBe("John Doe");

      // Verify service was called with coerced default query parameters including history: false
      expect(mockGetByApartmentId).toHaveBeenCalledWith(
        expect.any(Object),
        VALID_APARTMENT_ID,
        expect.objectContaining({
          page: 1,
          limit: 20,
          sortBy: "checkInDatetime",
          order: "desc",
          history: false,
        }),
      );

      // Verify guard resolved the apartment using URL parameter ID
      expect(mockGetApartmentById).toHaveBeenCalledWith(
        expect.any(Object),
        VALID_APARTMENT_ID,
      );
    });

    it("should pass history=true to service when history query parameter is set to true", async () => {
      mockGetApartmentById.mockResolvedValueOnce({
        id: VALID_APARTMENT_ID,
        owner: VALID_USER_ID,
        name: "Downtown Loft",
      });

      const mockPaginatedResponse = {
        data: [
          {
            id: VALID_RESERVATION_ID,
            apartmentId: VALID_APARTMENT_ID,
            guestName: "Jane Smith",
            guestEmail: "jane@example.com",
            checkInDatetime: "2024-01-01T12:00:00.000Z",
            checkOutDatetime: "2024-01-05T10:00:00.000Z",
            status: "COMPLETED",
            createdAt: "2023-12-15T00:00:00.000Z",
            updatedAt: "2024-01-05T10:00:00.000Z",
          },
        ],
        pagination: {
          page: 1,
          limit: 20,
          totalItems: 1,
          totalPages: 1,
        },
      };

      mockGetByApartmentId.mockResolvedValue(mockPaginatedResponse);

      const res = await testApp.request(
        `/reservations/apartment/${VALID_APARTMENT_ID}?history=true`,
        {
          headers: { Authorization: MOCK_JWT },
        },
      );

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.data.length).toBe(1);
      expect(body.data[0].guestName).toBe("Jane Smith");

      expect(mockGetByApartmentId).toHaveBeenCalledWith(
        expect.any(Object),
        VALID_APARTMENT_ID,
        expect.objectContaining({
          history: true,
        }),
      );
    });

    it("should allow admin access via apartmentGuard(true)", async () => {
      setupSuccessfulGuards("admin", "admin-uuid-1234");

      mockGetByApartmentId.mockResolvedValue({
        data: [],
        pagination: { page: 1, limit: 20, totalItems: 0, totalPages: 0 },
      });

      const res = await testApp.request(
        `/reservations/apartment/${VALID_APARTMENT_ID}`,
        {
          headers: { Authorization: MOCK_JWT },
        },
      );

      expect(res.status).toBe(200);
      expect(mockGetApartmentById).not.toHaveBeenCalled();
    });

    it("should return 403 when host tries to view another host's apartment reservations", async () => {
      mockGetApartmentById.mockResolvedValue({
        id: VALID_APARTMENT_ID,
        ownerId: "other-host-uuid",
      });

      const res = await testApp.request(
        `/reservations/apartment/${VALID_APARTMENT_ID}`,
        {
          headers: { Authorization: MOCK_JWT },
        },
      );

      expect(res.status).toBe(403);

      const body: any = await res.json();
      expect(body.success).toBe(false);
      expect(body.error.code).toBe("FORBIDDEN_APARTMENT_ACCESS");
      expect(body.error.message).toMatch(/do not have access/);
    });
  });

  describe("POST /reservations", () => {
    it("should return VALIDATION_ERROR with body-qualified details for a bad body", async () => {
      setupSuccessfulGuards("host");

      const res = await testApp.request("/reservations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: MOCK_JWT,
        },
        body: JSON.stringify({}),
      });

      expect(res.status).toBe(400);
      const body: any = await res.json();
      expect(body.success).toBe(false);
      expect(body.error.code).toBe("VALIDATION_ERROR");
      expect(body.error.details.length).toBeGreaterThan(0);
      expect(body.error.details[0].field).toMatch(/^body\./);
    });

    it("should create a reservation successfully for apartment owner", async () => {
      mockAssertApartmentOwnership.mockResolvedValue(undefined);
      mockAssertNoOverlappingReservation.mockResolvedValue(undefined); // <-- Pass overlap assertion

      const input = {
        apartmentId: VALID_APARTMENT_ID,
        guestName: "Jane Smith",
        guestEmail: "jane@example.com",
        checkInDatetime: "2026-09-01T14:00:00.000Z",
        checkOutDatetime: "2026-09-05T10:00:00.000Z",
        status: "PENDING_PROOF",
        numberOfGuests: 2,
        totalPriceCents: 15000,
      };

      const mockCreatedReservation = {
        id: VALID_RESERVATION_ID,
        ...input,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      mockCreate.mockResolvedValue(mockCreatedReservation);

      const res = await testApp.request("/reservations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: MOCK_JWT,
        },
        body: JSON.stringify(input),
      });

      expect(res.status).toBe(201);
      const data = await res.json();
      expect(data.id).toBe(VALID_RESERVATION_ID);
      expect(data.guestName).toBe("Jane Smith");
    });

    it("should return 404 when creating a reservation for unowned apartment", async () => {
      mockAssertApartmentOwnership.mockRejectedValueOnce(
        apartmentErrors.notFound({ apartmentId: VALID_APARTMENT_ID }),
      );

      const input = {
        apartmentId: VALID_APARTMENT_ID,
        guestName: "Jane Smith",
        checkInDatetime: "2026-09-01T14:00:00.000Z",
        checkOutDatetime: "2026-09-05T10:00:00.000Z",
      };

      const res = await testApp.request("/reservations", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: MOCK_JWT,
        },
        body: JSON.stringify(input),
      });

      expect(res.status).toBe(404);

      const body: any = await res.json();
      expect(body.success).toBe(false);
      expect(body.error.code).toBe("APARTMENT_NOT_FOUND");
      expect(body.error.message).toBe("Apartment does not exist.");

      expect(mockCreate).not.toHaveBeenCalled();
    });
  });

  describe("PATCH /reservations/:id", () => {
    it("should update a reservation successfully", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });

      const updatePayload = { guestName: "Updated Guest Name" };

      mockUpdate.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
        guestName: "Updated Guest Name",
        checkInDatetime: new Date().toISOString(),
        checkOutDatetime: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const res = await testApp.request(
        `/reservations/${VALID_RESERVATION_ID}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: MOCK_JWT,
          },
          body: JSON.stringify(updatePayload),
        },
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.guestName).toBe("Updated Guest Name");
    });
  });

  describe("DELETE /reservations/:id", () => {
    it("should delete a reservation successfully", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });

      mockDelete.mockResolvedValue({
        success: true,
        id: VALID_RESERVATION_ID,
      });

      const res = await testApp.request(
        `/reservations/${VALID_RESERVATION_ID}`,
        {
          method: "DELETE",
          headers: { Authorization: MOCK_JWT },
        },
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.id).toBe(VALID_RESERVATION_ID);
    });

    it("should return 404 if reservation to delete does not exist", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });

      mockDelete.mockResolvedValue(null);

      const res = await testApp.request(
        `/reservations/${VALID_RESERVATION_ID}`,
        {
          method: "DELETE",
          headers: { Authorization: MOCK_JWT },
        },
      );

      expect(res.status).toBe(404);

      const body: any = await res.json();
      expect(body.success).toBe(false);
      expect(body.error.code).toBe("RESERVATION_NOT_FOUND");
      expect(body.error.message).toBe("Reservation does not exist.");
    });
  });

  describe("GET /reservations/:id", () => {
    it("should return the reservation with its inspection for the owner", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });

      const mockReservation = {
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
        guestName: "John Doe",
        guestEmail: "john@example.com",
        checkInDatetime: "2026-09-01T14:00:00.000Z",
        checkOutDatetime: "2026-09-05T10:00:00.000Z",
        status: "PENDING_PROOF",
        inspection: null,
        createdAt: "2026-08-01T00:00:00.000Z",
        updatedAt: "2026-08-01T00:00:00.000Z",
      };

      mockGetByIdWithInspection.mockResolvedValue(mockReservation);

      const res = await testApp.request(
        `/reservations/${VALID_RESERVATION_ID}`,
        { headers: { Authorization: MOCK_JWT } },
      );

      expect(res.status).toBe(200);
      const body: any = await res.json();
      expect(body.guestName).toBe("John Doe");
      expect(body.inspection).toBeNull();

      expect(mockGetByIdWithInspection).toHaveBeenCalledWith(
        expect.any(Object),
        VALID_RESERVATION_ID,
      );
    });

    it("should 404 for a reservation that does not exist", async () => {
      mockGetById.mockResolvedValue(null);

      const res = await testApp.request(
        `/reservations/${VALID_RESERVATION_ID}`,
        { headers: { Authorization: MOCK_JWT } },
      );

      expect(res.status).toBe(404);

      const body: any = await res.json();
      expect(body.success).toBe(false);
      expect(body.error.code).toBe("RESERVATION_NOT_FOUND");

      // The lookup must short-circuit: no ownership check and no second read.
      expect(mockAssertApartmentOwnership).not.toHaveBeenCalled();
      expect(mockGetByIdWithInspection).not.toHaveBeenCalled();
    });

    it("should 403 when the reservation belongs to another host", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });
      mockAssertApartmentOwnership.mockRejectedValueOnce(
        new ForbiddenException({
          code: "FORBIDDEN_APARTMENT_ACCESS",
          message: "You do not have access to this apartment.",
          meta: { origin: "DOMAIN", apartmentId: VALID_APARTMENT_ID },
        }),
      );

      const res = await testApp.request(
        `/reservations/${VALID_RESERVATION_ID}`,
        { headers: { Authorization: MOCK_JWT } },
      );

      expect(res.status).toBe(403);

      const body: any = await res.json();
      expect(body.success).toBe(false);
      expect(body.error.code).toBe("FORBIDDEN_APARTMENT_ACCESS");

      expect(mockGetByIdWithInspection).not.toHaveBeenCalled();
    });
  });

  describe("GET /reservations/:id/photos", () => {
    /** A shot carrying one active image — the shape the dialog renders. */
    const photoShots = () => [
      {
        id: "220e8400-e29b-41d4-a716-446655440000",
        apartmentId: VALID_APARTMENT_ID,
        roomLocation: "ENTRANCE_HALLWAY",
        shotType: "CLOSEUP",
        title: "Front door",
        instructions: "Photograph the lock",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        assets: [],
        images: [
          {
            id: "330e8400-e29b-41d4-a716-446655440000",
            apartmentId: VALID_APARTMENT_ID,
            shotId: "220e8400-e29b-41d4-a716-446655440000",
            reservationId: VALID_RESERVATION_ID,
            type: "checkin_state",
            storageKey: "reservations/1/front-door.jpg",
            uploadedAt: "2026-01-02T10:00:00.000Z",
            status: "active",
            deletedAt: null,
          },
        ],
      },
    ];

    it("should return the submitted photos for the reservation's owner", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });
      mockGetProofPhotos.mockResolvedValue(photoShots());

      const res = await testApp.request(
        `/reservations/${VALID_RESERVATION_ID}/photos`,
        { headers: { Authorization: MOCK_JWT } },
      );

      expect(res.status).toBe(200);

      const body: any = await res.json();
      expect(Array.isArray(body)).toBe(true);
      expect(body).toHaveLength(1);
      // The storage key is what the dialog turns into an image URL — if the route's
      // schema dropped it, the response would be a list of empty cards.
      expect(body[0].images[0].storageKey).toBe(
        "reservations/1/front-door.jpg",
      );

      expect(mockGetProofPhotos).toHaveBeenCalledWith(
        expect.any(Object),
        VALID_RESERVATION_ID,
      );
      // Resolved once, by the shared front half — not re-read for the photos.
      expect(mockGetById).toHaveBeenCalledTimes(1);
    });

    it("should return an empty list for a reservation with no photos", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });
      mockGetProofPhotos.mockResolvedValue([]);

      const res = await testApp.request(
        `/reservations/${VALID_RESERVATION_ID}/photos`,
        { headers: { Authorization: MOCK_JWT } },
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual([]);
    });

    it("should 404 for a reservation that does not exist", async () => {
      mockGetById.mockResolvedValue(null);

      const res = await testApp.request(
        `/reservations/${VALID_RESERVATION_ID}/photos`,
        { headers: { Authorization: MOCK_JWT } },
      );

      expect(res.status).toBe(404);

      const body: any = await res.json();
      expect(body.error.code).toBe("RESERVATION_NOT_FOUND");

      // Same short-circuit as the detail route: no ownership check, no photo read.
      expect(mockAssertApartmentOwnership).not.toHaveBeenCalled();
      expect(mockGetProofPhotos).not.toHaveBeenCalled();
    });

    it("should 403 when the reservation belongs to another host", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });
      mockAssertApartmentOwnership.mockRejectedValueOnce(
        new ForbiddenException({
          code: "FORBIDDEN_APARTMENT_ACCESS",
          message: "You do not have access to this apartment.",
          meta: { origin: "DOMAIN", apartmentId: VALID_APARTMENT_ID },
        }),
      );

      const res = await testApp.request(
        `/reservations/${VALID_RESERVATION_ID}/photos`,
        { headers: { Authorization: MOCK_JWT } },
      );

      expect(res.status).toBe(403);

      const body: any = await res.json();
      expect(body.error.code).toBe("FORBIDDEN_APARTMENT_ACCESS");

      expect(mockGetProofPhotos).not.toHaveBeenCalled();
    });
  });

  describe("GET /reservations/:id/reference-photos", () => {
    const references = () =>
      testApp.request(`/reservations/${VALID_RESERVATION_ID}/reference-photos`, {
        headers: { Authorization: MOCK_JWT },
      });

    it("should return the previous stay's photo for each shot", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });
      mockGetReferencePhotos.mockResolvedValue({
        photos: [
          {
            shotId: "220e8400-e29b-41d4-a716-446655440000",
            storageKey: "reservations/0/front-door.jpg",
            downloadUrl: "https://r2.example/signed/front-door.jpg",
          },
        ],
      });

      const res = await references();

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        photos: [
          {
            shotId: "220e8400-e29b-41d4-a716-446655440000",
            storageKey: "reservations/0/front-door.jpg",
            downloadUrl: "https://r2.example/signed/front-door.jpg",
          },
        ],
      });

      // The last argument is the reservation the reference read is scoped to; the
      // test harness supplies no `s3` / `r2BucketName`, and the service is mocked.
      expect(mockGetReferencePhotos.mock.calls[0][3]).toBe(VALID_RESERVATION_ID);
    });

    it("should answer an empty list, not a 404, when there is no previous stay", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });
      mockGetReferencePhotos.mockResolvedValue({ photos: [] });

      const res = await references();

      // D25: "no previous stay" is a real answer the client renders without an
      // overlay, not a missing resource.
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ photos: [] });
    });

    it("should 404 for a reservation that does not exist", async () => {
      mockGetById.mockResolvedValue(null);

      const res = await references();

      expect(res.status).toBe(404);

      const body: any = await res.json();
      expect(body.error.code).toBe("RESERVATION_NOT_FOUND");

      expect(mockGetReferencePhotos).not.toHaveBeenCalled();
    });

    it("should 403 when the reservation belongs to another host", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });
      mockAssertApartmentOwnership.mockRejectedValueOnce(
        new ForbiddenException({
          code: "FORBIDDEN_APARTMENT_ACCESS",
          message: "You do not have access to this apartment.",
          meta: { origin: "DOMAIN", apartmentId: VALID_APARTMENT_ID },
        }),
      );

      const res = await references();

      expect(res.status).toBe(403);

      const body: any = await res.json();
      expect(body.error.code).toBe("FORBIDDEN_APARTMENT_ACCESS");

      expect(mockGetReferencePhotos).not.toHaveBeenCalled();
    });
  });

  describe("POST /reservations/:id/photos/approve", () => {
    const approve = () =>
      testApp.request(`/reservations/${VALID_RESERVATION_ID}/photos/approve`, {
        method: "POST",
        headers: { Authorization: MOCK_JWT },
      });

    it("should return the reservation, now approved and covered", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });
      mockApprovePhotos.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
        guestName: "John Doe",
        checkInDatetime: "2026-12-10T15:00:00.000Z",
        checkOutDatetime: "2026-12-14T10:00:00.000Z",
        status: "COVERED",
        photosApproved: true,
        hasPhotoProof: true,
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
      });

      const res = await approve();

      expect(res.status).toBe(200);

      const body: any = await res.json();
      expect(body.status).toBe("COVERED");
      expect(body.photosApproved).toBe(true);

      expect(mockApprovePhotos).toHaveBeenCalledWith(
        expect.any(Object),
        VALID_RESERVATION_ID,
      );
    });

    it("should 404 for a reservation that does not exist", async () => {
      mockGetById.mockResolvedValue(null);

      const res = await approve();

      expect(res.status).toBe(404);

      const body: any = await res.json();
      expect(body.error.code).toBe("RESERVATION_NOT_FOUND");

      // Same short-circuit as the two reads: nothing is written for a row that is not there.
      expect(mockAssertApartmentOwnership).not.toHaveBeenCalled();
      expect(mockApprovePhotos).not.toHaveBeenCalled();
    });

    it("should 409 when the apartment's shots are not all photographed", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });
      mockApprovePhotos.mockRejectedValue(
        reservationErrors.photosIncomplete({
          id: VALID_RESERVATION_ID,
          missing: ["220e8400-e29b-41d4-a716-446655440000"],
        }),
      );

      const res = await approve();

      expect(res.status).toBe(409);

      const body: any = await res.json();
      expect(body.success).toBe(false);
      expect(body.error.code).toBe("PHOTOS_INCOMPLETE");
    });

    it("should 403 when the reservation belongs to another host", async () => {
      mockGetById.mockResolvedValue({
        id: VALID_RESERVATION_ID,
        apartmentId: VALID_APARTMENT_ID,
      });
      mockAssertApartmentOwnership.mockRejectedValueOnce(
        new ForbiddenException({
          code: "FORBIDDEN_APARTMENT_ACCESS",
          message: "You do not have access to this apartment.",
          meta: { origin: "DOMAIN", apartmentId: VALID_APARTMENT_ID },
        }),
      );

      const res = await approve();

      expect(res.status).toBe(403);

      const body: any = await res.json();
      expect(body.error.code).toBe("FORBIDDEN_APARTMENT_ACCESS");

      expect(mockApprovePhotos).not.toHaveBeenCalled();
    });
  });
});

describe("guest access via ?accessId= on PATCH /reservations/{id}", () => {
  const GRANT = {
    scope: "inspection_proof",
    apartmentId: VALID_APARTMENT_ID,
    reservationId: VALID_RESERVATION_ID,
  };

  const owner = {
    id: VALID_USER_ID,
    authId: VALID_USER_ID,
    role: "host",
    status: "confirmed",
  };

  const patchWithToken = (body: unknown) =>
    testApp.request(`/reservations/${VALID_RESERVATION_ID}?accessId=good`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveByToken.mockResolvedValue(GRANT);
    mockResolveApartmentOwner.mockResolvedValue(owner);
    mockUpdate.mockResolvedValue({
      id: VALID_RESERVATION_ID,
      status: "COVERED",
    });
  });

  it("allows the one field the guide's submit chain sends", async () => {
    const res = await patchWithToken({ hasPhotoProof: true });

    expect(res.status).toBe(200);
  });

  it("refuses COVERED through a link, so the approval lock cannot be bypassed", async () => {
    const res = await patchWithToken({ hasPhotoProof: true, status: "COVERED" });

    // D17: the host's approval is the ONLY path to COVERED. A link holder who could
    // still write the status would walk straight around the lock.
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("refuses a date move with 400 and writes nothing", async () => {
    const res = await patchWithToken({
      checkInDatetime: "2026-01-01T00:00:00.000Z",
    });

    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("VALIDATION_ERROR");
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("refuses a status outside COVERED with 400", async () => {
    const res = await patchWithToken({ status: "DISPUTED" });

    expect(res.status).toBe(400);
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
