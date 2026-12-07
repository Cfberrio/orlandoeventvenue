import json, re, math, collections, sys
m = json.load(open(sys.argv[1]))
GSM = set("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà^{}\\[~]|€")
def segs(b):
    b = b or ""
    if all(ch in GSM for ch in b):
        n = len(b) + sum(1 for ch in b if ch in "^{}\\[~]|€")
        return (1 if n <= 160 else math.ceil(n / 153)), "GSM", n
    n = len(b.encode("utf-16-le")) // 2
    return (1 if n <= 70 else math.ceil(n / 67)), "UCS2", n

RULES = [
    ("MCTB missed-call text-back", r"just missed your call|Sorry I missed your call"),
    ("TC01 tour confirmed (SMS)", r"tour of Orlando Event Venue is confirmed|tour is confirmed for"),
    ("T01/T02 tour reminder (SMS)", r"reminder about your tour|Orlando Event Venue tour is "),
    ("T03 thanks for touring (SMS)", r"thanks for touring"),
    ("Planning Kit delivery (SMS)", r"Planning Kit is ready|Planning Kit is in your email|email with your free event planning kit"),
    ("Drip 24h: see the space (SMS)", r"Want to see the space"),
    ("Drip 48h: deposit holds date (SMS)", r"50% deposit holds|When you are ready, the first"),
    ("Drip PLAN50 expires tonight (SMS)", r"PLAN50\) expires tonight"),
    ("R7 one week away (SMS)", r"one week away|1 week away"),
    ("R1 event tomorrow / door code (SMS)", r"your event is tomorrow"),
    ("S04 post-event thank you (SMS)", r"thank you for hosting with us|thanks for hosting with us"),
]
def cls(b):
    for name, rx in RULES:
        if re.search(rx, b or "", re.I): return name
    return None

out = collections.defaultdict(lambda: {"n": 0, "segs": 0, "failed": 0, "ucs2": 0, "maxseg": 0, "contacts": set()})
inbound = {"n": 0, "segs": 0}
for x in m:
    if x.get("messageType") != "TYPE_SMS": continue
    s, enc, ln = segs(x.get("body"))
    if x.get("direction") == "inbound":
        inbound["n"] += 1; inbound["segs"] += s; continue
    name = cls(x.get("body")) or ("Manual 1:1 replies (Luis/staff)" if x.get("source") == "app" else "Other workflow SMS")
    r = out[name]; r["n"] += 1; r["contacts"].add(x["_contact"])
    if x.get("status") == "failed": r["failed"] += 1
    else: r["segs"] += s
    r["ucs2"] += enc == "UCS2"; r["maxseg"] = max(r["maxseg"], s)
    if name == "Other workflow SMS": print("OTHER:", (x.get("body") or "")[:90], file=sys.stderr)

OUT_RATE = 2.72 / 364 + 1.93 / 305
print(f"rate out/seg incl carrier = {OUT_RATE:.5f}")
tot_n = tot_s = 0
for k, r in sorted(out.items(), key=lambda kv: -kv[1]["segs"]):
    tot_n += r["n"]; tot_s += r["segs"]
    print(f"{k:42s} n={r['n']:3d} contacts={len(r['contacts']):3d} segs={r['segs']:4d} avg={r['segs']/max(1,r['n']-r['failed']):.2f} max={r['maxseg']} ucs2={r['ucs2']} failed={r['failed']} cost=${r['segs']*OUT_RATE:.2f} per_send=${r['segs']/max(1,r['n']-r['failed'])*OUT_RATE:.4f}")
print("TOTAL outbound", tot_n, "segs", tot_s, f"${tot_s*OUT_RATE:.2f}")
print("INBOUND", inbound, f"${inbound['segs']*1.85/247:.2f}")

# emails
ec = collections.Counter()
for x in m:
    if x.get("messageType") != "TYPE_EMAIL" or x.get("direction") != "outbound": continue
    subj = ((x.get("meta") or {}).get("email") or {}).get("subject") or re.sub(r"\s+", " ", x.get("body") or "")[:50]
    ec[(x.get("source"), "mirror" if re.fullmatch(r"[0-9a-f]{16}", x.get("altId") or "") else "ghl", subj[:60])] += 1
for k, v in ec.most_common(): print(v, k)

calls = [x for x in m if x.get("messageType") == "TYPE_CALL"]
cm = collections.Counter()
for c in calls:
    d = ((c.get("meta") or {}).get("call") or {}).get("duration") or 0
    cm[(c.get("direction"), "n")] += 1; cm[(c.get("direction"), "min")] += math.ceil(d / 60) if d else 0
print("CALLS", dict(cm))
