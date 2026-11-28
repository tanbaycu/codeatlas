from .base_runner import AbstractTaskRunner
from .lease_lock import FencingLease


class JobDispatcher(AbstractTaskRunner):
    """Coordinates cron job locking, execution, and retry scheduling."""

    def __init__(self, lease: FencingLease) -> None:
        super().__init__(base_ms=200, cap_ms=15_000)
        self.lease = lease

    def dispatch_cron_job(self, job_id: str, worker_id: str, attempt: int, handler) -> dict:
        if not self.lease.acquire(job_id, worker_id):
            return {"status": "locked", "retry_ms": self.schedule_retry(attempt)}
        result = handler(job_id)
        self.lease.release(job_id, worker_id)
        return {"status": "completed", "result": result}
