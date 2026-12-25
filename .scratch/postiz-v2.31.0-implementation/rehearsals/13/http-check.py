import json
import os
from urllib.request import build_opener, ProxyHandler, Request

opener = build_opener(ProxyHandler({}))
base = os.environ.get("SMOKE_BASE_URL", "http://127.0.0.1:52930")
prefix = os.environ.get("SMOKE_API_PREFIX", "")
with opener.open(base + prefix + "/", timeout=10) as response:
    body = response.read().decode()
    print(f"GET {prefix}/", response.status, body)
    assert response.status == 200 and body == "App is running!"

for key, organization, name in (
    ("synth-api-key-acme", "11111111-1111-4111-8111-111111111111", "Acme Retail"),
    ("synth-api-key-beta", "22222222-2222-4222-8222-222222222222", "Beta Studio"),
):
    request = Request(base + prefix + "/public/v1/me", headers={"Authorization": key})
    with opener.open(request, timeout=10) as response:
        identity = json.load(response)
        print(f"GET {prefix}/public/v1/me", response.status, identity)
        assert response.status == 200
        assert identity["organization"] == {"id": organization, "name": name}
