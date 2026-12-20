"""Adaptive Bandwidth Throttling for telemetry (Sparsiz).

On a constrained or flaky link Klyvaron should *shrink* its telemetry: coarsen
the quantisation so each delta needs fewer bytes and more readings collapse to
redundant (dropped) samples. But the instant an anomaly score crosses the
warning band, it switches to a **full-resolution burst** — fine quantisation and
no dropping — so the diagnostic detail that matters is never lost.

Deterministic, dependency-free, and explains its own choice in the report.
"""

from __future__ import annotations

from typing import Sequence

from .compress import compress_telemetry

__all__ = ["BandwidthGovernor", "compress_adaptive", "estimate_link_quality"]


class BandwidthGovernor:
    """Maps a link-quality estimate (0..1) to a quantisation scale.

    Healthy link  (q -> 1): fine scale  -> high fidelity, larger payloads.
    Weak link     (q -> 0): coarse scale -> small payloads, more redundancy dropped.
    """

    def __init__(
        self,
        default_scale: float = 1000.0,
        weak_scale: float = 100.0,
        min_scale: float = 10.0,
        warning_band: float = 1.0,
        burst_scale: float = 1000.0,
    ):
        self.default_scale = float(default_scale)
        self.weak_scale = float(weak_scale)
        self.min_scale = float(min_scale)
        self.warning_band = float(warning_band)
        self.burst_scale = float(burst_scale)
        self.link_quality = 1.0

    def update(self, link_quality: float) -> None:
        self.link_quality = max(0.0, min(1.0, float(link_quality)))

    def choose_scale(self) -> float:
        # Linear interpolation between weak and default scale by link quality.
        q = self.link_quality
        return self.weak_scale + (self.default_scale - self.weak_scale) * q

    def mode_for(self, anomaly_score: float) -> str:
        if anomaly_score >= self.warning_band:
            return "burst"
        return "throttled" if self.link_quality < 0.5 else "normal"


def estimate_link_quality(rtt_seconds: float, loss_rate: float = 0.0) -> float:
    """Heuristic 0..1 link quality from RTT and packet loss.

    Purely a helper so callers without their own probe can still feed the
    governor. RTT > 1s or loss > 20% collapses toward 0.
    """
    rtt_q = max(0.0, 1.0 - rtt_seconds / 1.0)
    loss_q = max(0.0, 1.0 - loss_rate / 0.2)
    return max(0.0, min(1.0, 0.6 * rtt_q + 0.4 * loss_q))


def compress_adaptive(
    values: Sequence[float],
    *,
    link_quality: float = 1.0,
    anomaly_score: float = 0.0,
    scale: float | None = None,
    warning_band: float = 1.0,
    governor: "BandwidthGovernor | None" = None,
) -> dict:
    """Compress ``values`` with link-adaptive fidelity.

    Returns the standard compression report plus ``mode`` ("burst" | "throttled"
    | "normal"), the ``scale`` actually used, and the ``link_quality`` consumed.
    """
    gov = governor or BandwidthGovernor(warning_band=warning_band)
    gov.update(link_quality)

    mode = gov.mode_for(anomaly_score)
    if mode == "burst":
        used_scale = float(scale) if scale is not None else gov.burst_scale
        rep = compress_telemetry(values, scale=used_scale, keep_all=True)
        rep["mode"] = "burst"
    else:
        used_scale = float(scale) if scale is not None else gov.choose_scale()
        rep = compress_telemetry(values, scale=used_scale)
        rep["mode"] = mode

    rep["scale_used"] = used_scale
    rep["link_quality"] = round(gov.link_quality, 4)
    rep["warning_band"] = warning_band
    return rep
