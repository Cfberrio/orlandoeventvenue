"""Before/after pricing of the automated SMS chain (Luis 12/07: which numbers are before or after the changes).

usage: before_after.py nov.json [dec.json]

Before = every automated send priced at the OLD template (pre 11/9 rewrite, pre C3).
After  = the same sends priced at the CURRENT template (rewrite live 11/23-12/04, C3 12/04).
Volume is held at November's; only segments per send change. Calls, manual SMS, inbound,
fixed, webhook and AI costs do not depend on templates and stay at the November invoice.
"""
import json, re, math, collections, sys, os, time

src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "analyze.py")).read()
exec(src[src.index("GSM ="):src.index("out = collections")])

RATE = 2.72 / 364 + 1.93 / 305     # billed $/outbound segment incl. carrier fee
CAL = 364 / 419                    # billed segments / body-counted segments (Nov)
FOOTER = "\nReply STOP to unsubscribe.\nThanks, Orlando Event Venue"

# Current templates (copied from real December sends / GHL; {n} = first name)
NEW = {
    "R1 event tomorrow / door code (SMS)": "Hi {n}, your event is tomorrow.\nArrival info + door code (live 1 hr before start):\norlandoeventvenue.org/accesscode\nReservation #OEV-XXXXXX\nHelp: 407 974 5979",
    "R7 one week away (SMS)": "Hi {n}, your event is 1 week away.\nChanges to bar, A/V or add-ons? Reply here.\nAll set? Reply CONFIRMED.\nReservation #OEV-XXXXXX",
    "MCTB missed-call text-back": "Hi, this is Luis. Sorry I missed your call. What date are you considering for your event? Send it here and I'll check availability: orlandoeventvenue.org/book",
}
# Templates with no fixed body to rebuild: segments measured on post-rewrite sends
NEW_SEGS = {
    "S04 post-event thank you (SMS)": 2,      # 245 GSM chars in GHL editor
    "TC01 tour confirmed (SMS)": None,        # measured below from 11/23+ sends
    "T01/T02 tour reminder (SMS)": None,
}
OLD_SEGS = {}  # filled from pre-rewrite sends when a send is already on the new template
SWITCH = {  # first day the new template went out (ET)
    "TC01 tour confirmed (SMS)": "11-23", "T01/T02 tour reminder (SMS)": "11-23",
    "R7 one week away (SMS)": "11-28", "R1 event tomorrow / door code (SMS)": "12-04",
    "S04 post-event thank you (SMS)": "12-04", "MCTB missed-call text-back": "12-05",
}

def day(x): return time.strftime("%m-%d", time.gmtime(x["_ts"] / 1000 - 5 * 3600))
def first_name(b):
    m = re.match(r"Hi ([^,]+),", b or "")
    return m.group(1) if m else "Guest"

def auto_sends(path):
    for x in json.load(open(path)):
        if x.get("messageType") != "TYPE_SMS" or x.get("direction") != "outbound" or x.get("status") == "failed":
            continue
        c = cls(x.get("body"))
        if c: yield c, x

def measure(path):
    old, new = collections.defaultdict(list), collections.defaultdict(list)
    for c, x in auto_sends(path):
        s = segs(x.get("body"))[0]
        (new if c in SWITCH and day(x) >= SWITCH[c] else old)[c].append(s)
    return old, new

def new_segs(c, x, measured_new):
    b = x.get("body") or ""
    footer = FOOTER if "Reply STOP" in b else ""
    if c in NEW:
        return segs(NEW[c].replace("{n}", first_name(b)) + footer)[0]
    if c in NEW_SEGS:
        v = NEW_SEGS[c] or (sum(measured_new[c]) / len(measured_new[c]))
        return v
    return segs(b)[0]  # template not changed

def run(nov, dec=None):
    old_m, new_m = measure(nov)
    if dec:
        _, dnew = measure(dec)
        for k, v in dnew.items(): new_m[k] += v
    rows = collections.defaultdict(lambda: [0, 0.0, 0.0, 0.0])  # sends, actual, before, after
    for c, x in auto_sends(nov):
        a = segs(x.get("body"))[0]
        on_new = c in SWITCH and day(x) >= SWITCH[c]
        before = (sum(old_m[c]) / len(old_m[c])) if on_new else a
        after = a if on_new else new_segs(c, x, new_m)
        r = rows[c]; r[0] += 1; r[1] += a; r[2] += before; r[3] += after
    print(f"{'template':40s} sends  seg/send before -> after   $/mo before -> after (billed)")
    tot = [0, 0.0, 0.0, 0.0]
    for c, r in sorted(rows.items(), key=lambda kv: -kv[1][2]):
        n = r[0]
        print(f"{c:40s} {n:5d}  {r[2]/n:6.2f} -> {r[3]/n:5.2f}   ${r[2]*RATE*CAL:6.2f} -> ${r[3]*RATE*CAL:6.2f}   (Nov actual ${r[1]*RATE*CAL:.2f})")
        for i in range(4): tot[i] += r[i]
    print(f"{'TOTAL automated SMS':40s} {tot[0]:5d}  segs {tot[2]:.0f} -> {tot[3]:.0f}   ${tot[2]*RATE*CAL:6.2f} -> ${tot[3]*RATE*CAL:6.2f}   (Nov actual ${tot[1]*RATE*CAL:.2f})")
    return {"actual": tot[1] * RATE * CAL, "before": tot[2] * RATE * CAL, "after": tot[3] * RATE * CAL}

def december(dec):
    print("\nDecember to date, automated sends (actual):")
    g = collections.defaultdict(list)
    for c, x in auto_sends(dec): g[c].append((day(x), segs(x.get("body"))[0]))
    for c, v in sorted(g.items()):
        print(f"  {c:40s} n={len(v):2d} segs/send={sum(s for _, s in v)/len(v):.2f}  {v}")

if __name__ == "__main__":
    t = run(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
    NOV_TOTAL, BOOKINGS = 17.36, 11
    for k in ("before", "actual", "after"):
        tot = NOV_TOTAL - t["actual"] + t[k]
        print(f"{k:7s}: OEV comms ${tot:.2f}/mo  = ${tot/BOOKINGS:.2f}/booking")
    if len(sys.argv) > 2: december(sys.argv[2])
