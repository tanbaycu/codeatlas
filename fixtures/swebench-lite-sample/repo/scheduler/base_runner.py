from .backoff_curve import compute_delay_ms


class AbstractTaskRunner:
    """Base execution template providing bounded delay computation."""

    def __init__(self, base_ms: int = 250, cap_ms: int = 30_000) -> None:
        self.base_ms = base_ms
        self.cap_ms = cap_ms

    def schedule_retry(self, attempt_ordinal: int) -> int:
        return compute_delay_ms(attempt_ordinal, self.base_ms, self.cap_ms)
