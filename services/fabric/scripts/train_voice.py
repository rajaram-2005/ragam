#!/usr/bin/env python3
"""Train and install the retained Klyvaron Voice compatibility checkpoints only.

Image and Video model-weight training was retired. Their native HSG engines are implemented in
services/core and do not use this Fabric training service.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import platform
import sys

REPO_ROOT = Path(__file__).resolve().parents[3]
FABRIC_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(FABRIC_ROOT))

from fabric.modelcards import EvaluationProvenance, ModelReleaseManager, Requirement, StageStatus  # noqa: E402
from fabric.multimodal.voice_model import train_and_export_voice_preset  # noqa: E402


def write_cards_and_run_record(manifest: dict, preset: str) -> None:
    model_id = manifest["id"]
    version = manifest["version"]
    metrics = manifest["metrics"]
    manager = ModelReleaseManager()
    provenance = EvaluationProvenance(
        subject=f"{model_id} (retained first-party Voice compatibility model)",
        comparator="held-out uniform/mean baseline for voice",
        hardware={"machine": platform.machine(), "platform": platform.platform(), "accelerator": "CPU"},
        decoding={"mode": "deterministic", "seed": 0},
        context={"modality": "voice", "supportedTasks": manifest["supportedTasks"]},
        quantization=None,
        prompts=["first-party voice evaluation split"],
        dataset_digest=manifest["processor"]["sha256"],
        corpus_size=int(metrics.get("steps", 1)),
        code_revision="archival-voice-training-pipeline",
        seed=int(manifest["provenance"]["seed"]),
        limitations=list(manifest["limitations"]),
        status=StageStatus.COMPLETED,
    )
    requirements = (
        Requirement(metric="validationUtteranceAccuracy", minimum=0.75, hard=True),
        Requirement(metric="validationCharacterErrorRate", maximum=0.35, hard=True),
        Requirement(metric="roundTripTtsToAsrCer", maximum=0.35, hard=True),
        Requirement(metric="lossImprovement", minimum=0.50, hard=True),
    )
    card = manager.register(
        name=model_id,
        version=version,
        family=f"klyvaron-{preset}",
        licence="MIT",
        weights_digest=manifest["weights"]["weightsSha256"],
        base_checkpoint=None,
        config_digest=manifest["architecture"]["configDigest"],
        dataset_digest=manifest["processor"]["sha256"],
        parameter_count=manifest["parameterCount"],
        requirements=requirements,
        limitations=manifest["limitations"],
        provenance=provenance,
        artifacts={
            "filename": manifest["weights"]["file"],
            "fileDigest": manifest["weights"]["sha256"],
            "bytes": manifest["weights"]["bytes"],
            "processorFile": manifest["processor"]["file"],
            "processorDigest": manifest["processor"]["sha256"],
            "modality": "voice",
            "supportedTasks": manifest["supportedTasks"],
            "unsupportedTasks": manifest["unsupportedTasks"],
            "trainer": manifest["provenance"]["trainer"],
        },
    )
    numeric_metrics = {key: float(value) for key, value in metrics.items() if isinstance(value, (int, float))}
    manager.validate(card.identifier, numeric_metrics, provenance=provenance)
    released = manager.release(card.identifier, notes=f"retained Voice compatibility model, seed={manifest['provenance']['seed']}")

    cards_dir = REPO_ROOT / "docs" / "model-cards"
    experiments_dir = REPO_ROOT / "docs" / "experiments"
    cards_dir.mkdir(parents=True, exist_ok=True)
    experiments_dir.mkdir(parents=True, exist_ok=True)
    card_json = {
        "format": "aetheris-model-card/v1",
        "generatedBy": "services/fabric/scripts/train_voice.py",
        "reproduce": f"python3 services/fabric/scripts/train_voice.py --preset {preset}",
        "runId": manifest["weights"]["weightsSha256"][:12],
        "runStatus": "released",
        "card": released.to_dict(),
    }
    (cards_dir / f"{model_id}-{version}.json").write_text(json.dumps(card_json, indent=2) + "\n", encoding="utf-8")
    markdown = [
        f"# Model card — {model_id} {version}", "",
        "| | |", "|---|---|",
        f"| **Identifier** | `{released.identifier}` |",
        f"| **Family** | `klyvaron-{preset}` |",
        "| **Modality** | `voice` |",
        f"| **Architecture** | `{manifest['architecture']['id']}` ({manifest['parameterCount']:,} parameters) |",
        f"| **Status** | `{released.status}` |",
        "| **Licence** | MIT — trained from random initialisation |",
        f"| **Weights SHA-256** | `{manifest['weights']['weightsSha256']}` |",
        f"| **Package SHA-256** | `{manifest['weights']['sha256']}` ({manifest['weights']['bytes']:,} bytes) |",
        f"| **Supported tasks** | `{', '.join(manifest['supportedTasks'])}` |", "",
        "## Held-out evaluation metrics", "",
        *[f"- **`{key}`**: `{value}`" for key, value in metrics.items()], "",
        "## Limitations", "", *[f"- {item}" for item in manifest["limitations"]], "",
    ]
    (cards_dir / f"{model_id}-{version}.md").write_text("\n".join(markdown), encoding="utf-8")
    run_record = {
        "schema": "klyvaron-multimodal-training-run/1",
        "recordedAt": datetime.now(timezone.utc).isoformat(),
        "modelId": f"{model_id}@{version}",
        "modality": "voice",
        "tier": preset,
        "architecture": manifest["architecture"],
        "parameterCount": manifest["parameterCount"],
        "provenance": manifest["provenance"],
        "supportedTasks": manifest["supportedTasks"],
        "unsupportedTasks": manifest["unsupportedTasks"],
        "weights": manifest["weights"],
        "processor": manifest["processor"],
        "metrics": metrics,
        "limitations": manifest["limitations"],
    }
    (experiments_dir / f"{model_id}-run.json").write_text(json.dumps(run_record, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--preset", choices=["pro", "max", "all"], default="all")
    parser.add_argument("--install-root", default=str(REPO_ROOT / ".aetheris-data" / "online" / "klyvaron" / "models"))
    parser.add_argument("--skip-cards", action="store_true")
    args = parser.parse_args()
    install_root = Path(args.install_root)
    presets = ["pro", "max"] if args.preset == "all" else [args.preset]
    for preset in presets:
        print(f"[voice] Training preset={preset} -> {install_root} ...", flush=True)
        manifest = train_and_export_voice_preset(preset, install_root)
        (install_root / manifest["id"] / ".ready").write_text("ok\n", encoding="utf-8")
        if not args.skip_cards:
            write_cards_and_run_record(manifest, preset)
        print(
            f"[{manifest['id']}] COMPLETE | params={manifest['parameterCount']:,} | "
            f"bytes={manifest['weights']['bytes']:,} | "
            f"weightsSha256={manifest['weights']['weightsSha256']} | "
            f"metrics={json.dumps(manifest['metrics'])}",
            flush=True,
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
