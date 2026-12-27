/* Role based access control for the admin API.
   Roles: owner (shown as "Admin"), promo (OC Promo), dele (OC Dele), fl (OC F&L).
   Every /api/admin/* route must match a rule below; a route with no rule is refused (default deny), so a new route can never
   be left open by forgetting it. The rules are the single place to read who may do what. */

export const ROLES = ["owner", "promo", "dele", "fl"];
export const ROLE_LABEL = { owner: "Admin", promo: "OC Promo", dele: "OC Dele", fl: "OC F&L" };

/* Permission -> roles that hold it. The owner holds every permission. */
export const PERMISSIONS = {
  "dashboard.view": ["promo", "dele", "fl"],
  "dashboard.money": ["promo", "fl"],         // the Finance block on the Dashboard (totals only, read only)
  "orders.view": ["promo", "dele", "fl"],     // list, registration detail, files and documents (read only)
  "orders.export": ["dele", "fl"],            // CSV export
  "orders.manage": ["dele"],                  // approve, unapprove, reject, unreject, cancel, edit, upload files
  "payments.manage": ["fl"],                  // confirm payment and undo it, payment mail, paid mail, adjustments (fines, refunds), finance summary
  "adjustments.view": ["promo", "dele", "fl"],
  "analytics.view": ["promo"],                // visit analytics and UTM links
  "analytics.manage": ["promo"],
  "mail.manage": ["dele"],                    // payment mail template
  "settings.manage": [],                      // owner only
  "users.manage": [],                         // owner only
  "sync.manage": []                           // owner only
};

/* Counts (badges) and "me" are open to any signed-in admin account. */
const ANY = "*";
const P = "[A-Za-z0-9]+";

