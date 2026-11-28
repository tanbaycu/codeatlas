from ..base import BaseWorker
from ..cycle_x import ping_x


class PipelineWorker(BaseWorker):
    """Lớp con kiểm thử relative import hai cấp (..) và lời gọi self.helper()."""

    def format_task(self, task: str) -> str:
        return self.helper(f"task-{task}")

    def execute(self, task: str) -> str:
        boot = super().run()
        formatted = self.format_task(task)
        cycle_trace = ping_x(1)
        return f"{boot}|{formatted}|{cycle_trace}"
