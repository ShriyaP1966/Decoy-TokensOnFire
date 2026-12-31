from typing import Any

from engine.adaptive import choose_next
from engine.checking import check
from engine.pairing import best_pair
from engine.planting import plant


def explain(*args: Any, **kwargs: Any) -> Any:
    """Load the prediction explanation engine only when needed."""
    from engine.prediction import explain as prediction_explain

    return prediction_explain(*args, **kwargs)


__all__ = [
    "plant",
    "check",
    "choose_next",
    "explain",
    "best_pair",
]
