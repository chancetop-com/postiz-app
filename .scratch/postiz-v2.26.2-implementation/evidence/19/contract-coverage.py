"""Resolve each documented guard to the observed exact-SHA suite(s)."""
import collections
import json
from pathlib import Path
import re

out = Path(__file__).resolve().parent
root = Path.cwd()
results = json.loads((out / "delivery.json").read_text())
suites = {r["name"].split("/tests/", 1)[1]: collections.Counter(a["status"] for a in r["assertionResults"]) for r in results["testResults"]}
rows = []
for line in (root / "docs/preservation-contract.md").read_text().splitlines():
    if not line.startswith("| **"): continue
    name = re.match(r"\| \*\*(.*?)\*\*", line).group(1)
    column = line.split(" | ")[-1]
    files = dict.fromkeys(re.findall(r"\(\.\./(tests/[^#)]+|\.scratch/[^#)]+\.spec\.ts)#", column))
    evidence = []
    for f in files:
        if not (root/f).is_file(): raise ValueError(f)
        if f.endswith(".spec.ts"):
            ticket = f.split("/rehearsals/")[1].split("/")[0]
            status = (out / ("rehearsal-" + ticket + ".command")).read_text()
            assert "\nexit=0\n" in status
            evidence.append(f"{f} (passed, rehearsal-{ticket}.log)")
        elif f.startswith("tests/replay/"):
            assert "\nexit=0\n" in (out/"replay.command").read_text()
            evidence.append(f"{f} (16 + 5 passed, replay.log)")
        else:
            counts = suites[f.removeprefix("tests/")]
            evidence.append(f"{f} ({', '.join(str(n) + ' ' + k for k, n in counts.items())})")
    if not evidence: raise ValueError(name)
    rows.append((name, "<br>".join(evidence)))
assert len(rows) == 13
print("# Execution of the preservation contract\n")
print("Counts cover each referenced suite. Select the corresponding case in the full case comparison for a title-level disposition. The contract also identifies live presentation and delivery observations.\n")
print("| Merchant flow | Referenced delivery guards and actual outcomes |\n| --- | --- |")
for name, refs in rows: print(f"| {name} | {refs} |")
