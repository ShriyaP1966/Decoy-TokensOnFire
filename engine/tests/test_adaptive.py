import pytest

import engine.adaptive as adaptive


@pytest.mark.parametrize("error_type", adaptive.ERROR_TYPES)
@pytest.mark.parametrize(
    "last_outcome, expected",
    [
        ("caught", 3),
        ("missed", 2),
        ("wrong_reason", 2),
        (None, 2),
    ],
)
def test_difficulty_for_every_selected_type(
    monkeypatch: pytest.MonkeyPatch,
    error_type: str,
    last_outcome: str | None,
    expected: int,
) -> None:
    selected_index = adaptive.ERROR_TYPES.index(error_type)
    scores = [0.1] * len(adaptive.ERROR_TYPES)
    scores[selected_index] = 0.9

    class FakeRng:
        def __init__(self, seed: int) -> None:
            self.seed = seed

        def betavariate(self, alpha: float, beta: float) -> float:
            return scores.pop(0)

    monkeypatch.setattr("engine.adaptive.random.Random", FakeRng)

    stats: dict[str, dict[str, object]] = {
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
def test_difficulty_never_exceeds_three(
    monkeypatch: pytest.MonkeyPatch,
    error_type: str,
) -> None:
    selected_index = adaptive.ERROR_TYPES.index(error_type)
    scores = [0.1] * len(adaptive.ERROR_TYPES)
    scores[selected_index] = 0.9

    class FakeRng:
        def __init__(self, seed: int) -> None:
            pass

        def betavariate(self, alpha: float, beta: float) -> float:
            return scores.pop(0)

    monkeypatch.setattr("engine.adaptive.random.Random", FakeRng)

    stats: dict[str, dict[str, object]] = {
        error_type: {
            "difficulty": 3,
            "last_outcome": "caught",
        }
    }

    result_type, difficulty = adaptive.choose_next(stats, 42)

    assert result_type == error_type
    assert difficulty == 3


def test_same_seed_is_deterministic() -> None:
    stats: dict[str, dict[str, object]] = {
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


def test_wrong_reason_counts_as_miss(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    observed_parameters: list[tuple[float, float]] = []

    class FakeRng:
        def __init__(self, seed: int) -> None:
            pass

        def betavariate(self, alpha: float, beta: float) -> float:
            observed_parameters.append((alpha, beta))
            return 0.5

    monkeypatch.setattr("engine.adaptive.random.Random", FakeRng)

    stats: dict[str, dict[str, object]] = {
        "swapped_digits": {
            "caught": 4,
            "missed": 3,
            "wrong_reason": 2,
            "difficulty": 2,
        }
    }

    adaptive.choose_next(stats, 42)

    assert observed_parameters[0] == (6, 5)


def test_invalid_difficulty() -> None:
    stats: dict[str, dict[str, object]] = {
        "swapped_digits": {"difficulty": 5}
    }

    with pytest.raises(ValueError):
        adaptive.choose_next(stats, 42)


def test_invalid_last_outcome() -> None:
    stats: dict[str, dict[str, object]] = {
        "swapped_digits": {
            "difficulty": 2,
            "last_outcome": "unknown",
        }
    }

    with pytest.raises(ValueError):
        adaptive.choose_next(stats, 42)


def test_negative_count_is_rejected() -> None:
    stats: dict[str, dict[str, object]] = {
        "swapped_digits": {"caught": -1}
    }

    with pytest.raises(ValueError):
        adaptive.choose_next(stats, 42)



