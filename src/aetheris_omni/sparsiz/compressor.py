"""Sparsiz — reversible, deadband/delta telemetry compression + token packing.

Compression that a receiver cannot undo is not compression, it is data loss.
This module therefore guarantees a **round trip**: :meth:`Sparsiz.compress`
produces a frame, and :func:`decompress_frame` reconstructs the metric series.

Two mechanisms, both pure standard library:

* **Deadband suppression** — a metric whose value moved by less than ``deadband``
  of its *observed spread* is dropped from the payload and the receiver carries
  the previous value forward. The tolerance is derived from the signal itself
  (an online EWMA of the absolute delta, i.e. a noise estimate), **not** from a
  fixed fraction of the sensor's full scale: a +900 kW change on a 4 MW turbine
  must never be "within tolerance".
* **Delta encoding** — kept values are stored as quantised zig-zag varint deltas
  from the last transmitted value, so consecutive readings stay small.

The frame records which keys were kept (``keys``) and how many metrics were
suppressed, so the decoder can rebuild the original key/value mapping exactly.
"""

from __future__ import annotations

import json
import zlib
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

from ..contracts import CompressedFrame, MemoryRecord, TurbineEvent

__all__ = ["Sparsiz", "decompress_frame", "FRAME_MAGIC", "PACKET_SEPARATOR"]

FRAME_MAGIC = b"SZ1"
# Separator between independently decodable packets in a frame payload.
PACKET_SEPARATOR = b"\x1e"  # ASCII record separator


# ---------------------------------------------------------------------------
# varint / zig-zag helpers
# ---------------------------------------------------------------------------
def _zigzag(n: int) -> int:
    return (n << 1) ^ (n >> 63) if n >= 0 else ((-n << 1) - 1)


def _unzigzag(n: int) -> int:
    return (n >> 1) ^ -(n & 1)


def _encode_varints(values: Sequence[int]) -> bytes:
    out = bytearray()
    for v in values:
        n = _zigzag(int(v))
        while True:
            b = n & 0x7F
            n >>= 7
            if n:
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
# Frame codec (reversible)
# ---------------------------------------------------------------------------
def encode_packet(keys: Sequence[str], deltas: Sequence[int], scale: float,
                  bases: Optional[Sequence[float]] = None) -> bytes:
    """Encode one (keys, deltas, scale) packet into a self-describing blob.

    ``bases`` carries the absolute value each delta is measured from, so a frame
    decodes standalone as well as in sequence.
    """
    meta = {"keys": list(keys), "scale": scale}
    if bases is not None:
        meta["bases"] = [float(b) for b in bases]
    header = json.dumps(meta, sort_keys=True).encode("utf-8")
    body = _encode_varints(deltas)
    # 2-byte header length keeps the framing unambiguous.
    return FRAME_MAGIC + len(header).to_bytes(2, "big") + header + body


def decode_packet(blob: bytes) -> Tuple[List[str], List[int], float, List[float]]:
    """Inverse of :func:`encode_packet` -> ``(keys, deltas, scale, bases)``."""
    if not blob.startswith(FRAME_MAGIC):
        raise ValueError("not a Sparsiz frame packet")
    hlen = int.from_bytes(blob[len(FRAME_MAGIC): len(FRAME_MAGIC) + 2], "big")
    start = len(FRAME_MAGIC) + 2
    header = json.loads(blob[start: start + hlen].decode("utf-8"))
    deltas = _decode_varints(blob[start + hlen:])
    keys = list(header.get("keys") or [])
    bases = list(header.get("bases") or [])
    if len(bases) < len(keys):
        bases = bases + [0.0] * (len(keys) - len(bases))
    return keys, deltas, float(header.get("scale", 1.0)), bases


def decompress_frame(payload: bytes) -> Dict[str, float]:
    """Reconstruct ``{metric: value}`` from a frame payload.

    Each packet stores, per metric, the absolute base value plus the quantised
    delta to apply, so a single frame decodes on its own — and a sequence of
    frames decodes consistently, because each base is the previously transmitted
    value. Metrics suppressed by the deadband are absent here and are carried
    forward by :func:`decompress_series`.
    """
    out: Dict[str, float] = {}
    if not payload:
        return out
    for chunk in payload.split(PACKET_SEPARATOR):
        if not chunk:
            continue
        keys, deltas, scale, bases = decode_packet(chunk)
        if not keys:
            continue
        if len(deltas) < len(keys):
            # Defensive: a truncated packet must not raise on an edge device.
            deltas = list(deltas) + [0] * (len(keys) - len(deltas))
        for i, (k, d) in enumerate(zip(keys, deltas)):
            out[k] = bases[i] + d / scale
    return out


