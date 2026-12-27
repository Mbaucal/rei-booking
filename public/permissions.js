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

/** Whose booking it is, and its price, is not for the eyes of a therapist. */
export const seesClients = (role) =>
  ["owner", "reception", "starred"].includes(role);

const roleNames = {
  owner: "Owner",
  reception: "Reception",
  therapist: "Therapist",
  starred: "Starred only",
};
/** What an account has, in one or two words: the owner's own name for it first. */
export const accountRole = ({ role, permissionName }) =>
  permissionName || roleNames[role] || role;
