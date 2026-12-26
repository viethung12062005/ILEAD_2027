/* Column titles of the Registration tabs: the question as the delegate reads it in the form (web/src/Register.tsx, RegisterIdg.tsx), or a plain
   description for the registration columns. A key without a title keeps its key, so a new field still shows up. */
const EVENT = "ILEAD 2027";

const COMMON = {
  order_code: "Registration code", stage: "Stage", created_at: "Registered at (UTC)", paid_at: "Paid at (UTC)", host_submitted_at: "Host form submitted at (UTC)",
  package: "Package", amount_vnd: "Amount (VND)", name: "Full name", email: "Email", phone: "Phone number",
  function: "Function", role: "Role", gender: "Gender", tshirt_size: "T-shirt size", food_preference: "Food preference", room_arrangement: "Room arrangement",
  consent_at: "Consent given at (UTC)", date_of_birth: "Date of birth", emergency_contact: "Emergency contact (name - phone - relationship)",
  medical: "Medical conditions", paidMethod: "Payment method", dueAt: "Payment due at (UTC)", overdue: "Overdue", latePaid: "Paid late", vat_requested: "VAT requested", vat_attached: "VAT document attached", paid_amount_vnd: "Paid (VND)",
  facebook: "Social account link",
  logistics_needs: "Do you have any specific logistical needs or arrangements that OC team should know about?",
  arrival_departure: "Do you have any specific arrival or departure arrangements that may fall outside the OC's scheduled transportation plan?"
};

export const HEADERS = {
  vn: {
    ...COMMON,
    entity: "LC / OE", nation: "Nation", role: "Current role", expected_role: "Expected role next term", half: "Half choice", facebook: "Facebook link",
    group_code: "Group code", member_no: "Member number (1 = the person who registered)", id_number: "National ID number", id_issue_date: "Date of issue of your National ID No.",
    why_attend: `Why do you want to attend ${EVENT}?`,
    contribution: `How do you think ${EVENT} can contribute to your success in the next 6 months and/or your future plan?`,
    agenda_expectation: `What are your current expectations towards ${EVENT} agenda?`,
    tribe_expectation: `What are your expectations for tribe activities at ${EVENT}?`,
    organizing_expectation: `What are your current expectations towards ${EVENT} organizing?`,
    night_expectation: "What do you expect from the night activities?",
    night_suggestion: "Any suggestion for the night activities?",
    message: "Message to the OC",
    half_transport: "Transport between Hanoi and the venue (Half Delegate; first half: back to Hanoi on Day 3, second half: to the venue on Day 3)",
    vat_invoice: "VAT invoice", vat_information: "VAT information"
  },
  idg: {
    ...COMMON,
    social_platform: "Social media platform", aiesec_country: "AIESEC country", citizenship: "Country of citizenship", lc_oe_ig: "LC / OE / IG",
    commission: "Commission", join_fully: "Can you join the whole conference?", join_fully_reason: "Reason for not joining the whole conference",
    discount_apply: "Would you like to apply for the 15% delegate fee discount?",
    discount_reason: "What makes you interested in applying for this discount?",
    discount_support: `How would this discount support your participation in ${EVENT}?`,
    discount_learning: "What has been your biggest learning from your AIESEC journey in the past 6 months?",
    discount_contribution: "Share one contribution or project you are proud of.",
    discount_regular_fee: "If the discount is not awarded, would you still be able to join at the regular fee?",
    arrival_city: "Arrival city", needs_visa: "Do you need a visa to enter Vietnam?",
    needs_invitation_letter: "Do you need an invitation letter from the organizing team?",
    visa_apply_place: "Where do you plan to apply for your visa?",
    arrive_at: "Arrival date and time (Vietnam time, GMT+7)", leave_at: "Departure date and time (Vietnam time, GMT+7)",
    transport_support: "Transport support (N/A if none)", accompany_preference: "Who would you like to travel with?",
    why_attend: `Why do you want to attend ${EVENT}?`,
    contribution: `How do you think ${EVENT} can contribute to your success in the next 6 months and/or your future plan?`,
    agenda_expectation: `What are your current expectations towards ${EVENT} agenda?`,
    tribe_expectation: `What are your expectations for tribe activities at ${EVENT}?`,
    organizing_expectation: `What are your current expectations towards ${EVENT} organizing?`,
    room_arrangement: `Do you have any preference for room arrangement at ${EVENT}?`,
    night_expectation: "What are your expectations towards the night activities?",
    night_suggestion: "Do you have any suggestions for the organizing team about the night activities?",
    message: "Do you have anything to say to the organizing team?"
  }
};

export const headerLabel = (type, key) => HEADERS[type][key] || key;
