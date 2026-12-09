"""Run the pinned packaged API scanner with secret-free exception markers.

The packaged scanner catches broad exceptions and prints only the class. Trace
only its own Python frames, recording fixed class/stage names and line numbers,
never exception messages, local variables, API responses or request contents.
"""
import runpy
import shutil
import sys
from pathlib import Path

SCRIPT = "/zap/zap-api-scan.py"
CLASSES = frozenset({
    "AttributeError", "Exception", "ImportError", "IndexError", "KeyError",
    "ModuleNotFoundError", "OSError", "PermissionError", "RuntimeError",
    "TypeError", "ValueError", "NoUrlsException", "ScanNotStartedException",
})
STAGES = frozenset({"get_script_engine", "main", "<lambda>", "<listcomp>"})


def trace(frame, event, arg):
    if frame.f_code.co_filename != SCRIPT:
        return None
    if event == "exception":
        name = arg[0].__name__
        stage = frame.f_code.co_name
        if name in CLASSES and stage in STAGES:
            # Both names are selected from fixed constants, never log content.
            print(f"RAGAM_ZAP_EXCEPTION={name}:{stage}:{frame.f_lineno}", flush=True)
    return trace


if __name__ == "__main__":
    # The official container bundles this policy under its original user's home.
    # Our private UID-mapped home deliberately does not inherit that directory.
    # Seed the *unchanged* pinned-image policy before Java starts; otherwise the
    # packaged API scanner asks for API-Minimal and gets ScanNotStartedException.
    source = Path("/home/zap/.ZAP/policies/API-Minimal.policy")
    target = Path("/tmp/zap-home/.ZAP/policies/API-Minimal.policy")
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    target.chmod(0o600)
    print("RAGAM_ZAP_POLICY=API-Minimal:seeded", flush=True)
    sys.path.insert(0, "/zap")
    sys.argv[0] = SCRIPT
    sys.settrace(trace)
    try:
        runpy.run_path(SCRIPT, run_name="__main__")
    finally:
        sys.settrace(None)
