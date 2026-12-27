/* What each Vietnam package includes, in the words of the Domestic Delegation Fee Policy. The Fee page and the registration form read these
   lists; the result mails build the same lines on the server (backend/site-config.js halves, backend/src/mail_facts.js). The international
   list (a separate policy) lives in FeePolicy.tsx. No amount, date or contact is written here. */

export const NOT_INCLUDED = ['Other personal services at the venue', 'Other damages in your room or at the venue']

/** Full Delegate. Early Bird, OCIP and Combo 3 (per delegate) carry exactly this list. */
export const INCLUDED_VN = [
  'A T-shirt of ILEAD 2027 & Delegate Welcome Kit',
  'Meals & Accommodation for 5 days 4 nights during the conference on-site (lunch & dinner for day 1, full 3 meals per day from day 2 to day 4, and breakfast & lunch for day 5)',
  'Transportation from Hanoi to the venue (Day 1) and from the venue back to Hanoi (Day 5)',
  'New friends and unforgettable memories',
]

/** Award Night, sold on its own. */
export const NIGHT = {
  included: ['Accommodation for Day 4 and Breakfast for Day 5', 'New friends and unforgettable memories'],
  notIncluded: ['Dinner for Day 4', ...NOT_INCLUDED],
}

export type HalfSheet = { id: 'half1' | 'half2'; name: string; included: string[]; notIncluded: string[] }

/** Half Delegate: one sheet per half, in the order of the registration form (first half first). */
export const HALVES: HalfSheet[] = [
  {
    id: 'half1',
    name: 'First half',
    included: [
      'Delegate Welcome Kit',
      'Meals & Accommodation for 2 days 2 nights during the conference on-site (lunch and dinner for day 1, three meals for day 2, breakfast and lunch for day 3)',
      'Transportation from Hanoi to the venue on Day 1',
      'New friends and unforgettable memories',
    ],
    notIncluded: [
      'ILEAD 2027 T-shirt',
      'Other personal services at the venue',
      'Transportation back from the venue to Hanoi on Day 3 (for First Half Delegates)',
      'Other damages in your room or at the venue',
    ],
  },
  {
    id: 'half2',
    name: 'Second half',
    included: [
      'Delegate Welcome Kit',
      'Meals & Accommodation for 2 days 2 nights during the conference on-site (dinner for day 3, three meals for day 4, breakfast and lunch for day 5)',
      'Transportation from the venue back to Hanoi on Day 5',
      'New friends and unforgettable memories',
    ],
    notIncluded: [
      'ILEAD 2027 T-shirt',
      'Other personal services at the venue',
      'Transportation from Hanoi to the venue on Day 3 (for Second Half Delegates)',
      'Other damages in your room or at the venue',
    ],
  },
]
