// What the owner may give to an account or take from it. The value is what a
// reception account has until its owner chooses otherwise. The server decides on
// every request (src/permissions.mjs); the page leaves out what it would refuse.
export const receptionPermissions = {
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
};
// The same for an account with “Starred only”. It sees everything that has a
// star, on every day, and nothing else. This is what it may do with it.
export const starredPermissions = {
  bookings: true,
  prices: true,
  clients: true,
  vouchers: true,
  packages: true,
  refunds: true,
  treatments: true,
  teamHours: true,
  reports: true,
};
// These count only together with any one of the permissions beside them.
export const permissionNeeds = {
  bookings: ["calendar"],
  prices: ["bookings"],
  refunds: ["vouchers", "packages"],
  salesHistory: ["vouchers", "packages"],
  stars: ["calendar", "vouchers", "packages"],
};

export const can = (user, key) =>
  user?.role === "owner" ||
  (user?.role === "reception" &&
    (user.permissions ?? receptionPermissions)[key] === true &&
    (!permissionNeeds[key] ||
      permissionNeeds[key].some((needed) => can(user, needed))));

const roleNames = {
  owner: "Owner",
  reception: "Reception",
  therapist: "Therapist",
  starred: "Starred only",
};
/** What an account has, in one or two words: the owner's own name for it first. */
export const accountRole = ({ role, permissionName, starredOnly }) =>
  permissionName || roleNames[starredOnly ? "starred" : role] || role;
