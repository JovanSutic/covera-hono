import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  integer,
  boolean,
  pgEnum,
  index,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { apartments } from "./apartments";
import { inspections } from "./inspections";
import { apartmentImages } from "./apartment-images";
import { createInsertSchema, createSelectSchema } from "drizzle-zod";

export const reservationStatusEnum = pgEnum("reservation_status", [
  "PENDING_PROOF",
  "COVERED",
  "DISPUTED",
  "RESOLVED",
  "CLOSED",
]);

export const reservations = pgTable(
  "reservations",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    apartmentId: uuid("apartment_id")
      .notNull()
      .references(() => apartments.id, { onDelete: "cascade" }),

    platformReservationId: varchar("platform_reservation_id", { length: 255 }),

    guestName: varchar("guest_name", { length: 255 }).notNull(),
    guestEmail: varchar("guest_email", { length: 255 }),

    checkInDatetime: timestamp("check_in_datetime", {
      withTimezone: true,
    }).notNull(),
    checkOutDatetime: timestamp("check_out_datetime", {
      withTimezone: true,
    }).notNull(),

    // Optional alternative check-in / check-out timestamps (e.g., early check-in, late check-out)
    alternativeCheckInDatetime: timestamp("alternative_check_in_datetime", {
      withTimezone: true,
    }),
    alternativeCheckOutDatetime: timestamp("alternative_check_out_datetime", {
      withTimezone: true,
    }),

    // Indicates whether the reservation inspection photo requirements have been satisfied
    hasPhotoProof: boolean("has_photo_proof").default(false).notNull(),

    // D6/D7 (feature 58): the host's photo approval. While this is false and the
    // effective check-in has not passed, photos may be taken and retaken; it is the
    // ONLY path to COVERED. One-way: there is no un-approve, so no timestamp and no
    // actor column — both would be state the retake window would have to handle.
    photosApproved: boolean("photos_approved").default(false).notNull(),

    status: reservationStatusEnum("status").default("PENDING_PROOF").notNull(),

    proofWindowHours: integer("proof_window_hours").default(4).notNull(),

    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_reservations_apartment").on(table.apartmentId),
    index("idx_reservations_status").on(table.status),
    index("idx_reservations_dates").on(
      table.apartmentId,
      table.checkInDatetime,
      table.checkOutDatetime,
    ),
  ],
);

export const reservationsRelations = relations(
  reservations,
  ({ one, many }) => ({
    apartment: one(apartments, {
      fields: [reservations.apartmentId],
      references: [apartments.id],
    }),
    inspection: one(inspections, {
      fields: [reservations.id],
      references: [inspections.reservationId],
    }),
    images: many(apartmentImages),
  }),
);

export type Reservation = typeof reservations.$inferSelect;
export type NewReservation = typeof reservations.$inferInsert;

export const SelectReservationSchema = createSelectSchema(reservations);
export const InsertReservationSchema = createInsertSchema(reservations);
