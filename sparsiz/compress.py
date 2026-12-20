"""Delta / quantized telemetry compression (AeroZip-SCADA style).

Pipeline
--------
1. First sample stored absolutely.
2. Every subsequent sample stored as ``round((x - prev) * scale)`` — a *delta*.
   If a reading is unchanged within the quantisation step it is dropped entirely
   (``redundant_dropped``) — this is the "drop redundant readings" behaviour.
3. Deltas are packed as the narrowest integer width that fits (int16 or int32).
4. Header (counts, width, scale) + packed deltas are zlib-compressed for the
   wire payload.

The whole thing is deterministic and reversible (modulo the quantisation step),
so a receiver can rebuild the original series.
"""

from __future__ import annotations

import struct
import zlib
from typing import List, Sequence

__all__ = ["compress_telemetry", "decompress_telemetry", "benchmark"]

_MAGIC = b"AER1"


def _quantize(values: Sequence[float], scale: float, keep_all: bool = False):
    """Return (deltas, redundant_dropped) where deltas keep only non-redundant steps.

    When ``keep_all`` is set (a full-resolution burst), every sample is stored as
    a delta even if it is unchanged within the quantisation step — the sample is
    kept, but it still stores a (zero) delta rather than being dropped entirely.
    """
    deltas: List[int] = []
    redundant = 0
    prev = 0.0
    first = True
    for v in values:
        if first:
            deltas.append(int(round(v * scale)))
            prev = v
            first = False
            continue
        d = int(round((v - prev) * scale))
        if d == 0:
            if keep_all:
                deltas.append(0)  # preserve the sample, store a zero delta
            else:
                redundant += 1  # identical within quantisation -> drop it
            continue
        deltas.append(d)
        prev = v
    return deltas, redundant


def compress_telemetry(
    values: Sequence[float],
    scale: float = 1000.0,
    *,
    keep_all: bool = False,
) -> dict:
    """Compress a list of sensor readings.

    Returns a report with raw/compressed byte counts, the compression ratio, the
    number of redundant readings dropped, and a ``blob`` (bytes) suitable for the
    wire. ``decompress_telemetry(blob)`` recovers the (quantised) series.

    ``keep_all=True`` disables redundant-sample dropping — used by the adaptive
    bandwidth layer to send a full-resolution *burst* the moment an anomaly score
    crosses the warning band.
    """
    values = [float(v) for v in values]
    n = len(values)

    raw = struct.pack("<%dd" % n, *values) if n else b""

    deltas, redundant = _quantize(values, scale, keep_all=keep_all)
    maxabs = max((abs(d) for d in deltas), default=0)
    width = 4 if maxabs > 32767 else 2
    fmt = (">%dh" % len(deltas)) if width == 2 else (">%di" % len(deltas))
    delta_bytes = struct.pack(fmt, *deltas) if deltas else b""

    header = struct.pack(">4sIIIId", _MAGIC, n, len(deltas), width, int(redundant), scale)
    payload = header + delta_bytes
    blob = zlib.compress(payload, 9)

    compressed_bytes = len(blob)
    return {
        "method": "aerozip-scada:delta+quantize+zlib",
        "num_values": n,
        "non_redundant_samples": len(deltas),
        "redundant_dropped": redundant,
        "scale": scale,
        "raw_bytes": len(raw),
        "compressed_bytes": compressed_bytes,
        "compression_ratio": (len(raw) / compressed_bytes) if compressed_bytes else 1.0,
        "bytes_saved": len(raw) - compressed_bytes,
        "blob": blob,
    }


def decompress_telemetry(blob: bytes) -> List[float]:
    """Reconstruct the (quantised) series from a blob produced above."""
    payload = zlib.decompress(blob)
    magic, n, nd, width, redundant, scale = struct.unpack(">4sIIIId", payload[:28])
    if magic != _MAGIC:
        raise ValueError("not an AeroZip-SCADA blob")
    fmt = (">%dh" % nd) if width == 2 else (">%di" % nd)
    deltas = struct.unpack(fmt, payload[28 : 28 + struct.calcsize(fmt)])
    out: List[float] = []
    prev = 0.0
    first = True
    di = 0
    for _ in range(n):
        if first:
            val = deltas[0] / scale
            first = False
            di = 1
        else:
            if di < len(deltas):
                val = prev + deltas[di] / scale
                di += 1
            else:
                val = prev  # redundant reading dropped on the wire
        out.append(val)
        prev = val
    return out


def benchmark(values: Sequence[float], scale: float = 1000.0) -> dict:
    """Compare raw vs compressed byte counts for a telemetry buffer."""
    rep = compress_telemetry(values, scale=scale)
    rep.pop("blob", None)
    return rep
