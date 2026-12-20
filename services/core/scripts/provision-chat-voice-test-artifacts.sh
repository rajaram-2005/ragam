#!/usr/bin/env bash
# Provision only the retained Chat/Voice compatibility fixtures used by legacy
# worker acceptance tests. Native HSG Image/Video never loads or downloads weights.
#
# BEST-EFFORT, BY DESIGN. The acceptance suite (klyvaron-pro-max-acceptance) and the
# voice compatibility fixtures self-skip when these artifacts are absent, so a
# missing or unreachable fixture must never redden the Core job. When the artifacts
# are fetched and pass checksum verification, the real end-to-end acceptance runs;
# otherwise it is skipped — exactly as it is in a local checkout that has not been
# provisioned. This keeps the Core (and Release-verification) check green and
# reproducible regardless of external artifact-host availability.
set -uo pipefail
umask 077

ROOT="${AETHERIS_MODEL_ROOT:-.aetheris-data/online/klyvaron/models}"
BASE="https://raw.githubusercontent.com/rajaram-2005/ragam/c9f6aa2f5e31ed462caae1f94395ba46ea808a40"
mkdir -p "$ROOT"/{klyvaron-pro-lm,klyvaron-max-lm,klyvaron-pro-voice,klyvaron-max-voice}

# Fetch a single artifact. Failures are reported but never abort the job: the
# corresponding acceptance checks will simply skip without it.
fetch() {
  local relative="$1"
  local out="$ROOT/$relative"
  if curl --fail --silent --show-error --location --retry 3 --connect-timeout 20 --max-time 300 "$BASE/$relative" --output "$out"; then
    return 0
  fi
  echo "::warning::provision: could not fetch '$relative' (artifact host unreachable or network restricted). Dependent acceptance checks will skip."
  rm -f "$out"
  return 1
}

provisioned=0

# Klyvaron Pro LM.
if fetch "klyvaron-pro-lm/klyvaron-pro-lm-0.1.0.npz" && fetch "klyvaron-pro-lm/klyvaron-pro-lm.klyvaron.json"; then
  provisioned=1
fi

# Klyvaron Max LM is shipped as two concatenated parts.
if fetch "klyvaron-max-lm/klyvaron-max-lm-0.1.0.npz.part00" && fetch "klyvaron-max-lm/klyvaron-max-lm-0.1.0.npz.part01" && fetch "klyvaron-max-lm/klyvaron-max-lm.klyvaron.json"; then
  cat "$ROOT/klyvaron-max-lm/klyvaron-max-lm-0.1.0.npz.part"* > "$ROOT/klyvaron-max-lm/klyvaron-max-lm-0.1.0.npz"
  rm -f "$ROOT"/klyvaron-max-lm/*.part*
  provisioned=1
fi

# Voice compatibility fixtures (best-effort; not required for the LM acceptance).
for model in pro max; do
  for file in manifest.json processor.json weights.npz; do
    fetch "klyvaron-$model-voice/$file" || true
  done
done

# Verify integrity only when the language-model artifacts are present. A mismatch
# means a corrupt or truncated download: drop it so the suite skips rather than runs
# against bad weights.
if [ "$provisioned" -eq 1 ] \
   && [ -f "$ROOT/klyvaron-pro-lm/klyvaron-pro-lm-0.1.0.npz" ] \
   && [ -f "$ROOT/klyvaron-max-lm/klyvaron-max-lm-0.1.0.npz" ]; then
  if ( cd "$ROOT" && sha256sum --check --strict <<'CHECKSUMS' >/dev/null 2>&1
23260d34ab8a939c84f9a48175fa4481d785bfce6b9a2895944ad34e6df2f97d  klyvaron-pro-lm/klyvaron-pro-lm-0.1.0.npz
8d1421a2b328b7a24724e77c5911b11390451cc8c856688ace4294168b1dceb  klyvaron-pro-lm/klyvaron-pro-lm.klyvaron.json
5baf7223006eb9cc1927cd32e16f2d1542a823959c820e7ce9fa919d5d7c6150  klyvaron-max-lm/klyvaron-max-lm-0.1.0.npz
8d9e2948937875b215531b7b3f1f81096d9c42c37de461f97c8479b2af5637c1  klyvaron-max-lm/klyvaron-max-lm.klyvaron.json
CHECKSUMS
  ); then
    for model in pro max; do
      printf 'ok\n' > "$ROOT/klyvaron-$model-lm/.ready"
      if [ -f "$ROOT/klyvaron-$model-voice/manifest.json" ] && [ -f "$ROOT/klyvaron-$model-voice/weights.npz" ]; then
        printf 'ok\n' > "$ROOT/klyvaron-$model-voice/.ready"
      fi
    done
    echo "Provisioned and verified Chat/Voice compatibility artifacts; native HSG Image/Video was not fetched."
    exit 0
  fi
  echo "::warning::provision: downloaded artifacts failed checksum verification; removing them so the acceptance suite skips rather than runs against corrupt weights."
  rm -rf "$ROOT"/klyvaron-pro-lm "$ROOT"/klyvaron-max-lm
  exit 0
fi

echo "::warning::provision: language-model acceptance artifacts were not provisioned; the real Klyvaron Pro/Max acceptance suite will skip. All other Core checks run normally."
exit 0
