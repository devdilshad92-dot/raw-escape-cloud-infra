from pathlib import Path

import pytest

from app.core import config


def test_settings_loads_repo_root_env_from_backend_cwd(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Settings resolves root .env even when uvicorn runs from backend/."""
    repo_root = tmp_path / "repo"
    backend_dir = repo_root / "backend"
    backend_dir.mkdir(parents=True)
    (repo_root / ".env").write_text(
        "RAZORPAY_KEY_ID=rzp_test_from_root\n"
        "RAZORPAY_KEY_SECRET=secret_from_root\n"
        "RAZORPAY_WEBHOOK_SECRET=webhook_from_root\n",
        encoding="utf-8",
    )

    monkeypatch.delenv("RAZORPAY_KEY_ID", raising=False)
    monkeypatch.delenv("RAZORPAY_KEY_SECRET", raising=False)
    monkeypatch.delenv("RAZORPAY_WEBHOOK_SECRET", raising=False)
    monkeypatch.chdir(backend_dir)

    settings = config.Settings(
        _env_file=(repo_root / ".env", backend_dir / ".env", Path(".env")),
    )
    assert settings.razorpay_key_id == "rzp_test_from_root"
    assert settings.razorpay_key_secret == "secret_from_root"
    assert settings.razorpay_webhook_secret == "webhook_from_root"


def test_settings_real_env_overrides_env_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Explicit process environment variables must take precedence over .env files."""
    env_file = tmp_path / ".env"
    env_file.write_text("RAZORPAY_KEY_ID=rzp_test_from_file\n", encoding="utf-8")
    monkeypatch.setenv("RAZORPAY_KEY_ID", "rzp_live_from_process_env")

    settings = config.Settings(_env_file=(env_file,))
    assert settings.razorpay_key_id == "rzp_live_from_process_env"

