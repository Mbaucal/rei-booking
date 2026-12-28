import {
  can,
  permissionNeeds,
  receptionPermissions,
  starredPermissions,
} from "./permissions.js";

// The switches of an account and of a permission made by the owner: the same
// choices, with the same words. “Starred only” has fewer of them, under names of
// their own, so that both kinds fit into one form.
const groups = [
  [
    "Calendar",
    [
      [
        "calendar",
        "Calendar",
        "See the schedule with clients, therapists and rooms.",
      ],
      [
        "bookings",
        "Add and change bookings",
        "Book, move and cancel, block time, and take vouchers and packages as payment.",
      ],
      [
        "prices",
        "Change prices and discounts",
        "When off, a booking takes its price from the treatment list.",
      ],
      [
        "earlierDays",
        "Earlier days",
        "Open and correct days before today, and see clients’ earlier visits.",
      ],
    ],
  ],
  [
    "Clients",
    [
      [
        "clients",
        "Client list",
        "Open client profiles with contacts, notes and visits, and add clients.",
      ],
    ],
  ],
  [
    "Sales",
    [
      [
        "vouchers",
        "Gift vouchers",
        "Sell, find, send and correct vouchers, and edit their design.",
      ],
      [
        "packages",
        "Massage packages",
        "Sell packages, share them and record visits.",
      ],
      [
        "refunds",
        "Void and refund",
        "Take back a sold voucher or package, with a reason.",
      ],
      [
        "salesHistory",
        "Earlier sales and totals",
        "See every earlier sale, finished packages and how much was sold.",
      ],
    ],
  ],
  [
    "Salon",
    [
      [
        "stars",
        "Stars",
        "See and set the star that shows something to a “Starred only” account.",
      ],
      [
        "treatments",
        "Edit treatments",
        "Add treatments and change their duration, price and colour.",
      ],
      [
        "teamHours",
        "Working hours and days off",
        "Change when each team member works.",
      ],
      [
        "reports",
        "Reports",
        "See and download earnings and bonuses for any period.",
      ],
    ],
  ],
];
const kinds = { reception: receptionPermissions, starred: starredPermissions },
  names = (kind) =>
    Object.keys(kinds[kind]).map((key) => [
      key,
      kind === "reception" ? key : `${kind}-${key}`,
    ]);

export function permissionSwitches(chosen, kind = "reception") {
  const values = chosen ?? kinds[kind],
    own = Object.fromEntries(names(kind));
  return groups
    .map(([title, items]) => [title, items.filter(([key]) => own[key])])
    .filter(([, items]) => items.length)
    .map(
      ([title, items]) =>
        `<fieldset class="permission-group"><legend>${title}</legend>${items
          .map(([key, label, hint]) => {
            const id = `permission-${own[key]}`;
            return `<label class="permission"><strong id="${id}">${label}</strong><input type="checkbox" role="switch" name="${own[key]}" aria-labelledby="${id}" aria-describedby="${id}-hint" ${values[key] ? "checked" : ""}><span class="hint" id="${id}-hint">${hint}</span></label>`;
          })
          .join("")}</fieldset>`,
    )
    .join("");
}

export const readPermissionSwitches = (form, kind = "reception") =>
  Object.fromEntries(
    names(kind).map(([key, name]) => [key, form.elements[name].checked]),
  );

/**
 * Without the calendar there is nothing to book, and without vouchers and
 * packages nothing to refund. Such a choice is kept, and counts again together
 * with the one it needs.
 */
export function updatePermissionSwitches(
  form,
  busy = false,
  kind = "reception",
) {
  const user = {
    role: "reception",
    permissions: { calendar: true, ...readPermissionSwitches(form, kind) },
  };
  for (const [key, name] of names(kind))
    if (permissionNeeds[key])
      form.elements[name].disabled =
        busy || !permissionNeeds[key].some((other) => can(user, other));
}

/** What a permission opens, in the words of its switches. */
export function permissionNames(permissions) {
  const user = { role: "reception", permissions };
  return groups.flatMap(([, items]) =>
    items.filter(([key]) => can(user, key)).map(([, label]) => label),
  );
}
