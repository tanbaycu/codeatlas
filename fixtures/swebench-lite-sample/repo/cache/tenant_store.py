from .eviction_heap import PrioritySlotHeap
from .key_codec import encode_composite_key


class TenantCacheStore:
    """Multi-tenant in-memory key-value store with bounded slot capacity."""

    def __init__(self, capacity: int = 128) -> None:
        self.capacity = capacity
        self._entries: dict[str, str] = {}
        self._hits: dict[str, int] = {}
        self.heap = PrioritySlotHeap()

    def put_entry(self, tenant_id: str, entry_key: str, payload: str) -> str:
        composite = encode_composite_key(tenant_id, entry_key)
        if composite not in self._entries and len(self._entries) >= self.capacity:
            victim = self.heap.pop_lowest_rank()
            if victim is not None:
                self._entries.pop(victim, None)
                self._hits.pop(victim, None)
        self._entries[composite] = payload
        rank = self._hits.get(composite, 0) + 1
        self._hits[composite] = rank
        self.heap.upsert_slot(composite, rank)
        return composite

    def get_entry(self, tenant_id: str, entry_key: str) -> str | None:
        composite = encode_composite_key(tenant_id, entry_key)
        value = self._entries.get(composite)
        if value is not None:
            rank = self._hits.get(composite, 0) + 1
            self._hits[composite] = rank
            self.heap.upsert_slot(composite, rank)
        return value
