"""Run the pinned packaged API scanner with secret-free exception markers.

The packaged scanner catches broad exceptions and prints only the class. Trace
only its own Python frames, recording fixed class/stage names and line numbers,
never exception messages, local variables, API responses or request contents.
"""
import runpy
import sys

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
    sys.path.insert(0, "/zap")
    sys.argv[0] = SCRIPT
    sys.settrace(trace)
    try:
        runpy.run_path(SCRIPT, run_name="__main__")
    finally:
        sys.settrace(None)
