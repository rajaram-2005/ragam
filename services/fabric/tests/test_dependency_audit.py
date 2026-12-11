import importlib.util
from pathlib import Path

SCRIPT = Path(__file__).parents[1] / "scripts" / "audit_python_deps.py"
SPEC = importlib.util.spec_from_file_location("audit_python_deps", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(MODULE)


def test_yanked_numpy_release_is_reported(monkeypatch):
    monkeypatch.setattr(MODULE, "fetch_advisories", lambda _package: [])
    monkeypatch.setattr(
        MODULE,
        "fetch_pypi_release",
        lambda _package, _version: {
            "info": {},
            "files": [
                {
                    "filename": "numpy-2.0.0-cp311.whl",
                    "yanked": True,
                    "yanked_reason": "Memory corruption; upgrade to 18.1.1",
                    "url": "https://files.pythonhosted.org/numpy.whl",
                }
            ],
        },
    )
    findings, clean = MODULE.audit({"numpy": "2.0.0"})
    assert not clean
    assert len(findings) == 1
    assert findings[0]["kind"] == "yanked_release"
    assert findings[0]["severity"] == "high"
    assert "18.1.1" in findings[0]["summary"]


def test_non_yanked_numpy_release_passes_yank_check(monkeypatch):
    monkeypatch.setattr(MODULE, "fetch_advisories", lambda _package: [])
    monkeypatch.setattr(
        MODULE,
        "fetch_pypi_release",
        lambda _package, _version: {
            "info": {},
            "files": [
                {"filename": "numpy-2.0.1-cp311.whl", "yanked": False, "yanked_reason": None}
            ],
        },
    )
    findings, clean = MODULE.audit({"numpy": "2.0.1"})
    assert findings == []
    assert len(clean) == 1
    assert "not yanked" in clean[0]


def test_any_yanked_distribution_file_marks_release_yanked(monkeypatch):
    monkeypatch.setattr(MODULE, "fetch_advisories", lambda _package: [])
    monkeypatch.setattr(
        MODULE,
        "fetch_pypi_release",
        lambda _package, _version: {
            "info": {},
            "files": [
                {"filename": "numpy.whl", "yanked": False},
                {"filename": "numpy.tar.gz", "yanked": True, "yanked_reason": "broken sdist"},
            ],
        },
    )
    findings, clean = MODULE.audit({"numpy": "2.0.2"})
    assert len(findings) == 1
    assert findings[0]["kind"] == "yanked_release"
    assert clean == []


def test_missing_or_malformed_pypi_release_fails_closed(monkeypatch):
    monkeypatch.setattr(MODULE, "fetch_advisories", lambda _package: [])
    monkeypatch.setattr(
        MODULE,
        "fetch_pypi_release",
        lambda _package, _version: {"info": {}, "files": []},
    )
    try:
        MODULE.audit({"av": "18.1.1"})
    except ValueError as error:
        assert "no release files" in str(error)
    else:
        raise AssertionError("malformed PyPI metadata must not be treated as clean")


def test_pypi_transport_error_is_not_clean(monkeypatch):
    import urllib.error

    monkeypatch.setattr(MODULE, "fetch_advisories", lambda _package: [])
    def unavailable(_package, _version):
        raise urllib.error.URLError("offline")
    monkeypatch.setattr(MODULE, "fetch_pypi_release", unavailable)
    try:
        MODULE.audit({"av": "18.1.1"})
    except urllib.error.URLError:
        pass
    else:
        raise AssertionError("unavailable PyPI metadata must fail closed")
