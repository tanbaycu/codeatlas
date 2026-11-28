class PrioritySlotHeap:
    """Tracks priority scores for bounded slot eviction ordering."""

    def __init__(self) -> None:
        self._slots: dict[str, tuple[int, int]] = {}
        self._seq = 0

    def upsert_slot(self, slot_id: str, rank_score: int) -> None:
        self._seq += 1
        self._slots[slot_id] = (rank_score, self._seq)

    def pop_lowest_rank(self) -> str | None:
        if not self._slots:
            return None
        victim = min(self._slots.items(), key=lambda item: (item[1][0], -item[1][1]))[0]
        del self._slots[victim]
        return victim
