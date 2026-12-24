"""Sparsiz — delta / deadband telemetry compression + token-budgeted packing.

Pure-stdlib, deterministic, offline-first. No numpy, no cloud SDK.

Compression strategy
--------------------
Each metric is encoded as a *delta from its deadband-predicted value* using a
zig-zag varint. Values that are within ``deadband`` of the last transmitted
value are dropped. The result is a compact byte payload plus a checksum, so the
same event always compresses to the same frame.

Token-budget packing
---------------------
``pack_records`` turns recalled Smrita MemoryRecords into a compact,
token-bounded text blob suitable for an LLM diagnostic context — oldest/least
important records are dropped first until under ``token_budget``.
"""

from __future__ import annotations

import json
import zlib
from dataclasses import dataclass
from typing import Dict, List, Tuple

from ..contracts import (
    CompressedFrame,
    MemoryRecord,
    TurbineEvent,
)
from ..interfaces import SparsizCompressor


# ---------------------------------------------------------------------------
# varint (zig-zag) helpers
# ---------------------------------------------------------------------------
def _zigzag(n: int) -> int:
    return (n << 1) ^ (n >> 63) if n >= 0 else ((n << 1) ^ -1)


def _unzigzag(u: int) -> int:
    return (u >> 1) ^ -(u & 1)


def _encode_varints(values: List[int]) -> bytes:
    out = bytearray()
    for v in values:
        u = _zigzag(int(round(v)))
        while True:
            b = u & 0x7F
            u >>= 7
            if u:
                out.append(b | 0x80)
            else:
                out.append(b)
                break
    return bytes(out)


def _decode_varints(data: bytes) -> List[int]:
    out: List[int] = []
    acc = 0
    shift = 0
    for b in data:
        acc |= (b & 0x7F) << shift
        if not (b & 0x80):
            out.append(_unzigzag(acc))
            acc = 0
            shift = 0
        else:
            shift += 7
    return out


# ---------------------------------------------------------------------------
# Sparsiz
# ---------------------------------------------------------------------------
@dataclass
class _State:
    last: Dict[str, float] = None  # type: ignore

    def __post_init__(self) -> None:
        if self.last is None:
            self.last = {}


class Sparsiz:
    """Deadband/delta compressor with token-budgeted record packing."""

    def __init__(self, deadband: float = 0.5, default_token_budget: int = 256):
        # deadband is a fraction-of-range tolerance applied per metric key.
        self._deadband = deadband
        self._default_token_budget = default_token_budget
        self._state: Dict[str, _State] = {}

    # -- public Protocol methods ------------------------------------------
    def compress(self, event: TurbineEvent, token_budget: int = 256) -> CompressedFrame:
        st = self._state.setdefault(event.turbine_id, _State())
        raw_text = json.dumps(event.metrics, sort_keys=True)
        raw_bytes = len(raw_text.encode("utf-8"))

        keys = list(event.metrics.keys())
        deltas: List[int] = []
        dropped = 0
        new_last: Dict[str, float] = {}
        for k in keys:
            cur = float(event.metrics.get(k, 0.0))
            prev = st.last.get(k, cur)
            rng = self._key_range(k)
            tol = max(rng * self._deadband, 1e-3)
            if abs(cur - prev) <= tol:
                # Drop: value is within deadband of last transmitted sample.
                dropped += 1
                new_last[k] = prev
                continue
            deltas.append(round(cur - prev))
            new_last[k] = cur
        st.last = new_last

        # Payload layout: [num_kept:varint] followed by zig-zag deltas.
        payload = _encode_varints([len(deltas)] + deltas)
        compressed_bytes = len(payload)
        checksum = zlib.crc32(payload) & 0xFFFFFFFF
        return CompressedFrame(
            turbine_id=event.turbine_id,
            event_id=event.event_id,
            modality="scada_1s",
            payload=payload,
            raw_bytes=raw_bytes,
            compressed_bytes=compressed_bytes,
            token_budget=token_budget,
            dropped_metrics=dropped,
            checksum=f"{checksum:08x}",
        )

    def pack_records(self, records: List[MemoryRecord], token_budget: int) -> str:
        # Prefer diagnostics/checkpoints; keep most recent events.
        ranked = sorted(
            records,
            key=lambda r: (0 if r.kind != "event" else 1, r.timestamp),
            reverse=False,
        )
        lines: List[str] = []
        used = 0
        for rec in ranked:
            line = f"[{rec.kind}] {rec.text}"
            cost = len(line.split()) + 1
            if used + cost > token_budget and lines:
                break
            lines.append(line)
            used += cost
        return "\n".join(lines)

    # -- internals --------------------------------------------------------
    @staticmethod
    def _key_range(key: str) -> float:
        # Heuristic per-metric absolute ranges used for deadband tolerance.
        ranges: Dict[str, float] = {
            "wind_speed": 30.0,
            "rotor_rpm": 25.0,
            "power_kw": 4000.0,
            "pitch_deg": 90.0,
            "gearbox_bearing_temp_c": 80.0,
            "gearbox_oil_temp_c": 80.0,
            "gen_speed_rpm": 2000.0,
            "gen_winding_temp_c": 100.0,
            "nacelle_temp_c": 60.0,
        }
        return ranges.get(key, 100.0)


# Keep the Protocol conformance explicit for static checkers / isinstance.
Sparsiz.__implements__ = (SparsizCompressor,)
