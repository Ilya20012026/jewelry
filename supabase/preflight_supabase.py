"""Read-only Supabase preflight for the RUSICH project."""

import json
import re
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

EXPECTED_PROJECT_REF = "kjiybjmisztrwymkwwsg"
ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT / "cloud.js").read_text(encoding="utf-8")

url_match = re.search(r"SUPABASE_URL\s*=\s*'https://([a-z0-9]+)\.supabase\.co'", SOURCE)
key_match = re.search(r"SUPABASE_KEY\s*=\s*'([^']+)'", SOURCE)
if not url_match or not key_match:
    raise SystemExit("Supabase URL/key not found in cloud.js; no requests sent.")

project_ref = url_match.group(1)
if project_ref != EXPECTED_PROJECT_REF:
    raise SystemExit(
        f"Wrong Supabase project: expected {EXPECTED_PROJECT_REF}, found {project_ref}; no requests sent."
    )

base_url = f"https://{project_ref}.supabase.co/rest/v1"
headers = {
    "apikey": key_match.group(1),
    "Authorization": f"Bearer {key_match.group(1)}",
    "Accept": "application/json",
}
print(f"Verified Supabase project ref: {project_ref}")


def probe(table: str, selected_fields: str, limit: int = 0) -> None:
    query = urllib.parse.urlencode({"select": selected_fields, "limit": limit})
    request = urllib.request.Request(
        f"{base_url}/{table}?{query}", headers=headers, method="GET"
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            row_count = "not requested"
            if limit:
                # Count only; never print or retain field values.
                row_count = len(json.loads(response.read().decode("utf-8")))
            print(f"{table} select={selected_fields} HTTP {response.status} rows={row_count}")
    except urllib.error.HTTPError as error:
        message = ""
        try:
            message = json.loads(error.read().decode("utf-8")).get("message", "")
        except (ValueError, AttributeError):
            pass
        suffix = f" — {message}" if message else ""
        print(f"{table} select={selected_fields} HTTP {error.code}{suffix}")


# At most one employee ID is fetched and only the row count is printed.
# PIN values are not requested or returned.
probe("employees", "id", limit=1)
probe("employees", "pin")
probe("shifts", "id,end_checklist")
