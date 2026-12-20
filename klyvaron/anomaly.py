"""Deterministic anomaly scorer + explanation text.

The score is deliberately simple and fully explainable:

    score = |residual| / threshold

so ``score > 1`` means the observation sits outside the current (adaptive)
control band. Severity bands make downstream routing trivial.
"""

from __future__ import annotations

__all__ = ["score_event", "severity_of"]

OK = "ok"
WARNING = "warning"
CRITICAL = "critical"


def severity_of(score: float, is_anomaly: bool) -> str:
    if not is_anomaly:
        return OK
    return CRITICAL if score > 2.0 else WARNING


def score_event(residual: float, threshold: float):
    """Return ``(score, is_anomaly, severity)`` for a residual vs threshold."""
    if threshold <= 0:
        threshold = 1e-9
    score = abs(residual) / threshold
    is_anomaly = score > 1.0
    return score, is_anomaly, severity_of(score, is_anomaly)


def explain(
    channel: str,
    *,
    value: float,
    forecast: float,
    residual: float,
    threshold: float,
    score: float,
    is_anomaly: bool,
    drift: bool,
    drift_reason: str,
) -> str:
    if is_anomaly:
        text = (
            f"Anomaly on '{channel}': observed {value:.3f} vs forecast "
            f"{forecast:.3f} (residual {residual:+.3f}) exceeds dynamic threshold "
            f"{threshold:.3f} (score {score:.2f}, {severity_of(score, is_anomaly)})."
        )
    else:
        text = (
            f"Nominal on '{channel}': residual {residual:+.3f} within dynamic "
            f"threshold {threshold:.3f} (score {score:.2f})."
        )
    if drift:
        text += " " + drift_reason
    return text


def adaptation_card(
    *,
    channel: str,
    trigger: str | None,
    sigma_before: float,
    sigma_after: float,
    base_before: float,
    base_after: float,
    threshold_before: float,
    threshold_after: float,
    regime: str = "default",
    ts: float | None = None,
    n_since_adapt: int = 0,
    drift_reason: str = "",
) -> dict:
    """Build a structured, plain-English explainability card for a threshold shift.

    This is the "Why I Adapted" object plant engineers see: WHY the model moved
    its control band, by how much, in which operating regime, and a one-line
    sentence they can paste into a shift log. Fully deterministic, zero ML.
    """
    pct = ((sigma_after - sigma_before) / sigma_before * 100.0) if sigma_before else 0.0
    regime_text = f" (regime: {regime})" if regime and regime != "default" else ""
    plain = (
        f"Rolling variance shifted {pct:+.1f}% over {n_since_adapt} samples"
        f"{regime_text}; upper control bound adjusted from "
        f"{threshold_before:.3f} to {threshold_after:.3f} to retain sensitivity "
        f"while avoiding alarm fatigue."
    )
    return {
        "type": "threshold_adaptation",
        "channel": channel,
        "trigger": trigger,
        "regime": regime,
        "sigma_before": sigma_before,
        "sigma_after": sigma_after,
        "sigma_pct_change": round(pct, 2),
        "base_before": base_before,
        "base_after": base_after,
        "threshold_before": threshold_before,
        "threshold_after": threshold_after,
        "n_since_adapt": n_since_adapt,
        "plain_english": plain,
        "detail": drift_reason,
        "ts": ts,
    }
