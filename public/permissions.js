// What the owner may give to a reception account or take from it. The value is
// what an account has until its owner chooses otherwise. The server decides on
// every request (src/permissions.mjs); the page leaves out what it would refuse.
export const receptionPermissions = {
  earlierDays: false,
  prices: true,
  vouchers: true,
  packages: true,
  refunds: true,
  salesHistory: false,
  treatments: false,
  teamHours: false,
  reports: false,
};

export const can = (user, key) =>
  user?.role === "owner" ||
  (user?.role === "reception" &&
    (user.permissions ?? receptionPermissions)[key] === true);
