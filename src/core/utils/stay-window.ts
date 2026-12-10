import { and, eq, exists, lt, sql } from "drizzle-orm";

import { apartmentImages, reservations } from "@/db";
import type { Variables } from "@/types";

/**
 * The instant a stay actually begins, and the one answer to "has it started yet".
 *
 * D14/D18/D24 (feature 58). The frontend's `getProofWindowState` resolves the same
 * value with the same precedence, and the two must agree: the guide hides the camera
 * on the client's answer while the API refuses the upload on this one, so a
 * disagreement is a control that offers an action the server rejects.
 *
 * `||` and not `??`: an empty-string alternative is a value the column can hold, and
 * it must fall through to the plain check-in rather than parse as epoch 0.
 */
export function effectiveCheckIn(record: {
  checkInDatetime: Date | string;
  alternativeCheckInDatetime?: Date | string | null;
}): Date {
  const source = record.alternativeCheckInDatetime || record.checkInDatetime;

  return source instanceof Date ? source : new Date(source);
}

/** True once `now` has reached the stay's effective check-in (D14, D18). */
export function hasCheckInPassed(
  record: {
    checkInDatetime: Date | string;
    alternativeCheckInDatetime?: Date | string | null;
  },
  now: Date,
): boolean {
  return now.getTime() >= effectiveCheckIn(record).getTime();
}

/**
 * The most recent stay at `apartmentId` that ended before `before` AND actually
 * collected a check-in photo.
 *
 * D24 (feature 58). Lifted verbatim from `incidentsService.getBaselinePhotos`, which
 * asked the same question for one asset on the field page. Two copies of this
 * predicate is how the field page and the inspection guide end up disagreeing about
 * which stay is "last time" — and the disagreement would be invisible, because both
 * would return a plausible photo.
 *
 * The COALESCE is the repo's standard "effective check-out": an alternative checkout
 * only counts when it is a real date (`> 1970-01-02`), which is how the column
 * distinguishes "unset" from "set to epoch". Ordering DESC then LIMIT 1 is what makes
 * it the MOST RECENT such stay rather than any of them.
 */
export async function findPreviousStayId(
  db: Variables["db"],
  apartmentId: string,
  before: Date,
): Promise<string | null> {
  const [previous] = await db
    .select({ id: reservations.id })
    .from(reservations)
    .where(
      and(
        eq(reservations.apartmentId, apartmentId),
        lt(
          sql`COALESCE(
            CASE WHEN ${reservations.alternativeCheckOutDatetime} > '1970-01-02'::timestamptz
                 THEN ${reservations.alternativeCheckOutDatetime}
                 ELSE NULL END,
            ${reservations.checkOutDatetime}
          )`,
          before.toISOString(),
        ),
        exists(
          db
            .select({ one: sql`1` })
            .from(apartmentImages)
            .where(
              and(
                eq(apartmentImages.reservationId, reservations.id),
                eq(apartmentImages.status, "active"),
                eq(apartmentImages.type, "checkin_state"),
              ),
            ),
        ),
      ),
    )
    .orderBy(
      sql`COALESCE(
        CASE WHEN ${reservations.alternativeCheckOutDatetime} > '1970-01-02'::timestamptz
             THEN ${reservations.alternativeCheckOutDatetime}
             ELSE NULL END,
        ${reservations.checkOutDatetime}
      ) DESC`,
    )
    .limit(1);

  return previous?.id ?? null;
}
