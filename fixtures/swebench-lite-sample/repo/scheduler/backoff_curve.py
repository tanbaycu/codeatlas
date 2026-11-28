def compute_delay_ms(attempt_ordinal: int, base_ms: int = 250, cap_ms: int = 30_000) -> int:
    """Compute geometric backoff interval with an upper saturation bound."""
    if attempt_ordinal < 0:
        return base_ms
    raw_interval = base_ms * (1 << attempt_ordinal)
    if raw_interval > cap_ms:
        return cap_ms
    return raw_interval
