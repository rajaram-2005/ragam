"""Voice-only compatibility training tests; Image and Video checkpoint training is retired."""

from __future__ import annotations

from pathlib import Path

import pytest

from fabric.lm.adapter import TrainingCancelledError, TrainingLimitExceededError
from fabric.multimodal.adapter import apply_multimodal_adapter, run_multimodal_training_job
from fabric.multimodal.common import load_multimodal_package
from fabric.multimodal.voice_model import KlyvaronVoiceRuntime, train_and_export_voice_preset


def test_first_party_voice_train_verify_infer_and_adapt(tmp_path: Path) -> None:
    install_root = tmp_path / "models"

    pro = train_and_export_voice_preset("pro", install_root, steps_override=12)
    max_model = train_and_export_voice_preset("max", install_root, steps_override=8)
    assert pro["parameterCount"] < max_model["parameterCount"]
    assert pro["weights"]["weightsSha256"] != max_model["weights"]["weightsSha256"]

    runtime = KlyvaronVoiceRuntime.load(install_root / "klyvaron-pro-voice")
    synthesized = runtime.synthesize("status check")
    assert synthesized["wavBytes"][:4] == b"RIFF"
    assert synthesized["wavBytes"][8:12] == b"WAVE"
    transcript = runtime.transcribe(synthesized["wavBytes"])
    assert isinstance(transcript["text"], str) and transcript["text"]

    adapter_dir = tmp_path / "voice-adapter"
    adapted = run_multimodal_training_job({
        "mode": "lightweight_adapter",
        "modality": "voice",
        "modelDir": str(install_root / "klyvaron-pro-voice"),
        "outputDir": str(adapter_dir),
        "examples": [
            {"input": "status check", "target": "status check"},
            {"input": "worker ready", "target": "worker ready"},
        ],
        "maxSteps": 8,
        "learningRate": 0.02,
    })
    assert adapted["finalLoss"] < adapted["initialLoss"]
    base_manifest, _, base_params = load_multimodal_package(install_root / "klyvaron-pro-voice")
    merged, verified = apply_multimodal_adapter(base_params, adapter_dir, base_manifest)
    assert len(merged) == len(base_params)
    assert verified["deltaL2Norm"] > 0.0

    with pytest.raises(TrainingLimitExceededError):
        run_multimodal_training_job({
            "mode": "lightweight_adapter",
            "modality": "voice",
            "modelDir": str(install_root / "klyvaron-pro-voice"),
            "outputDir": str(tmp_path / "timeout-adapter"),
            "examples": [{"input": "status check", "target": "status check"}],
            "maxSteps": 5,
            "maxDurationMs": 20.0,
            "stepDelayMs": 30.0,
        })

    with pytest.raises(TrainingCancelledError):
        run_multimodal_training_job({
            "mode": "lightweight_adapter",
            "modality": "voice",
            "modelDir": str(install_root / "klyvaron-pro-voice"),
            "outputDir": str(tmp_path / "cancel-adapter"),
            "examples": [{"input": "status check", "target": "status check"}],
            "maxSteps": 4,
        }, should_cancel=lambda: True)

    for modality in ("image", "video"):
        with pytest.raises(ValueError, match="retired"):
            run_multimodal_training_job({"mode": "lightweight_adapter", "modality": modality})
        with pytest.raises(ValueError, match="retired"):
            run_multimodal_training_job({"mode": "foundation_pretrain", "modality": modality})
