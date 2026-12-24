"""Telemetry — live ingest layer.

A lightweight async consumer that turns sensor packets (simulated, MQTT or Modbus)
into Klyvaron observations and Smrita memory writes. The simulated source needs no
broker and runs fully offline; MQTT/Modbus are optional and only imported when
explicitly enabled.
"""

from .consumer import (
    Packet,
    SimulatedSensorSource,
    MqttSensorSource,
    ModbusSensorSource,
    run,
)

__all__ = [
    "Packet",
    "SimulatedSensorSource",
    "MqttSensorSource",
    "ModbusSensorSource",
    "run",
]
