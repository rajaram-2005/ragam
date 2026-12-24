"""Wind-domain vocabulary: telemetry keys <-> fault domains <-> playbooks.

This module is the **join** between the three things that must agree for the
package to be coherent:

    WIND_TELEMETRY_KEYS  ->  FAULT_DOMAINS  ->  skills/*/SKILL.md

Every telemetry key the contract advertises maps to a fault domain here, and
every fault domain (except ``nominal``) has a playbook. ``assert_domain_coverage``
proves that invariant at import time, so a new telemetry key without a domain,
or a domain without a playbook, fails loudly in the test suite instead of
silently dropping a critical alert in the field.
"""

from __future__ import annotations

from typing import Dict, Optional, Tuple

from .contracts import FAULT_DOMAINS, WIND_TELEMETRY_KEYS

# ---------------------------------------------------------------------------
# Telemetry key -> fault domain. MUST cover every key in WIND_TELEMETRY_KEYS.
# ---------------------------------------------------------------------------
METRIC_TO_DOMAIN: Dict[str, str] = {
    "gearbox_bearing_temp_c": "gearbox_overheat",
    "gearbox_oil_temp_c": "gearbox_overheat",
    "gen_winding_temp_c": "generator_overheat",
    "gen_speed_rpm": "generator_drift",
    "power_kw": "power_curve_deviation",
    "rotor_rpm": "power_curve_deviation",
    "pitch_deg": "pitch_fault",
    "nacelle_temp_c": "nacelle_thermal",
    "wind_speed": "wind_anomaly",
}

# Domains that genuinely represent "nothing is wrong".
NOMINAL_DOMAINS: Tuple[str, ...] = ("nominal",)

# Wind-speed bands (m/s) used for regime-aware baselines. Keeping a separate
# baseline per band stops a normal gust from being read as a gearbox fault.
REGIME_WIND_LOW = 4.0
REGIME_WIND_HIGH = 11.0

# Per-metric physical plausibility ranges, used to bound deadband tolerances
# and to sanity-check incoming telemetry.
METRIC_RANGES: Dict[str, float] = {
    "wind_speed": 30.0,
    "rotor_rpm": 25.0,
    "power_kw": 4000.0,
    "pitch_deg": 90.0,
    "gearbox_bearing_temp_c": 120.0,
    "gearbox_oil_temp_c": 120.0,
    "gen_speed_rpm": 2000.0,
    "gen_winding_temp_c": 160.0,
    "nacelle_temp_c": 80.0,
}


def domain_for_metric(metric: Optional[str]) -> str:
    """Fault domain driven by ``metric``; ``nominal`` when unknown/absent."""
    if not metric:
        return "nominal"
    return METRIC_TO_DOMAIN.get(metric, "nominal")


def regime_for_wind(wind_speed: float) -> str:
    """Classify wind speed into the regime a baseline is kept for."""
    if wind_speed < REGIME_WIND_LOW:
        return "low_wind"
    if wind_speed > REGIME_WIND_HIGH:
        return "high_wind"
    return "mid_wind"


def metric_range(metric: str) -> float:
    """Plausible absolute range for ``metric`` (100.0 when unknown)."""
    return METRIC_RANGES.get(metric, 100.0)


def assert_domain_coverage(skill_domains: Tuple[str, ...]) -> None:
    """Raise ``AssertionError`` if keys, domains and playbooks disagree.

    Called by the test suite and available to integrators. This is the guard
    that keeps the three vocabularies fitted to each other.
    """
    missing_keys = [k for k in WIND_TELEMETRY_KEYS if k not in METRIC_TO_DOMAIN]
    if missing_keys:
        raise AssertionError(
            f"telemetry keys with no fault domain: {missing_keys}"
        )
    unknown = [d for d in METRIC_TO_DOMAIN.values() if d not in FAULT_DOMAINS]
    if unknown:
        raise AssertionError(f"domains not declared in FAULT_DOMAINS: {sorted(set(unknown))}")
    uncovered = [
        d for d in FAULT_DOMAINS
        if d not in NOMINAL_DOMAINS and d not in skill_domains
    ]
    if uncovered:
        raise AssertionError(f"fault domains with no skill playbook: {uncovered}")
