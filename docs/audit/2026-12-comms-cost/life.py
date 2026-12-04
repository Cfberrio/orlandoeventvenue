import json, os, sys, math, re, urllib.request, urllib.parse, collections, calendar, time
T=os.environ["GHL_PRIVATE_KEY_OEV"]; L="fSCCE6NpjF7cR5GgzIA0"
H={"Authorization":f"Bearer {T}","Version":"2021-07-28","Accept":"application/json","User-Agent":"curl/8.7.1"}
def get(p,q):
    u="https://services.leadconnectorhq.com"+p+"?"+urllib.parse.urlencode(q)
    return json.load(urllib.request.urlopen(urllib.request.Request(u,headers=H),timeout=30))
src=open("/private/tmp/claude-501/s/792000718000/scratchpad/cost-audit/analyze.py").read()
exec(src[src.index("GSM ="):src.index("out = collections")])
OUT=2.72/364+1.93/305; IN=1.85/247; VIN=2.51/228; VOUT=1.99/126; EM=0.06/85
for cid in sys.argv[1:]:
    convs=get("/conversations/search",{"locationId":L,"contactId":cid}).get("conversations",[])
    tot=collections.Counter(); first=last=None; nmsg=collections.Counter()
    for c in convs:
        lid=None
        while True:
            q={"limit":100}; 
            if lid: q["lastMessageId"]=lid
            d=get(f"/conversations/{c['id']}/messages",q)["messages"]
            for x in d["messages"]:
                t=x.get("messageType"); dr=x.get("direction"); ts=x.get("dateAdded")[:10]
                first=min(first or ts,ts); last=max(last or ts,ts)
                if t=="TYPE_SMS":
                    s=segs(x.get("body"))[0]
                    if dr=="inbound": tot["inbound_sms"]+=s*IN; nmsg["sms_in"]+=1
                    elif x.get("status")!="failed":
                        k="auto_sms" if cls(x.get("body")) else "manual_sms"; tot[k]+=s*OUT; nmsg[k]+=1
                elif t=="TYPE_CALL":
                    du=((x.get("meta") or {}).get("call") or {}).get("duration") or 0; mi=math.ceil(du/60) if du else 0
                    tot["calls"]+=mi*(VIN if dr=="inbound" else VOUT); nmsg["call_min"]+=mi
                elif t=="TYPE_EMAIL" and dr=="outbound":
                    if re.fullmatch(r"[0-9a-f]{16}",x.get("altId") or ""): nmsg["email_smtp_free"]+=1
                    else: tot["ghl_email"]+=EM; nmsg["ghl_email"]+=1
            if not d.get("nextPage"): break
            lid=d.get("lastMessageId")
    print(cid, first, "->", last, f"TOTAL ${sum(tot.values()):.2f}", {k:round(v,2) for k,v in tot.items()}, dict(nmsg))
