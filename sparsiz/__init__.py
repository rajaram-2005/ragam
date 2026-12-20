"""Sparsiz — Efficiency & Telemetry Compression layer.

Drops redundant SCADA-style readings and shrinks the rest. The wire format is a
header plus delta-encoded, quantized samples, then a zlib deflate — the same
family of tricks AeroZip uses for telemetry: send the *first* value absolutely,
then only the *changes*, coarsened to a fixed resolution, and let the entropy
coder mop up the rest.

Public API:
  * ``compress_telemetry(values, scale=1000)`` -> report dict (+ bytes available)
  * ``decompress_telemetry(blob)``             -> reconstructed values (round-trip)
  * ``benchmark(values, scale=1000)``          -> raw vs compressed comparison
"""

from .compress import compress_telemetry, decompress_telemetry, benchmark
from .adaptive import BandwidthGovernor, compress_adaptive, estimate_link_quality

__all__ = [
    "compress_telemetry",
    "decompress_telemetry",
    "benchmark",
    "BandwidthGovernor",
    "compress_adaptive",
    "estimate_link_quality",
]
