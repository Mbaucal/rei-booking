import {
  permissionNames,
  permissionSwitches,
  readPermissionSwitches,
  updatePermissionSwitches,
} from "./permission-switches.js";

const accounts = (count) => `${count} ${count === 1 ? "account" : "accounts"}`;

/** The permissions made by the owner, below the accounts that can have them. */
export const permissionSetsHTML = (permissions, esc) =>
  `<section class="permission-sets" aria-labelledby="permission-sets-title">
    <h2 class="form-section" id="permission-sets-title">Your permissions</h2>
    <div class="toolbar"><p class="hint">Make a permission with its own name, for example “Weekend desk”, and give it to any account.</p><button class="btn" id="permission-add">+ Permission</button></div>
    ${
      permissions.length
        ? `<div class="table-wrap"><table class="list-table"><thead><tr><th>Name</th><th>Allows</th><th>Given to</th><th></th></tr></thead><tbody>${permissions
            .map(
              (item) =>
                `<tr><td>${esc(item.name)}</td><td class="permission-allows">${esc(permissionNames(item.permissions).join(", ") || "Only the treatment list")}</td><td>${accounts(item.accounts)}</td><td><button class="btn" data-permission="${esc(item.id)}" aria-label="Edit ${esc(item.name)}">Edit</button></td></tr>`,
            )
            .join("")}</tbody></table></div>`
        : ""
    }
  </section>`;

export function permissionFormHTML(item, { esc, errorField }) {
  const given = item?.accounts;
  return `<form id="permission-form" class="account-permissions">
    <label><span>Name</span><input name="name" id="permission-name" maxlength="60" value="${esc(item?.name || "")}" placeholder="Weekend desk" autocomplete="off" required></label>
    ${permissionSwitches(item?.permissions)}
    <p class="hint">${given ? `${accounts(given)} ${given === 1 ? "has" : "have"} this permission. A change applies to ${given === 1 ? "it" : "all of them"} as soon as you save.` : "After saving, choose this permission for an account."}</p>
    ${errorField}
    ${
      item
        ? `<div class="permission-delete"><button class="btn danger" type="button" id="permission-delete" ${given ? 'disabled aria-describedby="permission-delete-hint"' : ""}>Delete permission</button>${given ? '<p class="hint" id="permission-delete-hint">To delete it, first give those accounts another permission.</p>' : ""}</div>`
        : ""
    }
  </form>`;
}

/** Keeps the switches in step, and returns what the form holds. */
export function mountPermissionForm(form) {
  const update = () => updatePermissionSwitches(form);
  form.addEventListener("change", update);
  update();
  return () => ({
    name: form.elements.name.value,
    permissions: readPermissionSwitches(form),
  });
}
