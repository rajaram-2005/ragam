#!/usr/bin/env bash
# Provision only the retained Chat/Voice compatibility fixtures used by legacy
# worker acceptance tests. Native HSG Image/Video never loads or downloads weights.
set -euo pipefail
umask 077

ROOT="${AETHERIS_MODEL_ROOT:-.aetheris-data/online/klyvaron/models}"
BASE="https://raw.githubusercontent.com/rajaram-2005/ragam/c9f6aa2f5e31ed462caae1f94395ba46ea808a40"
mkdir -p "$ROOT"/{klyvaron-pro-lm,klyvaron-max-lm,klyvaron-pro-voice,klyvaron-max-voice}

fetch() {
  local relative="$1"
  curl --fail --silent --show-error --location "$BASE/$relative" --output "$ROOT/$relative"
}

fetch "klyvaron-pro-lm/klyvaron-pro-lm-0.1.0.npz"
fetch "klyvaron-pro-lm/klyvaron-pro-lm.klyvaron.json"
fetch "klyvaron-max-lm/klyvaron-max-lm-0.1.0.npz.part00"
fetch "klyvaron-max-lm/klyvaron-max-lm-0.1.0.npz.part01"
fetch "klyvaron-max-lm/klyvaron-max-lm.klyvaron.json"
cat "$ROOT/klyvaron-max-lm/klyvaron-max-lm-0.1.0.npz.part"* > "$ROOT/klyvaron-max-lm/klyvaron-max-lm-0.1.0.npz"
rm "$ROOT"/klyvaron-max-lm/*.part*

for model in pro max; do
  for file in manifest.json processor.json weights.npz; do
    fetch "klyvaron-$model-voice/$file"
  done
done

for model in pro max; do
  printf 'ok\n' > "$ROOT/klyvaron-$model-lm/.ready"
  printf 'ok\n' > "$ROOT/klyvaron-$model-voice/.ready"
done

(
  cd "$ROOT"
  sha256sum --check <<'CHECKSUMS'
23260d34ab8a939c84f9a48175fa4481d785bfce6b9a2895944ad34e6df2f97d  klyvaron-pro-lm/klyvaron-pro-lm-0.1.0.npz
8d1421a2b328b7a24724e77c5911b11390451cc8c856688ace4294168b1dceb  klyvaron-pro-lm/klyvaron-pro-lm.klyvaron.json
5baf7223006eb9cc1927cd32e16f2d1542a823959c820e7ce9fa919d5d7c6150  klyvaron-max-lm/klyvaron-max-lm-0.1.0.npz
8d9e2948937875b215531b7b3f1f81096d9c42c37de461f97c8479b2af5637c1  klyvaron-max-lm/klyvaron-max-lm.klyvaron.json
e93ae18b78f11f09c04f7c4225553cd29524e2243b2d98b8f279e16920657fb6  klyvaron-pro-voice/manifest.json
e6f57b41688363ad9a091a51b5d9f1ba3fec3d237b654e8e58d8e5dbce7d2323  klyvaron-pro-voice/processor.json
d50a346cce8c48f32d03bca0567a83c8654bf3f305082e073ef156381abee7db  klyvaron-pro-voice/weights.npz
5ba615dd6c5f0f0c5b385139d259bb405c6cc836562e40efd7b5bc6b49c88838  klyvaron-max-voice/manifest.json
0d01eb720288361081f6e8514f9b079ab00432fc091596108ad9279bb739271e  klyvaron-max-voice/processor.json
0ca20f985f4466d180dcf3a13b89658ffa6eb5b81cd4184e53d714efff27ee1d  klyvaron-max-voice/weights.npz
CHECKSUMS
)

echo "Provisioned verified Chat/Voice compatibility artifacts only; no Image/Video checkpoint was fetched."
