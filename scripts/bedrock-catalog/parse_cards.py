"""Parse AWS Bedrock model card markdown files into a compact catalog JSON.

Usage: python3 -I parse_cards.py CARDS_DIR OUT_JSON
"""
import json
import os
import re
import sys

REGION_RE = re.compile(r"\b((?:us-gov|us|eu|ap|ca|sa|me|af|il|mx)-(?:central|east|west|north|south|northeast|southeast|northwest|southwest)-\d)\b")
BASE = "https://docs.aws.amazon.com/bedrock/latest/userguide/"


def strip_img(s):
    s = re.sub(r"!\[supported\]\([^)]*\)", "Y", s)
    s = re.sub(r"!\[not-supported\]\([^)]*\)", "N", s)
    return re.sub(r"!\[[^\]]*\]\([^)]*\)", "", s)


def cells(line):
    parts = [c.strip() for c in line.strip().strip("|").split("|")]
    return parts


def ids_in(cell):
    out = []
    for tok in re.split(r"<br\s*/?>|,", cell):
        tok = tok.strip().strip("`").strip().split(" ")[0].strip("`")
        if tok and tok.lower() not in ("n/a", "not supported", "") and re.match(r"^[a-z0-9-]+\.[a-z0-9]", tok):
            out.append(tok)
    return out


def status(cell):
    c = cell.strip()
    if c in ("N", ""):
        return None
    if c == "Y":
        return "yes"
    return c  # e.g. "EOL: 2027-04-08" or "Legacy (EOL: ...)"


def parse(path):
    lines = [strip_img(l.rstrip("\n")) for l in open(path, encoding="utf-8")]
    m = {"file": os.path.basename(path)}
    for l in lines:
        if l.startswith("# "):
            m["name"] = l[2:].strip()
            break
    for l in lines:
        if l.startswith("## ") and " — " in l:
            m["provider"] = l[3:].split(" — ")[0].strip()
            break
    for l in lines:
        mm = re.match(r"\+ \*\*Model lifecycle:\*\* (.+)", l)
        if mm:
            m["lifecycle"] = mm.group(1).strip()
        mm = re.match(r"\+ \*\*Model EOL date:\*\* (.+)", l)
        if mm:
            m["eol"] = mm.group(1).strip()
        mm = re.match(r"\+ \*\*Model launch date:\*\* (.+)", l)
        if mm:
            m["launched"] = mm.group(1).strip()

    # Programmatic access table
    endpoints = {}
    in_tab = False
    for l in lines:
        if re.search(r"\*\*Endpoint\*\* \| \*\*Model ID\*\*", l):
            in_tab = True
            hdr = [h.strip("* ").lower() for h in cells(l)]
            continue
        if in_tab:
            if not l.startswith("|"):
                in_tab = False
                continue
            if "---" in l:
                continue
            c = cells(l)
            if len(c) < len(hdr):
                continue
            col = dict(zip(hdr, c))
            ep = c[0]
            entry = {
                "modelId": col.get("model id", "").strip("`"),
                "inRegionUrl": col.get("in-region endpoint url", "N/A"),
                "geoIds": ids_in(col.get("geo inference id", "")),
                "globalIds": ids_in(col.get("global inference id", "")),
            }
            endpoints.setdefault(ep, []).append(entry)
    m["endpoints"] = endpoints

    # Availability tables
    avail = {}
    cur_ep = "bedrock-runtime"
    in_tab = False
    for l in lines:
        mm = re.search(r"\*\*Availability using the `([a-z-]+)` endpoint\*\*", l)
        if mm:
            cur_ep = mm.group(1)
            continue
        if re.search(r"\| \*\*Region\*\* \| \*\*In-Region\*\*", l):
            in_tab = True
            avail.setdefault(cur_ep, {})
            continue
        if in_tab:
            if not l.startswith("|"):
                in_tab = False
                cur_ep = "bedrock-runtime"
                continue
            if "---" in l:
                continue
            c = cells(l)
            r = REGION_RE.search(c[0])
            if not r or len(c) < 4:
                continue
            avail[cur_ep][r.group(1)] = {
                "inRegion": status(c[1]),
                "geo": status(c[2]),
                "global": status(c[3]),
            }
    m["availability"] = avail

    # Geo details
    geos = []
    cur = None
    in_tab = False
    for l in lines:
        mm = re.match(r"\*\*Geo: ([A-Za-z -]+)\*\*", l.strip())
        if mm:
            cur = {"geo": mm.group(1).strip(), "id": None, "routes": {}}
            geos.append(cur)
            in_tab = False
            continue
        mm = re.match(r"(.*?)[Ii]nference ID: `([^`]+)`", l.strip())
        if mm and not mm.group(1).lower().startswith("global"):
            if cur is None or cur["id"] is not None:
                cur = {"geo": mm.group(1).strip(), "id": None, "routes": {}}
                geos.append(cur)
            cur["id"] = mm.group(2)
            continue
        if cur is not None and re.search(r"\| \*\*Source Region\*\* \| \*\*Destination Regions\*\*", l):
            in_tab = True
            continue
        if in_tab:
            if not l.startswith("|"):
                in_tab = False
                cur = None
                continue
            if "---" in l:
                continue
            c = cells(l)
            src = REGION_RE.search(c[0])
            if not src:
                continue
            dests = sorted(set(REGION_RE.findall(c[1])))
            cur["routes"][src.group(1)] = dests
    m["geoProfiles"] = geos

    # Global details
    glob = []
    in_tab = False
    for l in lines:
        if re.search(r"\| \*\*Global Inference ID\*\*", l):
            in_tab = True
            continue
        if in_tab:
            if not l.startswith("|"):
                in_tab = False
                continue
            if "---" in l:
                continue
            c = cells(l)
            gid = c[0].strip("`")
            srcs = sorted(set(REGION_RE.findall(" ".join(c[1:]))))
            glob.append({"id": gid, "sourceRegions": srcs})
    m["globalProfiles"] = glob
    m["sourceUrl"] = BASE + m["file"].replace(".md", ".html")
    return m


def main():
    d, out = sys.argv[1], sys.argv[2]
    models = [parse(os.path.join(d, f)) for f in sorted(os.listdir(d)) if f.endswith(".md")]
    json.dump(models, open(out, "w"), indent=1)


if __name__ == "__main__":
    main()
