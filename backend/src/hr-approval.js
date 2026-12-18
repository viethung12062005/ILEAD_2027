/* HR Approval letter rule, one place for the backend and (through GET /api/registration/config) the website.
   Only the newbie profile needs the signed letter, keyed on the option values of the role question: Vietnam form (registrationForm.roles)
   and IDG form (registrationForm.idg.roles, the same value as idg newbieRole). IDG uploads it with the form. The Vietnam registration never
   waits for it: the delegate sends it after the pass e-mail, as a reply to it (the hr_approval* upload kinds stay accepted for pages cached
   from before and for files the admin adds). */
export const HR_APPROVAL_ROLES = { vn: ["Newbie (less than 3 months)"], idg: ["Newbie"] };
export const HR_APPROVAL_TEMPLATE_URL = "https://docs.google.com/document/d/1CLxkgNwstoKXk0jVV868TLyE6r8VthkSF2wo133XbOI/edit?tab=t.0";
/* delegateType: "idg" for the IDG form, anything else is the Vietnam form. */
export const hrApprovalRequired = (role, delegateType) => HR_APPROVAL_ROLES[delegateType === "idg" ? "idg" : "vn"].includes(String(role || ""));
/* Upload kind of person 1, 2 or 3 of a registration (2 and 3 exist only in a Vietnam group of 3). */
export const hrKindOf = (person) => (person > 1 ? `hr_approval_${person}` : "hr_approval");
export const HR_KINDS = [hrKindOf(1), hrKindOf(2), hrKindOf(3)];
/* Whether the pass e-mail has to ask for the letter (Vietnam only): the person at this position (1 = the delegate, 2 and 3 = the members of a
   group) of a stored form is a newbie; without a position, whether anyone is. */
export function needsHrLetter(data, delegateType, position) {
  if (delegateType === "idg") return false;
  const people = [data || {}, ...(Array.isArray(data?.members) ? data.members : [])];
  return (position ? [people[position - 1]] : people).some((p) => hrApprovalRequired(p?.role, "vn"));
}
