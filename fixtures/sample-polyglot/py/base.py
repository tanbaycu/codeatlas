class BaseWorker:
    """Lớp nền dùng để kiểm thử quan hệ kế thừa và lời gọi self.helper()."""

    def __init__(self, name: str) -> None:
        self.name = name

    def helper(self, value: str) -> str:
        return f"{self.name}:{value.strip().lower()}"

    def run(self) -> str:
        return self.helper("ready")
