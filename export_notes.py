#!/usr/bin/env python3
"""
Export locked DrChrono clinical-note PDFs (and optionally uploaded documents) to a local folder.
Runs entirely on your Mac. Python 3.8+ standard library only, no pip installs.

Paste DRCHRONO_CLIENT_ID and DRCHRONO_CLIENT_SECRET below.
Redirect URI registered in DrChrono must be exactly: http://localhost:8766/callback

Usage:
  python3 export_notes.py --start 2020-01-01 --end 2026-12-31 --out ~/drchrono_export [--documents] [--include-unlocked]

By default only patients with a "Cosmetic Liposuction" or "Lipedema Liposuction" flag are exported.
Pass --flags "" to export every patient.
"""
import argparse, csv, datetime as dt, http.server, json, os, sys, threading, time
import urllib.parse, urllib.request, urllib.error, webbrowser

# Paste the DrChrono API app credentials here.
DRCHRONO_CLIENT_ID = "d16E4f6pMRwKFmOZizUpZVsy2YvZ8qbHNnV705Z9"
DRCHRONO_CLIENT_SECRET = "ZuKvX78gzOPac1raXK7tPTW7TJllSzXvcExoZdZxIw6he0JIdCn1v3D6BhJflNc7rcOgBH6LJ1qzcx15Dvd12y3D8bfVoHPXOIIKGezqYeupomnga0jNasfxzKdVBCAD"

BASE = "https://app.drchrono.com"
CALLBACK_PORT = 8766
SCOPES = "clinical:read patients:read calendar:read"
DEFAULT_FLAGS = "Cosmetic Liposuction,Lipedema Liposuction"
TOKEN_FILE = os.path.expanduser("~/.drchrono_export_token.json")


def redirect_uri(port):
    return f"http://localhost:{port}/callback"


def get_code(client_id, port):
    result = {}
    redirect = redirect_uri(port)

    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            result["code"] = (q.get("code") or [None])[0]
            result["error"] = (q.get("error") or [None])[0]
            self.send_response(200); self.send_header("Content-Type", "text/html"); self.end_headers()
            self.wfile.write(b"<h3>DrChrono authorized. You can close this tab.</h3>")
        def log_message(self, *a):
            pass

    try:
        srv = http.server.HTTPServer(("127.0.0.1", port), H)
    except OSError as e:
        if e.errno == 48:
            sys.exit(
                f"Port {port} is already in use. Re-run with --port and a free port, "
                f"and register that exact redirect URI on the DrChrono API app."
            )
        raise
    t = threading.Thread(target=srv.handle_request); t.start()
    url = BASE + "/o/authorize/?" + urllib.parse.urlencode({
        "redirect_uri": redirect, "response_type": "code", "client_id": client_id, "scope": SCOPES})
    print("Opening browser to authorize DrChrono...\n" + url)
    webbrowser.open(url)
    t.join(timeout=300); srv.server_close()
    if not result.get("code"):
        sys.exit(f"Authorization failed: {result.get('error') or 'no code received'}")
    return result["code"]


def post_token(data):
    req = urllib.request.Request(BASE + "/o/token/", data=urllib.parse.urlencode(data).encode(), method="POST")
    with urllib.request.urlopen(req) as r:
        tok = json.load(r)
    tok["obtained_at"] = time.time()
    with open(TOKEN_FILE, "w") as f:
        json.dump(tok, f)
    os.chmod(TOKEN_FILE, 0o600)
    return tok


def get_token(cid, secret, port):
    if os.path.exists(TOKEN_FILE):
        tok = json.load(open(TOKEN_FILE))
        if time.time() < tok["obtained_at"] + tok.get("expires_in", 0) - 300:
            return tok
        try:
            return post_token({"grant_type": "refresh_token", "refresh_token": tok["refresh_token"],
                               "client_id": cid, "client_secret": secret})
        except Exception:
            pass
    code = get_code(cid, port)
    return post_token({"grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri(port),
                       "client_id": cid, "client_secret": secret})


