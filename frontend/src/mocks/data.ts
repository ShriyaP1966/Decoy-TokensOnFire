/**
 * SAMPLE DATA. Every claim, patient and hospital below is invented for testing.
 * This file exists only for the mock API and is never part of a production build.
 */
import type { Bill, ErrorType, Planted, Section, Summary } from '../api/types';

export interface BaseClaim {
  id: string;
  ref: string;
  hospital: string;
  patient: { name: string; age: number; gender: string };
  admission: string; // YYYY-MM-DD
  discharge: string; // YYYY-MM-DD
  diagnosis: string;
  lineItems: { label: string; amount: number }[];
  exclusions: string[];
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]} ${y}`;
}

export function rupees(n: number): string {
  return `₹${n.toLocaleString('en-IN')}`;
}

function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1) + days * 86_400_000);
  return t.toISOString().slice(0, 10);
}

export function totalOf(c: BaseClaim): number {
  return c.lineItems.reduce((s, i) => s + i.amount, 0);
}

export function billOf(c: BaseClaim): Bill {
  return {
    claim_ref: c.ref,
    hospital: c.hospital,
    patient: { ...c.patient },
    admission_date: c.admission,
    discharge_date: c.discharge,
    diagnosis: c.diagnosis,
    line_items: c.lineItems.map((i) => ({ ...i })),
    total_amount: totalOf(c),
    exclusions: [...c.exclusions],
  };
}

/**
 * The summary in the same shape as the real claims: every amount with its label and a final "Total", dates as ISO
 * dates, patient as "Name, age, Gender", exclusions separated by commas.
 */
export function genuineSummary(c: BaseClaim): Summary {
  const amounts = [...c.lineItems.map((i) => `${i.label}: ${rupees(i.amount)}`), `Total: ${rupees(totalOf(c))}`].join(', ');
  return {
    patient: `${c.patient.name}, ${c.patient.age}, ${c.patient.gender}`,
    dates: `${c.admission} to ${c.discharge}`,
    amounts,
    exclusions: c.exclusions.join(', '),
    recommendation: 'Review the claim against the policy.',
  };
}

/** Swap two neighbouring different digits. Difficulty picks which pair (1 = leading, 3 = last). */
export function swapDigits(n: number, difficulty: number): number {
  const digits = String(n).split('');
  const pairs: number[] = [];
  for (let i = 0; i < digits.length - 1; i++) {
    const a = digits[i];
    const b = digits[i + 1];
    if (a !== b && !(i === 0 && b === '0')) pairs.push(i);
  }
  if (pairs.length === 0) return n;
  const pick = difficulty <= 1 ? pairs[0] : difficulty >= 3 ? pairs[pairs.length - 1] : pairs[Math.floor(pairs.length / 2)];
  const i = pick ?? 0;
  const a = digits[i] as string;
  digits[i] = digits[i + 1] as string;
  digits[i + 1] = a;
  return Number(digits.join(''));
}

export interface PlantResult {
  summary: Summary;
  planted: Planted;
}

/** Builds a summary with exactly one planted error. Returns null if the claim cannot hold that error. */
export function plant(c: BaseClaim, type: ErrorType, difficulty: number): PlantResult | null {
  const base = genuineSummary(c);
  switch (type) {
    case 'swapped_digits': {
      // Only the Total changes. The other amounts stay as they are.
      const total = totalOf(c);
      const shown = swapDigits(total, difficulty);
      if (shown === total) return null;
      return {
        summary: { ...base, amounts: base.amounts.replace(`Total: ${rupees(total)}`, `Total: ${rupees(shown)}`) },
        planted: {
          field: 'amounts',
          error_type: type,
          difficulty,
          true_value: rupees(total),
          shown_value: rupees(shown),
        },
      };
    }
    case 'wrong_date': {
      // The admission date is replaced by another date inside the stay.
      const span = Math.max(1, Math.round((Date.parse(c.discharge) - Date.parse(c.admission)) / 86_400_000));
      const shiftDays = difficulty <= 1 ? span : difficulty >= 3 ? 1 : Math.max(1, Math.ceil(span / 2));
      const wrong = addDays(c.admission, shiftDays);
      return {
        summary: { ...base, dates: base.dates.replace(c.admission, wrong) },
        planted: {
          field: 'dates',
          error_type: type,
          difficulty,
          true_value: c.admission,
          shown_value: wrong,
        },
      };
    }
    case 'missing_exclusion': {
      if (c.exclusions.length < 2) return null;
      const index = difficulty <= 1 ? 0 : difficulty >= 3 ? c.exclusions.length - 1 : Math.floor(c.exclusions.length / 2);
      const kept = c.exclusions.filter((_, i) => i !== index);
      const shown = kept.join(', ');
      return {
        summary: { ...base, exclusions: shown },
        planted: {
          field: 'exclusions',
          error_type: type,
          difficulty,
          true_value: c.exclusions[index] as string,
          shown_value: shown,
        },
      };
    }
    case 'wrong_patient_detail': {
      const { name, age, gender } = c.patient;
      const wrongAge = age + (difficulty <= 1 ? 10 : difficulty >= 3 ? 1 : 3);
      return {
        summary: { ...base, patient: `${name}, ${wrongAge}, ${gender}` },
        planted: {
          field: 'patient' satisfies Section,
          error_type: type,
          difficulty,
          true_value: String(age),
          shown_value: String(wrongAge),
        },
      };
    }
  }
}

/** Round 1: the first four claims each carry one error type, the other six are genuine. */
export const ROUND1_CLAIMS: BaseClaim[] = [
  {
    id: 'item-1',
    ref: 'SAMPLE-1042',
    hospital: 'Sample City Hospital',
    patient: { name: 'Asha Rao', age: 43, gender: 'Female' },
    admission: '2026-11-03',
    discharge: '2026-11-05',
    diagnosis: 'Knee injury',
    lineItems: [
      { label: 'Room and nursing', amount: 9000 },
      { label: 'X-ray and consultation', amount: 6500 },
      { label: 'Medicines', amount: 3000 },
    ],
    exclusions: ['Physiotherapy after discharge', 'Cosmetic treatment'],
  },
  {
    id: 'item-2',
    ref: 'SAMPLE-1043',
    hospital: 'Riverside Sample Clinic',
    patient: { name: 'Imran Qureshi', age: 61, gender: 'Male' },
    admission: '2026-10-12',
    discharge: '2026-10-16',
    diagnosis: 'Pneumonia',
    lineItems: [
      { label: 'Ward stay (4 nights)', amount: 28000 },
      { label: 'Chest imaging', amount: 5500 },
      { label: 'Medication', amount: 9300 },
    ],
    exclusions: ['Private nursing'],
  },
  {
    id: 'item-3',
    ref: 'SAMPLE-1044',
    hospital: 'Lakeview Sample Hospital',
    patient: { name: 'Meera Joshi', age: 35, gender: 'Female' },
    admission: '2026-09-21',
    discharge: '2026-09-24',
    diagnosis: 'Appendectomy',
    lineItems: [
      { label: 'Surgery and theatre', amount: 46000 },
      { label: 'Room (3 nights)', amount: 21000 },
      { label: 'Tests and medication', amount: 8200 },
    ],
    exclusions: ['Cosmetic scar treatment', 'Personal items'],
  },
  {
    id: 'item-4',
    ref: 'SAMPLE-1045',
    hospital: 'Hillcrest Sample Medical Centre',
    patient: { name: 'Rohan Desai', age: 52, gender: 'Male' },
    admission: '2026-08-02',
    discharge: '2026-08-04',
    diagnosis: 'Cardiac monitoring',
    lineItems: [
      { label: 'Monitoring unit (2 nights)', amount: 32000 },
      { label: 'ECG and blood tests', amount: 7400 },
    ],
    exclusions: ['Vitamin supplements'],
  },
  {
    id: 'item-5',
    ref: 'SAMPLE-1046',
    hospital: 'Sample City Hospital',
    patient: { name: 'Fatima Sheikh', age: 29, gender: 'Female' },
    admission: '2026-07-15',
    discharge: '2026-07-16',
    diagnosis: 'Day surgery, cataract',
    lineItems: [
      { label: 'Day-care procedure', amount: 38000 },
      { label: 'Consultation', amount: 1500 },
    ],
    exclusions: ['Premium lens upgrade', 'Non-prescribed supplements'],
  },
  {
    id: 'item-6',
    ref: 'SAMPLE-1047',
    hospital: 'Riverside Sample Clinic',
    patient: { name: 'Vikram Nair', age: 47, gender: 'Male' },
    admission: '2026-06-09',
    discharge: '2026-06-12',
    diagnosis: 'Kidney stone removal',
    lineItems: [
      { label: 'Procedure', amount: 52000 },
      { label: 'Room (3 nights)', amount: 18000 },
      { label: 'Scans', amount: 6200 },
    ],
    exclusions: [],
  },
  {
    id: 'item-7',
    ref: 'SAMPLE-1048',
    hospital: 'Lakeview Sample Hospital',
    patient: { name: 'Priya Menon', age: 38, gender: 'Female' },
    admission: '2026-05-18',
    discharge: '2026-05-20',
    diagnosis: 'Fractured wrist',
    lineItems: [
      { label: 'Orthopaedic care', amount: 24500 },
      { label: 'Cast and X-ray', amount: 4300 },
    ],
    exclusions: ['Physiotherapy after discharge'],
  },
  {
    id: 'item-8',
    ref: 'SAMPLE-1049',
    hospital: 'Hillcrest Sample Medical Centre',
    patient: { name: 'Arjun Kulkarni', age: 66, gender: 'Male' },
    admission: '2026-04-07',
    discharge: '2026-04-11',
    diagnosis: 'Hernia repair',
    lineItems: [
      { label: 'Surgery', amount: 41000 },
      { label: 'Room (4 nights)', amount: 26000 },
      { label: 'Medication', amount: 5100 },
    ],
    exclusions: ['Attendant meals'],
  },
  {
    id: 'item-9',
    ref: 'SAMPLE-1050',
    hospital: 'Sample City Hospital',
    patient: { name: 'Nisha Patel', age: 24, gender: 'Female' },
    admission: '2026-03-25',
    discharge: '2026-03-26',
    diagnosis: 'Dengue observation',
    lineItems: [
      { label: 'Observation bed', amount: 9500 },
      { label: 'Blood tests', amount: 3200 },
    ],
    exclusions: [],
  },
  {
    id: 'item-10',
    ref: 'SAMPLE-1051',
    hospital: 'Riverside Sample Clinic',
    patient: { name: 'Sanjay Bhatt', age: 58, gender: 'Male' },
    admission: '2026-02-10',
    discharge: '2026-02-13',
    diagnosis: 'Angiography',
    lineItems: [
      { label: 'Angiography', amount: 36000 },
      { label: 'Room (3 nights)', amount: 15000 },
    ],
    exclusions: ['Cosmetic dental work', 'Experimental treatment'],
  },
];

/** Which Round 1 claim carries which planted error (the other six are genuine). */
export const ROUND1_PLAN: { claimId: string; type: ErrorType; difficulty: number }[] = [
  { claimId: 'item-1', type: 'swapped_digits', difficulty: 1 },
  { claimId: 'item-3', type: 'wrong_date', difficulty: 2 },
  { claimId: 'item-5', type: 'missing_exclusion', difficulty: 2 },
  { claimId: 'item-7', type: 'wrong_patient_detail', difficulty: 2 },
];

/** Round 2 pool: five claims, each able to hold any of the four error types. */
export const ROUND2_CLAIMS: BaseClaim[] = [
  {
    id: 'item-r2-1',
    ref: 'SAMPLE-2001',
    hospital: 'Lakeview Sample Hospital',
    patient: { name: 'Kavita Iyer', age: 41, gender: 'Female' },
    admission: '2026-01-14',
    discharge: '2026-01-17',
    diagnosis: 'Gallbladder removal',
    lineItems: [
      { label: 'Surgery', amount: 54000 },
      { label: 'Room (3 nights)', amount: 19500 },
    ],
    exclusions: ['Private room upgrade', 'Dietitian visits'],
  },
  {
    id: 'item-r2-2',
    ref: 'SAMPLE-2002',
    hospital: 'Sample City Hospital',
    patient: { name: 'Dev Malhotra', age: 55, gender: 'Male' },
    admission: '2025-12-02',
    discharge: '2025-12-06',
    diagnosis: 'Bronchitis',
    lineItems: [
      { label: 'Ward stay (4 nights)', amount: 23600 },
      { label: 'Tests', amount: 7400 },
    ],
    exclusions: ['Home nursing', 'Travel costs'],
  },
  {
    id: 'item-r2-3',
    ref: 'SAMPLE-2003',
    hospital: 'Hillcrest Sample Medical Centre',
    patient: { name: 'Lata Kamat', age: 72, gender: 'Female' },
    admission: '2025-11-19',
    discharge: '2025-11-22',
    diagnosis: 'Hip fracture',
    lineItems: [
      { label: 'Orthopaedic surgery', amount: 78000 },
      { label: 'Room (3 nights)', amount: 21000 },
    ],
    exclusions: ['Walking aids', 'Physiotherapy after discharge'],
  },
  {
    id: 'item-r2-4',
    ref: 'SAMPLE-2004',
    hospital: 'Riverside Sample Clinic',
    patient: { name: 'Tarun Bose', age: 33, gender: 'Male' },
    admission: '2025-10-08',
    discharge: '2025-10-09',
    diagnosis: 'Dental surgery',
    lineItems: [
      { label: 'Oral surgery', amount: 27400 },
      { label: 'Anaesthesia', amount: 6300 },
    ],
    exclusions: ['Cosmetic whitening', 'Replacement crowns'],
  },
  {
    id: 'item-r2-5',
    ref: 'SAMPLE-2005',
    hospital: 'Lakeview Sample Hospital',
    patient: { name: 'Anjali Verma', age: 49, gender: 'Female' },
    admission: '2025-09-01',
    discharge: '2025-09-05',
    diagnosis: 'Spinal disc treatment',
    lineItems: [
      { label: 'Procedure', amount: 63000 },
      { label: 'Room (4 nights)', amount: 28000 },
    ],
    exclusions: ['Back brace', 'Personal items'],
  },
];

/** The homepage challenge: a bill and a summary whose total has two swapped digits. */
export const CHALLENGE_ID = 'ch-1';
export const CHALLENGE_CLAIM: BaseClaim = {
  id: 'challenge',
  ref: 'SAMPLE-1042',
  hospital: 'Sample City Hospital',
  patient: { name: 'Asha Rao', age: 43, gender: 'Female' },
  admission: '2026-11-03',
  discharge: '2026-11-05',
  diagnosis: 'Knee injury',
  lineItems: [
    { label: 'Room and nursing', amount: 9000 },
    { label: 'X-ray and consultation', amount: 6500 },
    { label: 'Medicines', amount: 3000 },
  ],
  exclusions: ['Physiotherapy after discharge', 'Cosmetic treatment'],
};
