"""A child of a T7 check reads the Central day that its parent's gate reads."""
import os

held = os.environ.get("T7_HELD_INSTANT")
if held:
    from datetime import datetime

    from store import clock

    moment = datetime.fromisoformat(held)
    clock._current = lambda: moment
