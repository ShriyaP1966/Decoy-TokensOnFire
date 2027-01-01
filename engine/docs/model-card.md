# Model Card: Reviewer Miss-Prediction Model

## 1. Model Overview

The Decoy reviewer miss-prediction model estimates the probability that a reviewer will miss a planted error during a review.

The model uses review-related features and error characteristics to produce a miss probability and a small set of human-readable contributing factors.

**Model version:** `sim-1.0`

**Model type:** Logistic regression

## 2. Intended Use

The model is designed as an experimental component of the Decoy project.

Its intended purpose is to demonstrate how reviewer behaviour features can be used to estimate the likelihood of missing an error.

It is not intended to evaluate real employees, make employment decisions, or replace human review.

## 3. Training Data

The model was trained using simulated reviewer data.

| Data characteristic | Value |
|---|---:|
| Simulated reviewers | 240 |
| Training rows | 2,734 |
| Training source | Simulated reviewer dataset |

The simulation rules and data-generation logic were written by the project team.

The dataset represents controlled, synthetic scenarios. It is not collected from real reviewers or real-world review activity.

## 4. Evaluation Results

The model was evaluated using five-fold cross-validation and compared against an error-type baseline.

| Metric | Model | Baseline |
|---|---:|---:|
| Log loss | 0.542 | 0.673 |
| Brier score | 0.182 | 0.240 |

Lower values are better for both metrics.

The model achieved lower log loss and Brier score than the baseline on this simulated dataset.

## 5. Features

The model uses information such as:

- Error type and difficulty.
- Whether the bill was opened.
- Whether the target section was opened.
- Review time relative to the usual time.
- Review position.
- Recent approval streak.

Inputs for `time_ratio`, `position`, and `approvals_streak` are clamped to their recorded training ranges before inference.

## 6. Limitations and Risks

- The training data is synthetic, not real human-review data.
- Simulation rules were designed by the project team and may not represent actual reviewer behaviour.
- Evaluation results demonstrate that the approach can learn patterns from controlled simulated data; they do not establish real-world predictive performance.
- Performance on real-world data has not been established.
- Predictions should not be treated as certainty or as a substitute for human judgement.

## 7. Responsible Use

This model should be treated as an experimental decision-support component.

Its predictions should be interpreted cautiously, especially outside the simulated conditions used during development. Real-world use would require representative data, independent validation, and further evaluation.