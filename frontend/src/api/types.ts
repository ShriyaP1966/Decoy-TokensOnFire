import type { components } from './schema';

type S = components['schemas'];

export type Section = S['Section'];
export type ErrorType = S['ErrorType'];
export type EventType = S['EventType'];
export type DecisionKind = S['DecisionKind'];
export type Outcome = S['Outcome'];
export type Bill = S['Bill'];
export type Summary = S['Summary'];
export type Planted = S['Planted'];
export type Rate = S['Rate'];
export type Challenge = S['Challenge'];
export type ChallengeAnswer = S['ChallengeAnswer'];
export type Session = S['Session'];
export type SessionRequest = S['SessionRequest'];
export type ReviewItem = S['ReviewItem'];
export type NextItem = S['NextItem'];
export type ReviewEvent = S['ReviewEvent'];
export type EventBatch = S['EventBatch'];
export type DecisionRequest = S['DecisionRequest'];
export type DecisionRecorded = S['DecisionRecorded'];
export type TypeResult = S['TypeResult'];
export type ItemResult = S['ItemResult'];
export type Results = S['Results'];
export type Reason = S['Reason'];
export type Replay = S['Replay'];
export type RoundStarted = S['RoundStarted'];
export type Reviewer = S['Reviewer'];
export type TypeCoverage = S['TypeCoverage'];
export type BestPair = S['BestPair'];
export type Pairs = S['Pairs'];
export type Health = S['Health'];

export const SECTIONS: readonly Section[] = ['patient', 'dates', 'amounts', 'exclusions'];
export const ERROR_TYPES: readonly ErrorType[] = [
  'swapped_digits',
  'wrong_date',
  'missing_exclusion',
  'wrong_patient_detail',
];
