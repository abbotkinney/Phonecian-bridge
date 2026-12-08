#!/usr/bin/env python3
"""CloudRAM: read-only multilingual resource discovery and availability map."""
import argparse, datetime as dt, hashlib, html, json, os, secrets, tempfile
import urllib.parse, urllib.request
from html.parser import HTMLParser
from pathlib import Path

ROOT=Path(__file__).resolve().parent
REGISTRY=ROOT/"points.json"
AUDIT=ROOT/"discovery-audit.json"
UA="CloudRAM-Discovery/0.1 (read-only)"
MAX_BYTES=262144
TIMEOUT=5

# country, language code, display languages, native name
COUNTRIES=[
("Germany","de",["German","English"],"Deutschland"),("France","fr",["French","English"],"France"),
("Netherlands","nl",["Dutch","English"],"Nederland"),("Poland","pl",["Polish","English"],"Polska"),
("Romania","ro",["Romanian","English"],"România"),("Czechia","cs",["Czech","English"],"Česko"),
("Spain","es",["Spanish","English"],"España"),("Portugal","pt",["Portuguese","English"],"Portugal"),
("Italy","it",["Italian","English"],"Italia"),("Sweden","sv",["Swedish","English"],"Sverige"),
("Finland","fi",["Finnish","English"],"Suomi"),("Estonia","et",["Estonian","English"],"Eesti"),
("Switzerland","de",["German","French","Italian","English"],"Schweiz"),("Türkiye","tr",["Turkish","English"],"Türkiye"),
("Japan","ja",["Japanese","English"],"日本"),("South Korea","ko",["Korean","English"],"대한민국"),
("Taiwan","zh-TW",["Traditional Chinese","English"],"台灣"),("Singapore","en",["English","Mandarin"],"Singapore"),
("Malaysia","ms",["Malay","English"],"Malaysia"),("Indonesia","id",["Indonesian","English"],"Indonesia"),
("Thailand","th",["Thai","English"],"ประเทศไทย"),("Vietnam","vi",["Vietnamese","English"],"Việt Nam"),
("India","hi",["Hindi","English"],"भारत"),("Philippines","fil",["Filipino","English"],"Pilipinas"),
("Brazil","pt-BR",["Portuguese","English"],"Brasil"),("Mexico","es-MX",["Spanish","English"],"México"),
("Argentina","es-AR",["Spanish","English"],"Argentina"),("Chile","es-CL",["Spanish","English"],"Chile"),
("South Africa","en",["English","Afrikaans"],"Suid-Afrika"),("Kenya","sw",["Swahili","English"],"Kenya"),
("Nigeria","en",["English"],"Nigeria"),("Morocco","ar",["Arabic","French"],"المغرب"),
("Egypt","ar",["Arabic","English"],"مصر"),("UAE","ar",["Arabic","English"],"الإمارات")]

LOCAL={
"de":"kostenloser VPS ohne Kreditkarte Hosting","fr":"VPS gratuit sans carte bancaire hébergeur",
"nl":"gratis VPS zonder creditcard hosting","pl":"darmowy VPS bez karty kredytowej hosting",
"ro":"VPS gratuit fără card bancar găzduire","cs":"VPS zdarma bez platební karty hosting",
"es":"VPS gratis sin tarjeta de crédito alojamiento","pt":"VPS grátis sem cartão de crédito hospedagem",
"sv":"gratis VPS utan kreditkort webbhotell","fi":"ilmainen VPS ilman luottokorttia hosting",
"et":"tasuta VPS ilma krediitkaardita veebimajutus","tr":"kredi kartı olmadan ücretsiz VPS barındırma",
"ja":"クレジットカード不要 無料 VPS ホスティング","ko":"신용카드 없이 무료 VPS 호스팅",
"zh-TW":"免信用卡 免費 VPS 主機","ms":"VPS percuma tanpa kad kredit pengehosan",
"id":"VPS gratis tanpa kartu kredit hosting","th":"VPS ฟรี ไม่ต้องใช้บัตรเครดิต",
"vi":"VPS miễn phí không cần thẻ tín dụng","hi":"बिना क्रेडिट कार्ड मुफ्त VPS होस्टिंग",
"fil":"libreng VPS walang credit card hosting","sw":"VPS bure bila kadi ya benki hosting",
"ar":"خادم VPS مجاني بدون بطاقة ائتمان استضافة","en":"free VPS no credit card independent hosting"}

