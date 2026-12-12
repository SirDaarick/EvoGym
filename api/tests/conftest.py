import pytest


@pytest.fixture(autouse=True)
def _no_real_ai_credentials(monkeypatch):
    """A developer's own keys must not turn unit tests into real, billed requests."""
    for name in ("OPENROUTER_API_KEY", "JEV_API_KEY"):
        monkeypatch.delenv(name, raising=False)
