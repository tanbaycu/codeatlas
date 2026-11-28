def encode_composite_key(namespace: str, raw_key: str) -> str:
    """Build a canonical composite identifier from two string segments."""
    return f"{namespace}:{raw_key}"