class Api:
    def __init__(self, cid, secret, port):
        self.cid, self.secret, self.port = cid, secret, port
        self.tok = get_token(cid, secret, port)

    def _open(self, url, auth=True, tries=8):
        for i in range(tries):
            req = urllib.request.Request(url)
            if auth:
                req.add_header("Authorization", "Bearer " + self.tok["access_token"])
            try:
                return urllib.request.urlopen(req, timeout=120)
            except urllib.error.HTTPError as e:
                if e.code == 429:
                    wait = int(e.headers.get("Retry-After") or 60)
                    print(f"  rate limited, sleeping {wait}s"); time.sleep(wait); continue
                if e.code == 401 and auth:
                    self.tok = get_token(self.cid, self.secret, self.port); continue
                if e.code >= 500:
                    time.sleep(5 * (i + 1)); continue
                raise
            except urllib.error.URLError:
                time.sleep(5 * (i + 1))
        raise RuntimeError("Too many retries: " + url.split("?")[0])

    def get(self, url):
        with self._open(url) as r:
            return json.load(r)

    def paged(self, path, params):
        url = BASE + path + "?" + urllib.parse.urlencode(params)
        while url:
            data = self.get(url)
            # Current API returns "data"; older responses used "results".
            items = data["data"] if "data" in data else data.get("results", [])
            for item in items:
                yield item
            url = data.get("next")

    def download(self, url, dest):
        # Signed PDF/document links are pre-authorized and expire in ~1 hour, so download immediately.
        tmp = dest + ".part"
        try:
            r = self._open(url, auth=False)
        except urllib.error.HTTPError:
            r = self._open(url, auth=True)
        with r, open(tmp, "wb") as f:
            while True:
                chunk = r.read(1 << 16)
                if not chunk:
                    break
                f.write(chunk)
        os.replace(tmp, dest)


def parse_flags(raw):
    return {part.strip().casefold() for part in raw.split(",") if part.strip()}


def as_id(value):
    if value is None or value == "":
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return value


def flag_type_ids(api, wanted):
    ids = set()
    try:
        types = api.paged("/api/patient_flag_types", {"page_size": 250})
    except urllib.error.HTTPError as e:
        print(f"Could not list flag types ({e.code}); matching attached flag names only.")
        return ids
    for flag_type in types:
        if flag_type.get("archived"):
            continue
        if (flag_type.get("name") or "").strip().casefold() in wanted:
            ids.add(as_id(flag_type.get("id")))
            print(f"  flag type {flag_type.get('name')!r} id={flag_type.get('id')}")
    return ids


def patient_matches(patient, wanted, type_ids):
    for flag in patient.get("patient_flags") or []:
        if flag.get("archived"):
            continue
        if (flag.get("name") or "").strip().casefold() in wanted or as_id(flag.get("id")) in type_ids:
            return True
    for attached in patient.get("patient_flags_attached") or []:
        if attached.get("archived"):
            continue
        if as_id(attached.get("flag_type")) in type_ids:
            return True
    return False


def patients_with_flags(api, wanted):
    print("Finding patients with flags: " + ", ".join(sorted(wanted)))
    type_ids = flag_type_ids(api, wanted)
    matched = set()
    seen = set()
    scanned = 0
    for patient in api.paged("/api/patients", {"verbose": "true", "page_size": 50, "show_inactive": "true"}):
        scanned += 1
        for flag in patient.get("patient_flags") or []:
            name = (flag.get("name") or "").strip()
            if name and not flag.get("archived"):
                seen.add(name)
        if patient_matches(patient, wanted, type_ids):
            matched.add(as_id(patient.get("id")))
        if scanned % 200 == 0:
            print(f"  scanned {scanned} patients, matched {len(matched)}")
    print(f"  {len(matched)} of {scanned} patients have those flags")
    if not matched and seen:
        sample = ", ".join(sorted(seen)[:40])
        print(f"  no matches. Flag names on patients included: {sample}")
    return matched


