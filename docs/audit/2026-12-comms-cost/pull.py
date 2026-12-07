import calendar, json, os, sys, time, urllib.request, urllib.parse
TOKEN = os.environ["GHL_PRIVATE_KEY_OEV"]
L = "fSCCE6NpjF7cR5GgzIA0"
# usage: pull.py OUT.json [START_YYYY-MM-DD END_YYYY-MM-DD]  (ET dates, END exclusive; default Nov 2026)
from datetime import datetime
from zoneinfo import ZoneInfo
def et_ms(d): return int(datetime.strptime(d, "%Y-%m-%d").replace(tzinfo=ZoneInfo("America/New_York")).timestamp() * 1000)
START = et_ms(sys.argv[2]) if len(sys.argv) > 3 else 1793509200000  # 2026-11-01 00:00 ET
END = et_ms(sys.argv[3]) if len(sys.argv) > 3 else 1796104800000    # 2026-12-01 00:00 ET
OUT = sys.argv[1]
H = {"Authorization": f"Bearer {TOKEN}", "Version": "2021-07-28", "Accept": "application/json", "User-Agent": "curl/8.7.1"}

def get(path, params):
    url = "https://services.leadconnectorhq.com" + path + "?" + urllib.parse.urlencode(params)
    for i in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=H), timeout=30) as r:
                return json.load(r)
        except Exception as e:
            if hasattr(e, "code") and e.code == 429:
                time.sleep(3 * (i + 1)); continue
            if i == 4: raise
            time.sleep(2)

convs, after = [], None
while True:
    p = {"locationId": L, "limit": 100, "sort": "desc", "sortBy": "last_message_date"}
    if after: p["startAfterDate"] = after
    d = get("/conversations/search", p)
    cs = d.get("conversations", [])
    if not cs: break
    convs += cs
    last = cs[-1]
    after = last.get("lastMessageDate") or last.get("dateUpdated")
    if after < START: break
print("conversations", len(convs), file=sys.stderr)

msgs = []
for n, c in enumerate(convs):
    if (c.get("lastMessageDate") or 0) < START: continue
    lastId = None
    while True:
        p = {"limit": 100}
        if lastId: p["lastMessageId"] = lastId
        d = get(f"/conversations/{c['id']}/messages", p).get("messages", {})
        ms = d.get("messages", [])
        stop = False
        for m in ms:
            t = m.get("dateAdded")
            ts = calendar.timegm(time.strptime(t[:19], "%Y-%m-%dT%H:%M:%S")) * 1000 if isinstance(t, str) else t
            if ts < START: stop = True; continue
            if ts >= END: continue
            m["_ts"] = ts; m["_contact"] = c.get("contactId")
            msgs.append(m)
        if stop or not d.get("nextPage"): break
        lastId = d.get("lastMessageId")
    if n % 25 == 0: print(n, len(msgs), file=sys.stderr)
json.dump(msgs, open(OUT, "w"))
print("messages", len(msgs), file=sys.stderr)
