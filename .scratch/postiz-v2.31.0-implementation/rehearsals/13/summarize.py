"""Check the captured v2.31.0 database upgrade & dual-path rollback rehearsal files."""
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


for step in ["path-a-push", "initialize", "first-push", "migrate-diff", "second-push", "offline-defaults"]:
    assert content(f"{step}.exit").strip() == b"0", step
assert b"The database is already in sync with the Prisma schema." in content("second-push.log")
assert b"18 passed (18)" in content("offline-defaults.log")
assert content("failed-startup.exit").strip() == b"1"
assert b"must be owner" in content("failed-startup.log") or b"permission denied" in content("failed-startup.log")
assert b"backend handoff marker absent" in content("failed-http.log")
assert b"port 52934 connection failed" in content("failed-http.log")
assert not content("failure-added-columns.tsv")
assert not content("path-a-vs-b-columns.diff")
assert not content("path-a-vs-b-org-post-columns.diff")
assert not content("path-a-vs-b-catalog.diff")
print(content("provenance.txt").decode().strip())

counts = {}
for line in content("before-rows.tsv").decode().splitlines():
    table, value = line.split("\t", 1)
    if value.isdigit():
        counts[table] = int(value)
    else:
        assert isinstance(json.loads(value), dict)
print("Seeded rows", sum(counts.values()), "in", sum(n > 0 for n in counts.values()), "populated tables")
print("Legacy rows by table", {table: n for table, n in counts.items() if n})

for kind in ["rows", "catalog"]:
    report_equal(
        f"Original {kind} before and after each push",
        [f"{stage}-{kind}.tsv" for stage in ["before", "after", "repeated"]],
    )
report_equal(
    "Restored rows before/after rejected startup",
    ["before-rows.tsv", "failure-before-rows.tsv", "failure-after-rows.tsv"],
)
report_equal("Defaults after each push", ["after-defaults.log", "repeated-defaults.log"])

catalog = [line.split("\t") for line in content("before-catalog.tsv").decode().splitlines()]
print("Tables", sum(row[0] == "table" for row in catalog))
print("Indexes", sum(row[0] == "index" for row in catalog))
print("Constraints", sum(row[0] == "constraint" for row in catalog))
print("Foreign keys", sum(row[0] == "constraint" and row[3] == "f" for row in catalog))
assert all(row[3:5] == ["t", "t"] for row in catalog if row[0] == "index")
assert all(row[4] == "t" for row in catalog if row[0] == "constraint")
assert not content("removed-or-changed-columns.tsv")
added = content("added-columns.tsv").decode().splitlines()
assert len(added) == 2, added
print("Added columns:", added)
print(
    "Original/updated column counts",
    len(content("before-columns.tsv").splitlines()),
    len(content("after-columns.tsv").splitlines()),
)
print("Path A vs Path B column & catalog diffs: 0 bytes")

for mode in ["default", "populated"]:
    push_exit = content(f"rollback-{mode}-push.exit").decode().strip()
    ep_exit = content(f"rollback-{mode}-entrypoint.exit").decode().strip()
    started = content(f"rollback-{mode}-started.txt").decode().strip()
    diff_bytes = len(content(f"rollback-{mode}-columns.diff"))
    print(f"Rollback ({mode}): push_exit={push_exit} entrypoint_exit={ep_exit} {started} columns_diff_bytes={diff_bytes}")

if (out / "startup.log").exists() and (out / "http.log").exists():
    assert b"database schema is in sync; starting:" in content("startup.log")
    assert content("http.log").count(b"200") == 3
    print(content("http.log").decode().strip())