def windows(start, end, days=90):
    cur = start
    while cur <= end:
        nxt = min(cur + dt.timedelta(days=days - 1), end)
        yield cur, nxt
        cur = nxt + dt.timedelta(days=1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--start", required=True, help="YYYY-MM-DD")
    ap.add_argument("--end", default=dt.date.today().isoformat(), help="YYYY-MM-DD")
    ap.add_argument("--out", default="~/drchrono_export")
    ap.add_argument("--documents", action="store_true", help="also download uploaded patient documents (photos/scans)")
    ap.add_argument("--include-unlocked", action="store_true")
    ap.add_argument("--flags", default=DEFAULT_FLAGS,
                    help="comma-separated patient flag names to keep; empty string keeps everyone")
    ap.add_argument("--port", type=int, default=CALLBACK_PORT, help="localhost port for the OAuth callback")
    a = ap.parse_args()

    cid, secret = DRCHRONO_CLIENT_ID.strip(), DRCHRONO_CLIENT_SECRET.strip()
    if not cid or not secret:
        sys.exit("Paste DRCHRONO_CLIENT_ID and DRCHRONO_CLIENT_SECRET at the top of export_notes.py.")
    out = os.path.expanduser(a.out)
    notes_dir, docs_dir = os.path.join(out, "notes"), os.path.join(out, "documents")
    os.makedirs(notes_dir, exist_ok=True)
    print(f"OAuth redirect must be registered as {redirect_uri(a.port)}")
    api = Api(cid, secret, a.port)
    start, end = dt.date.fromisoformat(a.start), dt.date.fromisoformat(a.end)
    wanted = parse_flags(a.flags)
    matched = patients_with_flags(api, wanted) if wanted else None
    if matched is not None and not matched:
        sys.exit("No patients matched those flags, so nothing was downloaded.")

    manifest_path = os.path.join(out, "manifest.csv")
    new = not os.path.exists(manifest_path)
    mf = open(manifest_path, "a", newline="")
    w = csv.writer(mf)
    if new:
        w.writerow(["kind", "file", "patient_id", "appointment_id", "date", "locked", "description"])

    n_ok = n_skip = n_fail = 0
    for s, e in windows(start, end):
        print(f"Appointments {s} to {e} ...")
        # verbose=true is required for clinical_note.pdf, and the API then caps page_size at 25.
        for appt in api.paged("/api/appointments", {"date_range": f"{s}/{e}", "verbose": "true", "page_size": 25}):
            patient_id = as_id(appt.get("patient"))
            if matched is not None and patient_id not in matched:
                continue
            note = appt.get("clinical_note") or {}
            pdf = note.get("pdf")
            locked = bool(note.get("locked"))
            if not pdf or (not locked and not a.include_unlocked):
                continue
            date = (appt.get("scheduled_time") or "")[:10]
            fname = f"p{appt.get('patient')}_{date}_a{appt.get('id')}.pdf"
            dest = os.path.join(notes_dir, fname)
            if os.path.exists(dest):
                n_skip += 1; continue
            try:
                api.download(pdf, dest)
                w.writerow(["note", fname, appt.get("patient"), appt.get("id"), date, locked, ""]); mf.flush()
                n_ok += 1; print(f"  saved {fname}")
            except Exception as ex:
                n_fail += 1; print(f"  FAILED appointment {appt.get('id')}: {ex}")

    if a.documents:
        os.makedirs(docs_dir, exist_ok=True)
        print("Documents ...")
        for d in api.paged("/api/documents", {"since": a.start, "page_size": 250}):
            if matched is not None and as_id(d.get("patient")) not in matched:
                continue
            url = d.get("document")
            date = (d.get("date") or "")[:10]
            if not url or (date and not (a.start <= date <= a.end)):
                continue
            ext = os.path.splitext(urllib.parse.urlparse(url).path)[1] or ".bin"
            fname = f"p{d.get('patient')}_{date}_d{d.get('id')}{ext}"
            dest = os.path.join(docs_dir, fname)
            if os.path.exists(dest):
                n_skip += 1; continue
            try:
                api.download(url, dest)
                w.writerow(["document", fname, d.get("patient"), d.get("appointment") or "", date, "", d.get("description") or ""]); mf.flush()
                n_ok += 1; print(f"  saved {fname}")
            except Exception as ex:
                n_fail += 1; print(f"  FAILED document {d.get('id')}: {ex}")

    mf.close()
    print(f"\nDone. saved={n_ok} skipped(existing)={n_skip} failed={n_fail}\nFolder: {out}\nManifest: {manifest_path}")
    print("Safe to re-run: existing files are skipped, failures retried.")


if __name__ == "__main__":
    main()
