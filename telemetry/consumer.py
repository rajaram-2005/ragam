"""Async sensor consumer feeding Klyvaron + Smrita + the alert layer.

Sources
-------
* ``SimulatedSensorSource`` — generates realistic packets offline (no broker).
* ``MqttSensorSource``      — subscribes to an MQTT topic (needs ``paho-mqtt``).
* ``ModbusSensorSource``    — polls Modbus TCP holding registers (needs ``pymodbus``).

Both networked sources are imported lazily so the module imports cleanly without
those optional packages installed. Packets may carry an optional ``tenant`` /
``asset`` / ``regime`` tag so the feed exercises the multi-tenant and
load-aware (seasonal) features end-to-end.
"""

from __future__ import annotations

import asyncio
import json
import os
import random
import time
from dataclasses import dataclass, field
from typing import AsyncIterator, Callable, Optional

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT not in __import__("sys").path:
    __import__("sys").path.insert(0, ROOT)

from klyvaron import get_engine
from smrita import open_store
from alerts.dispatcher import get_dispatcher

__all__ = [
    "Packet", "SimulatedSensorSource", "MqttSensorSource",
    "ModbusSensorSource", "run",
]


@dataclass
class Packet:
    channel: str
    value: float
    ts: float
    tenant: Optional[str] = None
    asset: Optional[str] = None
    regime: Optional[str] = None


class SimulatedSensorSource:
    """Yields synthetic turbine packets: vibration / current / temperature.

    With ``regime_cycle`` set, packets are tagged with alternating operating
    regimes (e.g. ``low_wind`` / ``high_wind``) at different baselines, so the
    load-aware adaptation can be observed: a high value is *normal* in the
    high-wind regime but a fault in the low-wind regime. Occasionally injects a
    spike so the drift detector has something to catch.
    """

    def __init__(
        self,
        channels: Optional[dict] = None,
        spike_every: int = 200,
        spike_magnitude: float = 15.0,
        interval: float = 0.05,
        seed: int = 42,
        regime_cycle: int = 0,  # 0 = no regime tagging
        regimes: Optional[dict] = None,
    ):
        self.channels = channels or {
            "vibration": 10.0,
            "current": 48.0,
            "temperature": 65.0,
        }
        self.spike_every = spike_every
        self.spike_magnitude = spike_magnitude
        self.interval = interval
        self.rng = random.Random(seed)
        self.regime_cycle = int(regime_cycle)
        self.regimes = regimes or {"low_wind": 1.0, "high_wind": 1.6}
        self._i = 0

    async def __aiter__(self) -> AsyncIterator[Packet]:
        while True:
            self._i += 1
            regime = None
            if self.regime_cycle:
                regime = list(self.regimes.keys())[
                    (self._i // self.regime_cycle) % len(self.regimes)
                ]
                scale = self.regimes[regime]
            else:
                scale = 1.0
            for name, base in self.channels.items():
                noise = self.rng.uniform(-0.1, 0.1)
                v = base * scale + noise
                if self.spike_every and self._i % self.spike_every == 0:
                    v += self.spike_magnitude
                yield Packet(channel=name, value=round(v, 4), ts=time.time(),
                             regime=regime)
            await asyncio.sleep(self.interval)


class MqttSensorSource:
    """Subscribes to ``topic`` and parses JSON ``{"channel":..,"value":..,"ts":..}``."""

    def __init__(self, broker: str = "localhost", port: int = 1883,
                 topic: str = "ragam/telemetry/#"):
        import paho.mqtt.client as mqtt  # lazy import

        self._mqtt = mqtt
        self.broker = broker
        self.port = port
        self.topic = topic
        self._queue: asyncio.Queue[Packet] = asyncio.Queue()

    async def __aiter__(self) -> AsyncIterator[Packet]:
        loop = asyncio.get_running_loop()

        def on_message(_client, _userdata, msg):
            try:
                payload = json.loads(msg.payload.decode())
                self._queue.put_nowait(
                    Packet(
                        channel=payload["channel"],
                        value=float(payload["value"]),
                        ts=payload.get("ts", time.time()),
                        tenant=payload.get("tenant"),
                        asset=payload.get("asset"),
                        regime=payload.get("regime"),
                    )
                )
            except Exception:
                pass

        client = self._mqtt.Client(callback_api_version=self._mqtt.CallbackAPIVersion.VERSION2)
        client.on_message = on_message
        client.connect(self.broker, self.port, 60)
        client.subscribe(self.topic)
        client.loop_start()
        try:
            while True:
                yield await self._queue.get()
        finally:
            client.loop_stop()
            client.disconnect()


class ModbusSensorSource:
    """Polls Modbus TCP holding registers and maps them to named channels."""

    def __init__(self, host: str = "localhost", port: int = 502,
                 mapping: Optional[dict] = None, poll: float = 1.0):
        from pymodbus.client import ModbusTcpClient  # lazy import

        self._client_cls = ModbusTcpClient
        self.host = host
        self.port = port
        self.mapping = mapping or {0: "vibration", 1: "current", 2: "temperature"}
        self.poll = poll

    async def __aiter__(self) -> AsyncIterator[Packet]:
        client = self._client_cls(self.host, self.port)
        client.connect()
        try:
            while True:
                for reg, name in self.mapping.items():
                    rr = client.read_holding_registers(reg, 1)
                    if rr and not rr.isError():
                        yield Packet(channel=name, value=float(rr.registers[0]),
                                     ts=time.time())
                await asyncio.sleep(self.poll)
        finally:
            client.close()


async def run(
    source: AsyncIterator[Packet],
    *,
    db_path: Optional[str] = None,
    max_packets: Optional[int] = None,
    on_event: Optional[Callable[[dict], None]] = None,
    dispatch_alerts: bool = True,
):
    """Consume packets forever (or ``max_packets``), observing Klyvaron and logging.

    When ``dispatch_alerts`` is set (default) and a DB path is configured, events
    are also routed through the alert dispatcher (incident de-dup + connectors),
    so live SCADA-style feeds raise real, de-duplicated alerts.
    """
    engine = get_engine()
    store = open_store(db_path) if db_path else None
    dispatcher = get_dispatcher() if dispatch_alerts else None
    if dispatcher is not None and store is not None:
        dispatcher.store = store
        dispatcher.consolidator.store = store

    count = 0
    async for pkt in source:
        ev = engine.observe(
            pkt.channel, pkt.value, ts=pkt.ts,
            tenant=pkt.tenant, asset=pkt.asset, regime=pkt.regime,
        )
        if dispatcher is not None:
            try:
                res = dispatcher.dispatch(ev)
                ev["incident_id"] = res.get("incident_id")
            except Exception:
                pass
        if store is not None:
            try:
                store.log_event(ev)
                store.log_threshold_shift(ev)
            except Exception:
                pass
        if on_event:
            on_event(ev)
        count += 1
        if max_packets and count >= max_packets:
            break
    return count


async def _main():
    db = os.environ.get("SMRITA_DB", os.path.join(ROOT, "data", "smrita.db"))
    regime_cycle = int(os.environ.get("SIM_REGIME_CYCLE", "0"))
    src = SimulatedSensorSource(regime_cycle=regime_cycle)
    print(f"telemetry: streaming simulated sensors -> {db} (Ctrl-C to stop)")
    await run(src, db_path=db)


if __name__ == "__main__":
    try:
        asyncio.run(_main())
    except KeyboardInterrupt:
        print("telemetry stopped")
