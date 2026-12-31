import engine.adaptive as adaptive
import pytest


@pytest.mark.parametrize(
    "error_type",
    adaptive.ERROR_TYPES,
)
@pytest.mark.parametrize(
    "last_outcome, expected",
    [
        ("caught", 3),
        ("missed", 2),
        ("wrong_reason", 2),
        (None, 2),
    ],
)
def test_difficulty_for_every_selected_type(monkeypatch, error_type, last_outcome, expected):
    # Force Thompson sampling to select the requested error type.
    selected_index = adaptive.ERROR_TYPES.index(error_type)
    scores = [0.1] * len(adaptive.ERROR_TYPES)
    scores[selected_index] = 0.9

    class FakeRng:
        def __init__(self, seed):
            self.seed = seed

        def betavariate(self, alpha, beta):
            return scores.pop(0)

    monkeypatch.setattr(adaptive.random, "Random", FakeRng)

    stats = {
        error_type: {
            "caught": 0,
            "missed": 0,
            "wrong_reason": 0,
            "difficulty": 2,
            "last_outcome": last_outcome,
        }
    }

    result_type, difficulty = adaptive.choose_next(stats, 42)

    assert result_type == error_type
    assert difficulty == expected


@pytest.mark.parametrize("error_type", adaptive.ERROR_TYPES)
def test_difficulty_never_exceeds_three(monkeypatch, error_type):
    selected_index = adaptive.ERROR_TYPES.index(error_type)
    scores = [0.1] * len(adaptive.ERROR_TYPES)
    scores[selected_index] = 0.9

    class FakeRng:
        def __init__(self, seed):
            pass

        def betavariate(self, alpha, beta):
            return scores.pop(0)

    monkeypatch.setattr(adaptive.random, "Random", FakeRng)

    stats = {
        error_type: {
            "difficulty": 3,
            "last_outcome": "caught",
        }
    }

    result_type, difficulty = adaptive.choose_next(stats, 42)

    assert result_type == error_type
    assert difficulty == 3


def test_same_seed_is_deterministic():
    stats = {
        "swapped_digits": {
            "caught": 4,
            "missed": 3,
            "wrong_reason": 1,
            "difficulty": 2,
        },
        "wrong_date": {
            "caught": 2,
            "missed": 5,
            "wrong_reason": 0,
            "difficulty": 2,
        },
    }

    assert adaptive.choose_next(stats, 42) == adaptive.choose_next(stats, 42)


def test_wrong_reason_counts_as_miss(monkeypatch):
    observed_parameters = []

    class FakeRng:
        def __init__(self, seed):
            pass

        def betavariate(self, alpha, beta):
            observed_parameters.append((alpha, beta))
            return 0.5

    monkeypatch.setattr(adaptive.random, "Random", FakeRng)

    stats = {
        "swapped_digits": {
            "caught": 4,
            "missed": 3,
            "wrong_reason": 2,
            "difficulty": 2,
        }
    }

    adaptive.choose_next(stats, 42)

    # Beta parameters: alpha = 1 + misses + wrong_reason
    # beta = 1 + caught
    assert observed_parameters[0] == (6, 5)


def test_invalid_difficulty():
    stats = {
        "swapped_digits": {
            "difficulty": 5,
        }
    }

    with pytest.raises(ValueError):
        adaptive.choose_next(stats, 42)


def test_invalid_last_outcome():
    stats = {
        "swapped_digits": {
            "difficulty": 2,
            "last_outcome": "unknown",
        }
    }

    with pytest.raises(ValueError):
        adaptive.choose_next(stats, 42)


def test_negative_count_is_rejected():
    stats = {
        "swapped_digits": {
            "caught": -1,
        }
    }

    with pytest.raises(ValueError):
        adaptive.choose_next(stats, 42)
