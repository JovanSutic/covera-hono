import {
  pgTable,
  pgEnum,
  uuid,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import {
  createInsertSchema,
  createSelectSchema,
} from "drizzle-zod";

import { users } from "./users";
import { locations } from "./locations";
import { apartmentShots } from "./apartment-shots";
import { apartmentImages } from "./apartment-images";

export const currencyEnum = pgEnum("currency", [
  "EUR",
  "USD",
  "GBP",
  "RSD",
  "CHF",
  "CAD",
  "AUD",
]);

export const apartments = pgTable("apartments", {
  id: uuid("id")
    .defaultRandom()
    .primaryKey(),

  owner: uuid("owner")
    .notNull()
    .references(() => users.id),

  location: uuid("location")
    .notNull()
    .references(() => locations.id),

  name: text("name")
    .notNull(),

  address: text("address")
    .notNull(),

  currency: currencyEnum("currency")
    .default("EUR")
    .notNull(),

  externalId: text("external_id"),

  /**
   * D1 (pre-launch prep): the check-in and check-out times belong to the APARTMENT, not
   * to each reservation. Before this, the same 15:00 was retyped on every reservation in
   * the apartment and was free to disagree with itself.
   *
   * `text` in `HH:MM`, not a `time` column: `HH:MM` is exactly what `<input type="time">`
   * reads and writes, and it round-trips through JSON unchanged. A `time` column reaches
   * the client as `15:00:00`, which every consumer would then have to slice (R3).
   *
   * Wall-clock local time. There is no zone, deliberately — a check-in time is a
   * house rule, not an instant.
   */
  checkInTime: text("check_in_time")
    .default("15:00")
    .notNull(),

  checkOutTime: text("check_out_time")
    .default("11:00")
    .notNull(),

  createdAt: timestamp("created_at")
    .defaultNow()
    .notNull(),
});

export const apartmentsRelations = relations(apartments, ({ one, many }) => ({
  owner: one(users, {
    fields: [apartments.owner],
    references: [users.id],
  }),
  location: one(locations, {
    fields: [apartments.location],
    references: [locations.id],
  }),
  shots: many(apartmentShots),
  images: many(apartmentImages),
}));

export type Apartment = typeof apartments.$inferSelect;
export type NewApartment = typeof apartments.$inferInsert;
export type Currency = (typeof currencyEnum.enumValues)[number];

export const SelectApartmentSchema = createSelectSchema(apartments);
export const InsertApartmentSchema = createInsertSchema(apartments);