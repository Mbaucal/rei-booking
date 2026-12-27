import { fail, requireRole } from "./security.mjs";

// What the owner may give to a reception account or take from it. The value is
// what the account has until its owner chooses otherwise. The page names the
// same choices in public/permissions.js.
export const RECEPTION_PERMISSIONS = Object.freeze({
  earlierDays: false,
  prices: true,
  vouchers: true,
  packages: true,
  refunds: true,
  salesHistory: false,
  treatments: false,
  teamHours: false,
  reports: false,
});
const subjects = {
  earlierDays: "earlier days",
  prices: "changing prices",
  vouchers: "gift voucher sales",
  packages: "massage package sales",
  refunds: "voids and refunds",
  salesHistory: "earlier sales and totals",
  treatments: "changing treatments",
  teamHours: "working hours",
  reports: "reports",
};

/** Every permission of a reception account: the saved choice, or else the usual one. */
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
    (user.permissions ?? RECEPTION_PERMISSIONS)[key] === true);

export const refusePermission = (key) =>
  fail(
    403,
    `Your account has no access to ${subjects[key]}. The owner can change that.`,
  );

export function requirePermission(user, key) {
  requireRole(user, "owner", "reception");
  if (!can(user, key)) refusePermission(key);
}