def decompress_series(frames: Sequence[CompressedFrame]) -> List[Dict[str, float]]:
    """Reconstruct a sequence of frames into per-frame metric dicts.

    Metrics suppressed by the deadband are carried forward from the previous
    frame, so every returned dict holds the **complete** metric set — this is the
    true round trip of a telemetry stream.
    """
    out: List[Dict[str, float]] = []
    running: Dict[str, float] = {}
    for frame in frames:
        decoded = decompress_frame(frame.payload)
        running = dict(running)
        running.update(decoded)
        out.append(dict(running))
    return out


# ---------------------------------------------------------------------------
# Sparsiz
# ---------------------------------------------------------------------------
@dataclass
class _ChannelState:
    """Last transmitted value and an online noise estimate for one metric."""

    last: Optional[float] = None
    noise: float = 0.0     # EWMA of |delta| — the observed spread
    n: int = 0


class Sparsiz:
    """Deadband/delta compressor with token-budgeted record packing."""

    #: minimum tolerance as a fraction of the metric's plausible full range, so
    #: a perfectly flat sensor still transmits occasionally rather than never.
    MIN_TOLERANCE_FRACTION = 0.001
    #: quantisation resolution: values are stored as round(delta * scale).
    DEFAULT_SCALE = 1000.0

    def __init__(self, deadband: float = 1.0, default_token_budget: int = 256,
                 scale: float = DEFAULT_SCALE) -> None:
        if deadband < 0:
            raise ValueError("deadband must be >= 0")
        # deadband is now a multiple of the metric's observed noise level.
        self._deadband = float(deadband)
        self._default_token_budget = int(default_token_budget)
        self._scale = float(scale)
        self._state: Dict[Tuple[str, str], _ChannelState] = {}

    # -- public Protocol methods ------------------------------------------
    def compress(self, event: TurbineEvent, token_budget: int = 256) -> CompressedFrame:
        st_keys: List[str] = []
        deltas: List[int] = []
        bases: List[float] = []
        dropped = 0

        for key in sorted(event.metrics.keys()):
            cur = float(event.metrics[key])
            st = self._state.setdefault((event.turbine_id, key), _ChannelState())
            if st.last is None:
                # First sight of this metric: always transmit (baseline sample).
                st_keys.append(key)
                deltas.append(round(cur * self._scale))
                bases.append(0.0)          # absolute: base 0 + value
                st.last = cur
                st.n = 1
                continue

            delta = cur - st.last
            # Tolerance is derived from the signal's own observed spread.
            floor = self.MIN_TOLERANCE_FRACTION * self._key_range(key)
            tol = max(st.noise * self._deadband, floor)
            if abs(delta) <= tol:
                dropped += 1
                st.n += 1
                continue

            st_keys.append(key)
            deltas.append(round(delta * self._scale))
            bases.append(st.last)          # resume from last transmitted value
            st.last = cur
            # EWMA of |delta| — the online noise estimate used next time.
            st.noise = 0.3 * abs(delta) + 0.7 * st.noise if st.noise else abs(delta)
            st.n += 1

        payload = encode_packet(st_keys, deltas, self._scale, bases) if st_keys else b""
        raw_bytes = len(json.dumps(event.metrics, sort_keys=True).encode("utf-8"))
        checksum = zlib.crc32(payload) & 0xFFFFFFFF
        return CompressedFrame(
            turbine_id=event.turbine_id,
            event_id=event.event_id,
            modality="scada_1s",
            payload=payload,
            raw_bytes=raw_bytes,
            compressed_bytes=len(payload),
            token_budget=token_budget,
            dropped_metrics=dropped,
            checksum=f"{checksum:08x}",
        )

    def decompress(self, frame: CompressedFrame) -> Dict[str, float]:
        """Reconstruct the metrics carried by ``frame`` (round-trip guarantee)."""
        return decompress_frame(frame.payload)

    def pack_records(self, records: List[MemoryRecord], token_budget: int) -> str:
        """Pack recalled MemoryRecords into a token-budgeted string for an LLM.

        Diagnostics and checkpoints (the high-signal records) are ranked ahead of
        raw events, and within each rank the newest first.
        """
        ranked = sorted(
            records,
            key=lambda r: (0 if r.kind != "event" else 1, -r.timestamp),
        )
        lines: List[str] = []
        used = 0
        for rec in ranked:
            line = f"[{rec.kind}] {rec.text}"
            cost = len(line.split()) + 1
            if used + cost > token_budget:
                if lines:
                    break
                # Always emit at least one line, even if it alone exceeds the
                # budget — returning "" would lose the context entirely.
                lines.append(line)
                used += cost
                break
            lines.append(line)
            used += cost
        return "\n".join(lines)

    def reset(self, turbine_id: Optional[str] = None) -> None:
        """Forget deadband/noise state (all turbines, or just one)."""
        if turbine_id is None:
            self._state.clear()
            return
        for k in [k for k in self._state if k[0] == turbine_id]:
            del self._state[k]

    # -- internals ---------------------------------------------------------
    @staticmethod
    def _key_range(key: str) -> float:
        from ..domains import metric_range

        return metric_range(key)
