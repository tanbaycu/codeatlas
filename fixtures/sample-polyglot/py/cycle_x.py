from .cycle_y import ping_y


def ping_x(level: int) -> str:
    """Hàm thuộc phụ thuộc vòng cố ý với cycle_y.py."""
    if level <= 0:
        return "x:0"
    return f"x:{level}->{ping_y(level - 1)}"
