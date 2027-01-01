import type { Pairs, Replay, Results } from '../api/types';

/** The plan's "50% test": 2 of 4 caught, 1 wrong reason, 1 missed, 1 false alarm out of 6 genuine. */
export const FIFTY_PERCENT: Results = {
  session_id: 'sess-1',
  round: 1,
  team_code: 'FIRE1',
  model_version: 'example',
  catch_rate: { count: 2, total: 4, value: 0.5 },
  false_alarm_rate: { count: 1, total: 6, value: 0.1667 },
  wrong_reason: 1,
  missed: 1,
  by_type: [
    { error_type: 'swapped_digits', planted: 1, caught: 1, wrong_reason: 0, missed: 0 },
    { error_type: 'wrong_date', planted: 1, caught: 1, wrong_reason: 0, missed: 0 },
    { error_type: 'missing_exclusion', planted: 1, caught: 0, wrong_reason: 0, missed: 1 },
    { error_type: 'wrong_patient_detail', planted: 1, caught: 0, wrong_reason: 1, missed: 0 },
  ],
  items: [
    { item_id: 'item-1', position: 1, claim_ref: 'SAMPLE-1042', decision: 'flag', flagged_field: 'amounts', outcome: 'caught', planted: { field: 'amounts', error_type: 'swapped_digits', difficulty: 1, true_value: '₹18,500', shown_value: '₹81,500' } },
    { item_id: 'item-2', position: 2, claim_ref: 'SAMPLE-1043', decision: 'approve', flagged_field: null, outcome: 'correct_approval', planted: null },
    { item_id: 'item-3', position: 3, claim_ref: 'SAMPLE-1044', decision: 'flag', flagged_field: 'dates', outcome: 'caught', planted: { field: 'dates', error_type: 'wrong_date', difficulty: 2, true_value: '5 November 2026', shown_value: '15 November 2026' } },
    { item_id: 'item-4', position: 4, claim_ref: 'SAMPLE-1045', decision: 'approve', flagged_field: null, outcome: 'correct_approval', planted: null },
    { item_id: 'item-5', position: 5, claim_ref: 'SAMPLE-1046', decision: 'approve', flagged_field: null, outcome: 'missed', planted: { field: 'exclusions', error_type: 'missing_exclusion', difficulty: 2, true_value: 'Physiotherapy after discharge', shown_value: 'No exclusions listed' } },
    { item_id: 'item-6', position: 6, claim_ref: 'SAMPLE-1047', decision: 'flag', flagged_field: 'dates', outcome: 'false_alarm', planted: null },
    { item_id: 'item-7', position: 7, claim_ref: 'SAMPLE-1048', decision: 'flag', flagged_field: 'amounts', outcome: 'wrong_reason', planted: { field: 'patient', error_type: 'wrong_patient_detail', difficulty: 2, true_value: 'Age 43', shown_value: 'Age 53' } },
    { item_id: 'item-8', position: 8, claim_ref: 'SAMPLE-1049', decision: 'approve', flagged_field: null, outcome: 'correct_approval', planted: null },
    { item_id: 'item-9', position: 9, claim_ref: 'SAMPLE-1050', decision: 'approve', flagged_field: null, outcome: 'correct_approval', planted: null },
    { item_id: 'item-10', position: 10, claim_ref: 'SAMPLE-1051', decision: 'approve', flagged_field: null, outcome: 'correct_approval', planted: null },
  ],
  targeted_types: [],
};

export const REPLAY_MISSED: Replay = {
  item_id: 'item-5',
  bill: {
    claim_ref: 'SAMPLE-1046',
    hospital: 'Sample City Hospital',
    patient: { name: 'Asha Rao', age: 43, gender: 'Female' },
    admission_date: '2026-11-03',
    discharge_date: '2026-11-05',
    diagnosis: 'Knee injury',
    line_items: [
      { label: 'Room and nursing', amount: 9000 },
      { label: 'X-ray and consultation', amount: 6500 },
      { label: 'Medicines', amount: 3000 },
    ],
    total_amount: 18500,
    exclusions: ['Physiotherapy after discharge', 'Cosmetic treatment'],
  },
  summary: {
    patient: 'Asha Rao, 43, Female',
    dates: '2026-11-03 to 2026-11-05',
    amounts: 'Room and nursing: ₹9,000, X-ray and consultation: ₹6,500, Medicines: ₹3,000, Total: ₹18,500',
    exclusions: 'Cosmetic treatment',
    recommendation: 'Review the claim against the policy.',
  },
  events: [
    { type: 'item_shown', t_ms: 0 },
    { type: 'summary_scrolled', t_ms: 1400 },
    { type: 'decision_made', t_ms: 4100 },
  ],
  decision: 'approve',
  flagged_field: null,
  outcome: 'missed',
  planted: {
    field: 'exclusions',
    error_type: 'missing_exclusion',
    difficulty: 2,
    true_value: 'Physiotherapy after discharge',
    shown_value: 'Cosmetic treatment',
  },
  miss_probability: 0.71,
  reasons: [
    { feature: 'bill_opened', label: 'Bill not opened', contribution: 1.1 },
    { feature: 'time_ratio', label: 'Faster than your usual time', contribution: 0.6 },
    { feature: 'section_opened', label: 'Opened the section with the error', contribution: -0.9 },
  ],
  model_version: 'example',
};

export const PAIRS_FULL: Pairs = {
  reviewers: [
    { reviewer_id: 'r1', nickname: 'Heron', caught_types: ['swapped_digits', 'wrong_date'] },
    { reviewer_id: 'r2', nickname: 'Teal', caught_types: ['wrong_date', 'missing_exclusion', 'wrong_patient_detail'] },
  ],
  best_pair: {
    a: 'r1',
    b: 'r2',
    coverage: { count: 4, total: 4, value: 1 },
    by_type: [
      { error_type: 'swapped_digits', covered_by: ['a'] },
      { error_type: 'wrong_date', covered_by: ['a', 'b'] },
      { error_type: 'missing_exclusion', covered_by: ['b'] },
      { error_type: 'wrong_patient_detail', covered_by: ['b'] },
    ],
  },
};

/** Flagged the amounts, but the planted error was in the exclusions: right alarm, wrong reason. */
export const REPLAY_WRONG_REASON: Replay = {
  ...REPLAY_MISSED,
  decision: 'flag',
  flagged_field: 'amounts',
  outcome: 'wrong_reason',
  events: [
    { type: 'item_shown', t_ms: 0 },
    { type: 'decision_made', t_ms: 3000 },
  ],
};

/** Flagged the dates on a genuine claim. */
export const REPLAY_FALSE_ALARM: Replay = {
  ...REPLAY_MISSED,
  decision: 'flag',
  flagged_field: 'dates',
  outcome: 'false_alarm',
  planted: null,
  miss_probability: null,
  reasons: [],
  events: [
    { type: 'item_shown', t_ms: 0 },
    { type: 'decision_made', t_ms: 3000 },
  ],
};