/* [method, path regex, permission] */
const RULES = [
  ["GET", /^\/api\/admin\/me$/, ANY],
  ["GET", /^\/api\/admin\/counts$/, ANY],
  ["GET", /^\/api\/admin\/dashboard$/, "dashboard.view"],
  ["PUT", /^\/api\/admin\/dashboard-target$/, "settings.manage"],

  ["GET", /^\/api\/admin\/merch-orders$/, "orders.manage"],
  ["POST", new RegExp(`^/api/admin/merch-orders/${P}/cancel$`), "orders.manage"],
  ["POST", new RegExp(`^/api/admin/merch-orders/${P}/confirm$`), "payments.manage"],
  ["GET", new RegExp(`^/api/admin/merch-orders/${P}/proof$`), "payments.manage"],
  ["POST", new RegExp(`^/api/admin/merch-orders/${P}/complete$`), "payments.manage"],
  ["GET", /^\/api\/admin\/merch-combos$/, "orders.manage"],
  ["POST", /^\/api\/admin\/merch-combos$/, "orders.manage"],
  ["PATCH", /^\/api\/admin\/merch-combos\/combo_[a-z0-9]+$/, "orders.manage"],
  ["POST", /^\/api\/admin\/merch-combos\/combo_[a-z0-9]+\/(on|off)$/, "orders.manage"],
  ["GET", /^\/api\/admin\/merch-campaigns$/, "orders.manage"],
  ["POST", /^\/api\/admin\/merch-campaigns$/, "orders.manage"],
  ["PATCH", /^\/api\/admin\/merch-campaigns\/[A-Za-z0-9_]+$/, "orders.manage"],
  ["POST", /^\/api\/admin\/merch-campaigns\/[A-Za-z0-9_]+\/(open|stop|extend|total)$/, "orders.manage"],
  ["GET", /^\/api\/admin\/orders$/, "orders.view"],
  ["GET", /^\/api\/admin\/orders\/export\.csv$/, "orders.export"],
  ["GET", new RegExp(`^/api/admin/orders/${P}$`), "orders.view"],
  ["GET", new RegExp(`^/api/admin/orders/${P}/registration$`), "orders.view"],
  ["GET", new RegExp(`^/api/admin/orders/${P}/files$`), "orders.view"],
  ["GET", /^\/api\/admin\/order-options$/, "orders.manage"],
  ["GET", new RegExp(`^/api/admin/orders/${P}/edit$`), "orders.manage"],
  ["PATCH", new RegExp(`^/api/admin/orders/${P}$`), "orders.manage"],
  ["POST", new RegExp(`^/api/admin/orders/${P}/files/[a-z0-9_]+$`), "orders.manage"],
  ["POST", new RegExp(`^/api/admin/orders/${P}/(approve|unapprove|reject|unreject|cancel|result-mail)$`), "orders.manage"],
  ["POST", new RegExp(`^/api/admin/orders/${P}/members/[123]/result-mail$`), "orders.manage"],
  ["POST", new RegExp(`^/api/admin/orders/${P}/(pic|od-group)$`), "orders.manage"],
  ["GET", /^\/api\/admin\/grading$/, "orders.view"],
  ["PUT", /^\/api\/admin\/grading$/, "orders.manage"],
  /* Mark a mail as sent by hand: the permission of the mail itself is checked per kind in the handler (result mails: orders.manage, payment mails: payments.manage). */
  ["POST", new RegExp(`^/api/admin/orders/${P}/mail-sent$`), ANY],
  ["POST", new RegExp(`^/api/admin/orders/${P}/(confirm|unconfirm|payment-mail|payment-reminder|paid-mail)$`), "payments.manage"],
  ["POST", new RegExp(`^/api/admin/orders/${P}/members/[123]/(confirm|unconfirm|paid-mail)$`), "payments.manage"],

  ["GET", /^\/api\/admin\/finance-summary$/, "payments.manage"],
  ["GET", new RegExp(`^/api/admin/orders/${P}/adjustments$`), "adjustments.view"],
  ["GET", /^\/api\/admin\/adjustments$/, "adjustments.view"],
  /* Finance documents (VAT invoice, VAT adjustment record, refund proof): everyone who sees registrations may open them, only finance adds or removes. */
  ["GET", new RegExp(`^/api/admin/orders/${P}/attachments$`), "orders.view"],
  ["POST", new RegExp(`^/api/admin/orders/${P}/attachments(/[a-z_]+)?$`), "payments.manage"],
  ["DELETE", /^\/api\/admin\/attachments\/att_[0-9a-f]{32}$/, "payments.manage"],
  ["POST", new RegExp(`^/api/admin/orders/${P}/adjustments$`), "payments.manage"],
  ["PATCH", /^\/api\/admin\/adjustments\/[A-Za-z0-9_]+$/, "payments.manage"],
  ["POST", /^\/api\/admin\/adjustments\/[A-Za-z0-9_]+\/(void|notified)$/, "payments.manage"],

  ["GET", /^\/api\/admin\/analytics$/, "analytics.view"],
  ["GET", /^\/api\/admin\/utm-links$/, "analytics.view"],
  ["POST", /^\/api\/admin\/utm-links$/, "analytics.manage"],
  ["PATCH", /^\/api\/admin\/utm-links\/\d{1,12}$/, "analytics.manage"],

  ["GET", /^\/api\/admin\/mail-templates\/[a-z_]{1,40}(\/history)?$/, "mail.manage"],
  ["PUT", /^\/api\/admin\/mail-templates\/[a-z_]{1,40}$/, "mail.manage"],
  ["POST", /^\/api\/admin\/mail-templates\/[a-z_]{1,40}\/(reset|preview|test)$/, "mail.manage"],

  ["GET", /^\/api\/admin\/registration-mode$/, "orders.view"],
  ["PUT", /^\/api\/admin\/registration-mode$/, "orders.manage"],
  /* Registration rounds: open/close a round, its dates and its packages. Same permissions as the registration page mode above:
     every registration reader may look, the registration manager (OC Dele) and the owner may change. */
  ["GET", /^\/api\/admin\/rounds$/, "orders.view"],
  ["GET", /^\/api\/admin\/rounds\/log$/, "orders.view"],
  ["PUT", new RegExp(`^/api/admin/rounds/${P}$`), "orders.manage"],
  ["POST", new RegExp(`^/api/admin/rounds/${P}/reset$`), "orders.manage"],
  ["GET", /^\/api\/admin\/settings$/, "settings.manage"],
  ["PUT", /^\/api\/admin\/settings$/, "settings.manage"],
  ["GET", /^\/api\/admin\/users$/, "users.manage"],
  ["POST", /^\/api\/admin\/users$/, "users.manage"],
  ["PATCH", /^\/api\/admin\/users\/\d+$/, "users.manage"],
  ["GET", /^\/api\/admin\/sync\/status$/, "sync.manage"],
  ["POST", /^\/api\/admin\/sync\/resync$/, "sync.manage"]
];

/* Routes that do their own sign-in. */
const PUBLIC = [["POST", /^\/api\/admin\/login$/]];

export function can(role, permission) {
  if (role === "owner") return true;
  return (PERMISSIONS[permission] || []).includes(role);
}

export function permissionsOf(role) {
  return Object.keys(PERMISSIONS).filter((p) => can(role, p));
}

/* "public" | { permission } | null (no rule: refuse). */
export function ruleFor(method, pathname) {
  if (PUBLIC.some(([m, re]) => m === method && re.test(pathname))) return "public";
  for (const [m, re, perm] of RULES) if (m === method && re.test(pathname)) return { permission: perm };
  return null;
}

export function allowed(role, rule) {
  if (!rule || rule === "public") return rule === "public";
  return rule.permission === ANY || can(role, rule.permission);
}
