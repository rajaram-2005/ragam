# Skills

The wind-turbine diagnostic playbooks now live **inside** the `aetheris_omni`
package so they ship with it and resolve correctly from any install layout:

```
src/aetheris_omni/playbooks/
  gearbox-overheat/SKILL.md
  generator-overheat/SKILL.md
  generator-drift/SKILL.md
  power-curve-deviation/SKILL.md
  pitch-fault/SKILL.md
  nacelle-thermal/SKILL.md
  wind-anomaly/SKILL.md
```

There is one playbook per fault domain (`nominal` excepted), and the invariant is
enforced by `aetheris_omni.assert_domain_coverage()` and by
`tests/test_offline_online.py` — so a domain without a playbook fails in CI.

Load one at runtime (this reads the real file, offline):

```python
from aetheris_omni import Kernel

kernel = Kernel()
playbook = kernel.load_skill("gearbox_overheat")
print(playbook.name, playbook.path)
print(playbook.body)
```

The earlier copies of `gearbox-overheat` and `generator-drift` that lived here
were removed rather than left to drift: `SkillDescriptor.file_path` used to point
at `ragam/skills/...`, which did not resolve from the repository root. The
packaged copies under `playbooks/` are the single source of truth.
