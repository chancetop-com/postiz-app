"""Check the captured files without a database. Run after rehearsal startup."""
import hashlib
import json
import sys
from pathlib import Path

out = Path(sys.argv[1])
def content(file):
    return (out / file).read_bytes()

def report_equal(kind, names):
    samples = [content(name) for name in names]
    assert all(sample == samples[0] for sample in samples), (kind, names)
    print(f"{kind} identical ({hashlib.sha256(samples[0]).hexdigest()} SHA-256)")

for step in ["initialize", "first-push", "second-push", "offline-defaults"]:
    assert content(f"{step}.exit").strip() == b"0", step
assert b"already in sync" in content("second-push.log")
assert b"8 passed (8)" in content("offline-defaults.log")
assert content("failed-startup.exit").strip() == b"1"
assert b"must be owner of table Credits" in content("failed-startup.log")
assert b"backend handoff marker absent" in content("failed-http.log")
assert b"port 52921 connection failed" in content("failed-http.log")
assert b"database schema is in sync; starting:" in content("startup.log")
assert content("http.log").count(b"200") == 3
print(content("provenance.txt").decode().strip())
counts = {}
for line in content("before-rows.tsv").decode().splitlines():
    table, value = line.split("\t", 1)
    if value.isdigit():
        counts[table] = int(value)
    else:
        assert isinstance(json.loads(value), dict)
assert sum(counts.values()) == 61
print("Seeded rows", sum(counts.values()), "in", sum(n > 0 for n in counts.values()), "populated tables")
print("Legacy rows by table", {table: n for table, n in counts.items() if n})
for kind in ["rows", "catalog"]:
    report_equal(f"Original {kind} before and after each push",
                 [f"{stage}-{kind}.tsv" for stage in ["before", "after", "repeated"]])
report_equal("Restored rows before/after rejected startup",
             ["before-rows.tsv", "failure-before-rows.tsv", "failure-after-rows.tsv"])
report_equal("Defaults after each push", ["after-defaults.log", "repeated-defaults.log"])
catalog = [line.split("\t") for line in content("before-catalog.tsv").decode().splitlines()]
print("Tables", sum(row[0] == "table" for row in catalog))
print("Indexes", sum(row[0] == "index" for row in catalog))
print("Constraints", sum(row[0] == "constraint" for row in catalog))
print("Foreign keys", sum(row[0] == "constraint" and row[3] == "f" for row in catalog))
assert all(row[3:5] == ["t", "t"] for row in catalog if row[0] == "index")
assert all(row[4] == "t" for row in catalog if row[0] == "constraint")
assert not content("removed-or-changed-columns.tsv")
assert len(content("added-columns.tsv").splitlines()) == 8
print("Original/updated column counts", len(content("before-columns.tsv").splitlines()),
      len(content("after-columns.tsv").splitlines()))
print("First push exit 0, second push exit 0, offline cases 8/8, read-only startup exit 1")
print(content("http.log").decode().strip())