def now():
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()

def sample_countries(count=5, home_country="US", rng=None):
    pool=[c for c in COUNTRIES if c[0].casefold()!=home_country.casefold()]
    if len(pool)<count: raise ValueError("country pool has fewer than five eligible foreign countries")
    return (rng or secrets.SystemRandom()).sample(pool,count)

def build_queries(country):
    name,code,languages,native=country
    return [
      {"country":name,"language":languages[0],"query":f'{LOCAL.get(code,LOCAL["en"])} "{native}"'},
      {"country":name,"language":"English","query":f'free developer sandbox OR edge runtime OR independent VPS no credit card "{name}"'}
    ]

class ResultParser(HTMLParser):
    def __init__(self): super().__init__(); self.links=[]
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=="a" and "result__a" in a.get("class",""):
            u=a.get("href","")
            if u.startswith("//"): u="https:"+u
            p=urllib.parse.urlparse(u)
            # DuckDuckGo HTML wraps destinations in /l/?uddg=... links.
            wrapped=urllib.parse.parse_qs(p.query).get("uddg",[])
            if wrapped: u=urllib.parse.unquote(wrapped[0])
            p=urllib.parse.urlparse(u)
            if p.scheme=="https" and p.hostname and "duckduckgo.com" not in p.hostname:
                self.links.append((u,a.get("title","")))

def search_web(query):
    url="https://html.duckduckgo.com/html/?"+urllib.parse.urlencode({"q":query})
    req=urllib.request.Request(url,headers={"User-Agent":UA})
    with urllib.request.urlopen(req,timeout=TIMEOUT) as r:
        body=r.read(MAX_BYTES).decode("utf-8","replace")
    parser=ResultParser(); parser.feed(body)
    return parser.links[:8]

def safe_site_check(url):
    p=urllib.parse.urlparse(url or "")
    if p.scheme!="https" or not p.hostname or p.username or p.password:
        return {"ok":False,"status":"invalid_url"}
    req=urllib.request.Request(url,headers={"User-Agent":UA,"Range":f"bytes=0-{MAX_BYTES-1}"})
    try:
        with urllib.request.urlopen(req,timeout=TIMEOUT) as r:
            final=urllib.parse.urlparse(r.geturl())
            if final.scheme!="https": return {"ok":False,"status":"unsafe_redirect"}
            r.read(MAX_BYTES)
            ok=200<=r.status<400
            return {"ok":ok,"status":"site_reachable" if ok else "http_error","http_status":r.status}
    except Exception as e:
        return {"ok":False,"status":"unreachable","detail":str(e)[:200]}

def atomic_write(path,obj):
    path=Path(path); path.parent.mkdir(parents=True,exist_ok=True)
    fd,tmp=tempfile.mkstemp(prefix=path.name+".",dir=str(path.parent))
    try:
        with os.fdopen(fd,"w",encoding="utf-8") as f:
            json.dump(obj,f,ensure_ascii=False,indent=2); f.write("\n"); f.flush(); os.fsync(f.fileno())
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp): os.unlink(tmp)

