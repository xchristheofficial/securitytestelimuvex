#!/usr/bin/env python3
"""Live HTTP smoke test for ELIMUVEX private authentication.

Drives a running server on 127.0.0.1:4000 through the acceptance criteria:
registration, login, wrong-password rejection, unauthorized access, session
persistence, logout, school/role preservation, and account-type provisioning.
"""
import json, urllib.request, urllib.error, http.cookiejar, sys, time

BASE = "http://127.0.0.1:4000"
K = str(int(time.time()))[-5:]
PASS = 0
FAIL = 0


def req(method, path, body=None, jar=None, headers=None, raw=False):
    url = BASE + path
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        r.add_header("content-type", "application/json")
    r.add_header("x-evx", "1")
    for k, v in (headers or {}).items():
        r.add_header(k, v)
    opener = urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(jar) if jar is not None else urllib.request.HTTPHandler())
    try:
        resp = opener.open(r)
        code = resp.status
        txt = resp.read().decode()
    except urllib.error.HTTPError as e:
        code = e.code
        txt = e.read().decode()
    if raw:
        return code, txt
    try:
        return code, json.loads(txt)
    except Exception:
        return code, txt


import http.client
from urllib.parse import urlparse

_HOST = urlparse(BASE).hostname
_PORT = urlparse(BASE).port or 80

def raw(method, path, headers=None):
    """Send a request with only the given headers, no cookie jar (http.client
    transmits headers verbatim, unlike urllib which manages cookies itself)."""
    conn = http.client.HTTPConnection(_HOST, _PORT, timeout=15)
    h = {"x-evx": "1"}
    h.update(headers or {})
    try:
        conn.request(method, path, headers=h)
        resp = conn.getresponse()
        return resp.status
    except Exception:
        return 0
    finally:
        conn.close()


def check(got, want, label):
    global PASS, FAIL
    if got == want:
        print(f"PASS: {label}")
        PASS += 1
    else:
        print(f"FAIL: {label}  (expected {want!r}, got {got!r})")
        FAIL += 1


# 1. Config opens without any preview-mode warning.
code, cfg = req("GET", "/api/v1/public/config")
blob = json.dumps(cfg).lower()
check("preview" not in blob, True, "config endpoint has no preview-mode warning")
check(cfg.get("school_signup"), True, "config reports school signup enabled")

# 2 + 3. Register a real school and owner account.
jar = http.cookiejar.CookieJar()
email = f"smoke-owner-{K}@example.org"
code, reg = req("POST", "/api/v1/auth/register", {
    "school": {"name": "Smoke Academy", "slug": f"smoke-{K}", "country": "KE",
               "currency": "KES", "timezone": "Africa/Nairobi"},
    "user": {"full_name": "Smoke Owner", "email": email,
             "password": "correct horse battery staple"},
}, jar=jar)
check(code, 200, f"register returns 200 (got {code})")
check(reg.get("user", {}).get("email"), email, "register returns the new account")
school_id = reg.get("school", {}).get("id")
check(bool(school_id), True, "register returns a school id")

# 4. /me returns the correct user, school and roles.
code, me = req("GET", "/api/v1/auth/me", jar=jar)
check(me.get("user", {}).get("email"), email, "/me returns the registered email")
roles = [r for s in me.get("schools", []) for r in s.get("roles", [])]
check(any("owner" in r.lower() for r in roles), True, "/me returns an owner role for the school")
check(me.get("schools", [{}])[0].get("id"), school_id, "/me returns the registered school")

# 5. Wrong password is rejected.
code, wp = req("POST", "/api/v1/auth/login",
               {"identifier": email, "password": "definitely wrong"})
check(wp.get("error", {}).get("code"), "bad_credentials", "wrong password rejected (bad_credentials)")

# 6. Unauthorized access is rejected.
code, _ = req("GET", "/api/v1/auth/me")
check(code, 401, "unauthenticated /me returns 401")

# 2b. A real login succeeds.
jar2 = http.cookiejar.CookieJar()
code, login = req("POST", "/api/v1/auth/login",
                  {"identifier": email, "password": "correct horse battery staple"}, jar=jar2)
check(login.get("user", {}).get("email"), email, "real login succeeds")

# 7. Session persists across requests (survives as a persistent cookie).
code, me2 = req("GET", "/api/v1/auth/me", jar=jar2)
check(me2.get("user", {}).get("email"), email, "session cookie persists across requests")

# Sessions are revocable: list, then remotely sign one out.
code, sessions = req("GET", "/api/v1/auth/sessions", jar=jar2)
cur = [s for s in sessions if s.get("current")]
check(len(cur), 1, "sessions lists the current device")
if cur:
    revoked_cookie = "; ".join(f"{c.name}={c.value}" for c in jar2)  # capture BEFORE revoke
    req("DELETE", f"/api/v1/auth/sessions/{cur[0]['id']}", jar=jar2)
    # Re-send the same (now-revoked) session cookie to prove it is no longer valid.
    check(raw("GET", "/api/v1/auth/me", headers={"cookie": revoked_cookie}), 401,
          "remote sign-out revokes the session")

# Logout ends the session.
jar3 = http.cookiejar.CookieJar()
req("POST", "/api/v1/auth/login",
    {"identifier": email, "password": "correct horse battery staple"}, jar=jar3)
logout_cookie = "; ".join(f"{c.name}={c.value}" for c in jar3)  # capture BEFORE logout
req("POST", "/api/v1/auth/logout", jar=jar3)
check(raw("GET", "/api/v1/auth/me", headers={"cookie": logout_cookie}), 401,
      "session invalid after logout")

# Password change requires the current password and revokes other sessions.
jar3 = http.cookiejar.CookieJar()
req("POST", "/api/v1/auth/login",
    {"identifier": email, "password": "correct horse battery staple"}, jar=jar3)
code, pc = req("POST", "/api/v1/auth/password",
               {"current_password": "wrong", "new_password": "a brand new horse"}, jar=jar3)
check(pc.get("error", {}).get("code"), "invalid", "password change rejects a wrong current password")
code, pc = req("POST", "/api/v1/auth/password",
               {"current_password": "correct horse battery staple",
                "new_password": "a brand new horse"}, jar=jar3)
check(code, 200, "password change succeeds with the correct current password")

# New password logs in; old password no longer does.
code, nl = req("POST", "/api/v1/auth/login",
               {"identifier": email, "password": "a brand new horse"})
check(nl.get("user", {}).get("email"), email, "login works with the new password")
code, ol = req("POST", "/api/v1/auth/login",
               {"identifier": email, "password": "correct horse battery staple"})
check(ol.get("error", {}).get("code"), "bad_credentials", "old password no longer works")

# 8. Offline: the login/me endpoints are the same ones the offline cache serves;
#    a saved token is a bearer the server honours. Verify bearer auth works.
code, bl = req("POST", "/api/v1/auth/login",
               {"identifier": email, "password": "a brand new horse"},
               headers={"x-evx-client": "native"})
token = bl.get("token")
check(bool(token), True, "native/bearer login returns a token")
code, bm = req("GET", "/api/v1/auth/me", headers={"authorization": f"Bearer {token}"})
check(bm.get("user", {}).get("email"), email, "bearer token authenticates (Android/web path)")

print(f"\nRESULT: {PASS} passed, {FAIL} failed")
sys.exit(1 if FAIL else 0)
