"""Klyvaron — online, non-ML adaptive + predictive engine.

A live streaming model: every observation updates state in place (level,
trend, seasonality, an adaptive threshold and a CUSUM accumulator) and emits a
JSON event that explains *why* the model adapted. No ML weights, no GPU, fully
deterministic and explainable.

Sub-modules:
  - online.py   : EWMA / damped additive Holt-Winters next-step prediction.
  - drift.py    : online CUSUM + dynamic-threshold concept-drift detection.
  - anomaly.py  : deterministic anomaly scorer + human-readable explanation.
  - engine.py   : per-channel orchestration (the online model facade).
"""

from .online import HoltWinters, Ewma
from .drift import DynamicThreshold, Cusum
from .anomaly import score_event, severity_of
from .engine import Klyvaron, get_engine, Reading

__all__ = [
    "HoltWinters",
    "Ewma",
    "DynamicThreshold",
    "Cusum",
    "score_event",
    "severity_of",
    "Klyvaron",
    "get_engine",
    "Reading",
]
