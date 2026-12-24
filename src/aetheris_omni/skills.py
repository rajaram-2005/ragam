"""Skill loading — agentskills.io-style playbooks resolved from disk.

A :class:`~aetheris_omni.contracts.SkillDescriptor` is only a *pointer*. This
module turns it into something executable: it locates the ``SKILL.md`` file,
parses its YAML frontmatter and returns the full playbook text so the kernel can
hand real guidance to an operator or an LLM — offline.

Discovery is **path-correct and install-safe**: the packaged playbooks ship
*inside* this distribution (``aetheris_omni/playbooks/<name>/SKILL.md``), so
they resolve from ``importlib.resources`` whether the package is run from the
source tree, installed as a wheel, or deployed to a turbine controller. No
absolute or repo-relative paths, no dependency on the checkout layout.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from .contracts import SkillDescriptor

_FRONTMATTER = re.compile(r"^---\s*\n(.*?)\n---\s*\n?(.*)$", re.S)


def _parse_scalar(raw: str):
    """Parse the tiny YAML subset used by SKILL.md frontmatter (no PyYAML)."""
    raw = raw.strip()
    if raw.startswith('"') and raw.endswith('"') and len(raw) >= 2:
        return raw[1:-1]
    if raw.startswith("'") and raw.endswith("'") and len(raw) >= 2:
        return raw[1:-1]
    if raw.startswith("[") and raw.endswith("]"):
        inner = raw[1:-1].strip()
        if not inner:
            return []
        return [_parse_scalar(p) for p in inner.split(",") if p.strip()]
    return raw


def parse_frontmatter(text: str) -> Tuple[dict, str]:
    """Split a SKILL.md into ``(frontmatter_dict, body)``. Tolerant by design.

    Handles the scalars and simple inline/block lists the agentskills.io format
    uses. Anything it cannot understand is kept as a raw string rather than
    raising — a malformed playbook must never take down an edge device.
    """
    m = _FRONTMATTER.match(text)
    if not m:
        return {}, text
    block, body = m.group(1), m.group(2)
    meta: dict = {}
    current_key: Optional[str] = None
    for line in block.splitlines():
        if not line.strip() or line.strip().startswith("#"):
            continue
        # block-style list item: "  - value"
        stripped = line.strip()
        if stripped.startswith("- ") and current_key is not None:
            if not isinstance(meta.get(current_key), list):
                meta[current_key] = []
            meta[current_key].append(_parse_scalar(stripped[2:]))
            continue
        if ":" in line:
            key, _, value = line.partition(":")
            key = key.strip()
            current_key = key
            meta[key] = _parse_scalar(value) if value.strip() else []
    return meta, body


@dataclass(frozen=True, slots=True)
class LoadedSkill:
    """A playbook actually read from disk, ready to act on."""

    skill_id: str
    name: str
    domain: str
    path: str
    description: str
    keywords: Tuple[str, ...]
    triggers: Tuple[str, ...]
    tools: Tuple[str, ...]
    body: str
    metadata: dict = field(default_factory=dict)


class SkillLibrary:
    """Resolves :class:`SkillDescriptor` pointers into real playbooks on disk."""

    def __init__(self, descriptors: Tuple[SkillDescriptor, ...] = ()) -> None:
        self._descriptors: Dict[str, SkillDescriptor] = {
            d.trigger_domain: d for d in descriptors
        }
        self._cache: Dict[str, Optional[LoadedSkill]] = {}

    # -- lookup ------------------------------------------------------------
    def domains(self) -> Tuple[str, ...]:
        return tuple(self._descriptors.keys())

    def descriptor_for(self, fault_domain: str) -> Optional[SkillDescriptor]:
        return self._descriptors.get(fault_domain)

    def load(self, fault_domain: str) -> Optional[LoadedSkill]:
        """Read the playbook for ``fault_domain`` from disk (``None`` if absent)."""
        if fault_domain in self._cache:
            return self._cache[fault_domain]
        desc = self._descriptors.get(fault_domain)
        loaded = self._read(desc) if desc is not None else None
        self._cache[fault_domain] = loaded
        return loaded

    # -- discovery ---------------------------------------------------------
    @staticmethod
    def resolve_path(descriptor: SkillDescriptor) -> Optional[str]:
        """Locate the SKILL.md for ``descriptor`` across install layouts."""
        candidates: List[str] = []
        if descriptor.file_path:
            candidates.append(descriptor.file_path)
        # Packaged playbooks (works from source tree AND from an installed wheel).
        try:
            from importlib import resources

            base = resources.files("aetheris_omni") / "playbooks"
            candidates.append(str(base / descriptor.file_path / "SKILL.md"))
        except Exception:
            pass
        here = os.path.dirname(os.path.abspath(__file__))
        candidates.append(os.path.join(here, "playbooks", descriptor.file_path, "SKILL.md"))
        for c in candidates:
            if c and os.path.isfile(c):
                return c
        return None

    def _read(self, desc: SkillDescriptor) -> Optional[LoadedSkill]:
        path = self.resolve_path(desc)
        if path is None:
            return None
        try:
            with open(path, "r", encoding="utf-8") as fh:
                text = fh.read()
        except OSError:
            return None
        meta, body = parse_frontmatter(text)
        return LoadedSkill(
            skill_id=desc.skill_id,
            name=str(meta.get("name") or desc.name),
            domain=str(meta.get("domain") or desc.trigger_domain),
            path=path,
            description=str(meta.get("description") or desc.description),
            keywords=desc.keywords,
            triggers=tuple(meta.get("triggers") or ()),
            tools=tuple(meta.get("tools") or ()),
            body=body.strip(),
            metadata=meta,
        )


def default_library() -> SkillLibrary:
    """SkillLibrary over the playbooks shipped with this package."""
    from . import registered_skills

    return SkillLibrary(registered_skills())
