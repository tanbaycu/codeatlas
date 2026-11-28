from .cycle_x import ping_x


def ping_y(level: int) -> str:
    """Hàm thuộc phụ thuộc vòng cố ý với cycle_x.py."""
    if level <= 0:
        return "y:0"
    return f"y:{level}->{ping_x(level - 1)}"