def refresh(registry_path=REGISTRY,audit_path=AUDIT,home_country="US",do_search=True,
            checker=safe_site_check,searcher=search_web,rng=None):
    rp,ap=Path(registry_path),Path(audit_path)
    data=json.loads(rp.read_text(encoding="utf-8"))
    stamp=now(); chosen=sample_countries(5,home_country,rng)
    audit={"started_at":stamp,"home_country_excluded":home_country,
           "selected_countries":[c[0] for c in chosen],"queries":[],"search_errors":[],"checks":[],
           "warning":"site reachability is not proof of provisioned compute"}
    points={p["id"]:p for p in data.get("points",[])}
    discovered=[]
    if do_search:
        for country in chosen:
            for q in build_queries(country):
                audit["queries"].append(q)
                try:
                    for url,title in searcher(q["query"]):
                        pid="web-"+hashlib.sha256(url.encode()).hexdigest()[:20]
                        discovered.append({"id":pid,"name":html.unescape(title or urllib.parse.urlparse(url).hostname or "Discovered resource"),
                          "kind":"candidate","provider":"Unverified web discovery","jurisdiction":q["country"],
                          "region":None,"languages":[q["language"]],"protocols":["HTTPS"],"signup_url":url,
                          "docs_url":url,"billing":"unknown","limits":{},"use_cases":["manual classification required"],
                          "constraints":["unverified search result; do not deploy"],"probe":{"type":"reference-page-check","target":url},
                          "status":"candidate","active":False,"evidence_url":url,
                          "evidence_note":"Search result only; provider, terms, and compute capability unverified."})
                except Exception as e: audit["search_errors"].append({"query":q,"error":str(e)[:200]})
    for p in discovered: points.setdefault(p["id"],p)
    history=data.get("history",[]); active=[]
    for p in points.values():
        target=(p.get("probe") or {}).get("target") or p.get("docs_url") or p.get("signup_url")
        result=checker(target) if target else {"ok":False,"status":"unknown"}
        audit["checks"].append({"point_id":p["id"],"url":target,"checked_at":stamp,**result})
        p["last_checked_at"]=stamp; p["last_check"]=result
        if result.get("ok"):
            p["active"]=True; p["status"]="site_reachable"; p["last_success_at"]=stamp; active.append(p["id"])
        else:
            p["active"]=False; p["status"]=result.get("status","unreachable")
            history.append({"point_id":p["id"],"event":"removed_from_active_map","checked_at":stamp,
                            "url":target,**result})
    data.update({"points":list(points.values()),"active_point_ids":sorted(active),
      "generation":int(data.get("generation",0))+1,"generated_at":stamp,
      "last_discovery":{"started_at":stamp,"completed_at":now(),"selected_countries":audit["selected_countries"],
        "query_count":len(audit["queries"]),"search_result_count":len(discovered),
        "check_count":len(audit["checks"]),"active_count":len(active),"search_errors":len(audit["search_errors"])},
      "history":history[-5000:]})
    audit["completed_at"]=now()
    atomic_write(rp,data); atomic_write(ap,audit)
    return data,audit

def main():
    ap=argparse.ArgumentParser(); ap.add_argument("command",choices=["refresh","show","queries"],nargs="?",default="refresh")
    ap.add_argument("--registry",default=str(REGISTRY)); ap.add_argument("--audit",default=str(AUDIT))
    ap.add_argument("--home-country",default=os.getenv("CLOUDRAM_HOME_COUNTRY","US"))
    ap.add_argument("--no-search",action="store_true"); a=ap.parse_args()
    if a.command=="queries":
        countries=sample_countries(5,a.home_country)
        print(json.dumps({"countries":[c[0] for c in countries],"queries":[q for c in countries for q in build_queries(c)]},ensure_ascii=False,indent=2)); return 0
    if a.command=="show":
        d=json.loads(Path(a.registry).read_text()); print(json.dumps({"generation":d.get("generation"),
          "active_point_ids":d.get("active_point_ids",[]),"points":[p for p in d.get("points",[]) if p.get("active")]},indent=2)); return 0
    d,_=refresh(a.registry,a.audit,a.home_country,not a.no_search)
    print(json.dumps(d["last_discovery"],indent=2)); return 0

if __name__=="__main__": raise SystemExit(main())
