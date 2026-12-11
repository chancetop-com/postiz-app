"""Compare Vitest assertions by path, full title and occurrence within each title."""
import collections
import csv
import json
import pathlib
import sys

out = pathlib.Path(__file__).resolve().parent
reference = pathlib.Path(sys.argv[1]).resolve()
delivery = pathlib.Path(sys.argv[2]).resolve()
def cases(path):
    report = json.loads(path.read_text())
    result = {}
    for suite in report["testResults"]:
        name = pathlib.Path(suite["name"]).as_posix().split("/tests/", 1)[1]
        counts = collections.Counter()
        for assertion in suite["assertionResults"]:
            title = assertion["fullName"]
            counts[title] += 1
            result[("tests/" + name, title, counts[title])] = assertion["status"]
    return result

old, new = cases(reference), cases(delivery)
groups = {
    "azure-direct-upload.test.ts": "AZURE_CONFIRM_TEST_DATABASE_URL, plus AZURE_UPLOAD_TEST_CHROMIUM for Uppy",
    "azure-public-api-upload.test.ts": "AZURE_UPLOAD_LARGE_VIDEO_TEST=1",
    "browser-notification-workflow.test.ts": "BROWSER_TRACER_TEMPORAL",
    "browser-publishing-http.test.ts": "BROWSER_CHANNEL_TEST_DATABASE_URL, plus BROWSER_TRACER_TEMPORAL and BROWSER_TRACER_SAU for live workflows",
}
totals = collections.Counter()
with (out / "case-comparison.tsv").open("w") as file:
    writer = csv.writer(file, delimiter="\t", lineterminator="\n")
    writer.writerow(("relative_file", "full_name", "occurrence", "reference_status", "delivery_status", "reference_gate"))
    for key in sorted(set(old) | set(new)):
        before, after = old.get(key, "absent"), new.get(key, "absent")
        reason = groups.get(pathlib.Path(key[0]).name, "BROWSER_CHANNEL_TEST_DATABASE_URL") if before in ["pending","skipped"] else ""
        writer.writerow((*key, before, after, reason))
        totals[before,after] += 1
print("Reference", len(old), collections.Counter(old.values()))
print("Delivery", len(new), collections.Counter(new.values()))
for (before, after), count in sorted(totals.items()): print(before, after, count)

previous_path = out.parent / '19-56d991bbf' / 'delivery.json'
previous = cases(previous_path)
changes = collections.Counter()
with (out / 'previous-delivery-changes.tsv').open('w') as file:
    writer = csv.writer(file, delimiter='\t', lineterminator='\n')
    writer.writerow(('relative_file', 'full_name', 'occurrence', 'first_delivery', 'revised_delivery'))
    for key in sorted(set(previous) | set(new)):
        first, revised = previous.get(key, 'absent'), new.get(key, 'absent')
        changes[first, revised] += 1
        if first != revised:
            writer.writerow((*key, first, revised))
print('First delivery to revised delivery', sorted(changes.items()))

with (out / 'renamed-cases.tsv').open('w') as file:
    writer = csv.writer(file, delimiter='\t', lineterminator='\n')
    writer.writerow(('relative_file', 'reference_title', 'delivery_title', 'delivery_status'))
    for key in sorted(set(old) - set(new)):
        path, title, occurrence = key
        revised = (title.replace('all 6 channels', 'all seven channels')
                        .replace('initial pixel failure=false', 'initial pixel outcome=delivered')
                        .replace('initial pixel failure=true', 'initial pixel outcome=rejected')
                        .replace('without script execution', 'without creating script elements'))
        writer.writerow((path, title, revised, new.get((path, revised, occurrence), 'unmapped')))

def runtime_names(path):
    return {line.strip().split(maxsplit=1)[1] for line in path.read_text().splitlines() if line.strip().startswith('ok ')}

original = runtime_names(out / 'reference-runtime.log')
current = runtime_names(out / 'runtime.log')
with (out / 'runtime-comparison.tsv').open('w') as file:
    writer = csv.writer(file, delimiter='\t', lineterminator='\n')
    writer.writerow(('assertion', 'reference', 'delivery'))
    for name in sorted(original | current):
        writer.writerow((name, 'passed' if name in original else 'absent', 'passed' if name in current else 'absent'))
