"""Sparsiz benchmark — raw bytes vs compressed bytes, with a human table.

Run:  python -m sparsiz.benchmark
(or)   python sparsiz/benchmark.py
"""

from __future__ import annotations

import math
import random

from .compress import compress_telemetry


def _synthetic_telemetry(n: int = 5000, redundancy: float = 0.6, noise: float = 0.05) -> list:
    """A realistic SCADA-ish stream: long stretches of near-constant readings
    (high redundancy) with slow drift and a little sensor noise."""
    rng = random.Random(1337)
    out = []
    v = 50.0
    for _ in range(n):
        if rng.random() < redundancy:
            out.append(v)  # unchanged reading -> should be dropped
        else:
            v += rng.uniform(-0.4, 0.4)
            out.append(round(v + rng.uniform(-noise, noise), 4))
    return out


def main() -> dict:
    data = _synthetic_telemetry()
    rep = compress_telemetry(data, scale=1000.0)

    print("Sparsiz telemetry compression benchmark")
    print("=" * 48)
    print(f" samples               : {rep['num_values']}")
    print(f" non-redundant samples : {rep['non_redundant_samples']}")
    print(f" redundant dropped     : {rep['redundant_dropped']}")
    print(f" raw bytes             : {rep['raw_bytes']}")
    print(f" compressed bytes      : {rep['compressed_bytes']}")
    print(f" bytes saved           : {rep['bytes_saved']}")
    print(f" compression ratio     : {rep['compression_ratio']:.2f}x")
    print(f" method                : {rep['method']}")
    return rep


if __name__ == "__main__":
    main()
