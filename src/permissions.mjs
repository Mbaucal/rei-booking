import { fail, requireRole } from "./security.mjs";

// What the owner may give to an account or take from it. The value is what a
// reception account has until its owner chooses otherwise. The page names the
// same choices in public/permissions.js.
export const RECEPTION_PERMISSIONS = Object.freeze({
  calendar: true,
  bookings: true,
  earlierDays: false,
  prices: true,
  clients: true,
  vouchers: true,
  packages: true,
  refunds: true,
  salesHistory: false,
  stars: true,
  treatments: false,
  teamHours: false,
  reports: false,
});
// These count only together with any one of the permissions beside them.
export const PERMISSION_NEEDS = Object.freeze({
  bookings: ["calendar"],
  prices: ["bookings"],
  refunds: ["vouchers", "packages"],
  salesHistory: ["vouchers", "packages"],
  stars: ["calendar", "vouchers", "packages"],
});
const subjects = {
  calendar: "the calendar",
  bookings: "adding or changing bookings",
  earlierDays: "earlier days",
  prices: "changing prices",
  clients: "the client list",
  vouchers: "gift voucher sales",
  packages: "massage package sales",
  refunds: "voids and refunds",
  salesHistory: "earlier sales and totals",
  stars: "stars",
  treatments: "changing treatments",
  teamHours: "working hours",
  reports: "reports",
};

/** Every permission of an account: the saved choice, or else the usual one. */
export function receptionPermissions(saved = null) {
  const chosen = saved ? JSON.parse(saved) : {};
  return Object.fromEntries(
    Object.entries(RECEPTION_PERMISSIONS).map(([key, usual]) => [
      key,
      typeof chosen[key] === "boolean" ? chosen[key] : usual,
    ]),
  );
}

/** The current permissions with the owner's changes. */
export function permissionsInput(input, current) {
  const changes =
    input && typeof input === "object" && !Array.isArray(input)
      ? Object.entries(input)
      : [];
  if (
    !changes.length ||
    changes.some(
      ([key, value]) =>
        !Object.hasOwn(RECEPTION_PERMISSIONS, key) ||
        typeof value !== "boolean",
    )
  )
    fail(400, "Choose what this account may do.");
  return { ...current, ...Object.fromEntries(changes) };
}

/** The owner may do everything, a therapist nothing of this. */
export const can = (user, key) =>
  user.role === "owner" ||
  (user.role === "reception" &&
    (user.permissions ?? RECEPTION_PERMISSIONS)[key] === true &&
    (!PERMISSION_NEEDS[key] ||
      PERMISSION_NEEDS[key].some((needed) => can(user, needed))));

export const refusePermission = (key) =>
  fail(
    403,
    `Your account has no access to ${subjects[key]}. The owner can change that.`,
  );

/** Any one of the named permissions is enough. */
export function requirePermission(user, ...keys) {
  requireRole(user, "owner", "reception");
  if (!keys.some((key) => can(user, key))) refusePermission(keys[0]);
}
