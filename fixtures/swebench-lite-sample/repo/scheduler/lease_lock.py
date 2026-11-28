class FencingLease:
    """Distributed holder lock table keyed by token name and holder identity."""

    def __init__(self) -> None:
        self._holders: dict[str, str] = {}

    def acquire(self, lock_key: str, holder_id: str) -> bool:
        current = self._holders.get(lock_key)
        if current is not None and current != holder_id:
            return False
        self._holders[lock_key] = holder_id
        return True

    def release(self, lock_key: str, holder_id: str) -> bool:
        current = self._holders.get(lock_key)
        if current != holder_id:
            return False
        del self._holders[lock_key]
        return True
