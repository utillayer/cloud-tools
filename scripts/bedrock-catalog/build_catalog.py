"""Build web/src/tools/bedrock-model-id/catalog.json from parsed model cards.

Usage: python3 -I build_catalog.py RAW_JSON OUT_JSON
"""
import collections
import json
import re
import sys

CHECKED_ON = "2026-12-06"
MONTHS = {m: i + 1 for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july", "august",
     "september", "october", "november", "december"])}

PREFIXES = {
    "us": "United States",
    "us-gov": "AWS GovCloud (US)",
    "ca": "Canada",
    "eu": "Europe",
    "apac": "Asia Pacific",
    "jp": "Japan",
    "au": "Australia and New Zealand",
    "in": "India",
    "global": "Global (all commercial Regions)",
}


def eol_date(m):
    lc = m.get("lifecycle") or ""
    mm = re.match(r"EOL: (\d{4}-\d{2}-\d{2})", lc)
    if mm:
        return mm.group(1)
    e = m.get("eol") or ""
    mm = re.match(r"([A-Za-z]+) (\d{1,2}), (\d{4})", e)
    if mm and mm.group(1).lower() in MONTHS:
        return "%s-%02d-%02d" % (mm.group(3), MONTHS[mm.group(1).lower()], int(mm.group(2)))
    return None


def main():
    raw = json.load(open(sys.argv[1]))
    # Most common destination list per prefix and source Region (used only when a card has no table).
    counts = collections.defaultdict(lambda: collections.defaultdict(collections.Counter))
    for m in raw:
        for g in m["geoProfiles"]:
            if not g["id"]:
                continue
            pre = g["id"].split(".")[0]
            for s, d in g["routes"].items():
                counts[pre][s][tuple(d)] += 1
    tables = {}
    table_ids = {}

    def table_key(routes):
        key = json.dumps(routes, sort_keys=True)
        if key not in table_ids:
            tid = "r%d" % (len(table_ids) + 1)
            table_ids[key] = tid
            tables[tid] = json.loads(key)
        return table_ids[key]

    defaults = {}
    for pre, srcs in counts.items():
        defaults[pre] = table_key({s: list(c.most_common(1)[0][0]) for s, c in srcs.items()})

    models = []
    for m in raw:
        rt = m["endpoints"].get("bedrock-runtime", [])
        mantle = m["endpoints"].get("bedrock-mantle", [])
        row = rt[0] if rt else None
        fm_id = row["modelId"] if row else None
        if row and (not fm_id or fm_id.upper() == "N/A"):
            ids = row["geoIds"] + row["globalIds"]
            fm_id = ids[0].split(".", 1)[1] if ids else None
        mantle_id = mantle[0]["modelId"] if mantle else None
        if not fm_id and not mantle_id:
            continue
        av_rt = m["availability"].get("bedrock-runtime", {})
        av_mantle = m["availability"].get("bedrock-mantle", {})
        entry = {
            "id": fm_id or mantle_id,
            "name": m["name"],
            "provider": m.get("provider", ""),
            "lifecycle": m.get("lifecycle") or "",
            "eolDate": eol_date(m),
            "runtime": bool(row),
            "inRegion": sorted(r for r, v in av_rt.items() if v["inRegion"]) if row else [],
            "profiles": [],
            "sourceUrl": m["sourceUrl"],
            "checkedOn": CHECKED_ON,
        }
        if mantle:
            entry["mantleId"] = mantle_id
            entry["mantleRegions"] = sorted(r for r, v in av_mantle.items() if v["inRegion"])
        if row:
            served = set()
            for gid in row["geoIds"]:
                pre = gid.split(".")[0]
                detail = next((g for g in m["geoProfiles"] if g["id"] == gid and g["routes"]), None)
                prof = {"id": gid, "kind": "geo", "prefix": pre}
                if detail:
                    prof["routes"] = table_key(detail["routes"])
                    served.update(detail["routes"].keys())
                elif pre in defaults:
                    prof["routes"] = defaults[pre]
                    prof["routesInferred"] = True
                entry["profiles"].append(prof)
            for gid in row["globalIds"]:
                srcs = sorted(r for r, v in av_rt.items() if v["global"])
                entry["profiles"].append({"id": gid, "kind": "global", "prefix": "global",
                                          "sources": srcs if srcs else None})
            geo_avail = {r for r, v in av_rt.items() if v["geo"]}
            explicit = {p["id"] for p in entry["profiles"] if p["kind"] == "geo" and not p.get("routesInferred")}
            if explicit and geo_avail - served:
                entry["geoWithoutRoutes"] = sorted(geo_avail - served)
        models.append(entry)

    models.sort(key=lambda x: (x["provider"].lower(), x["id"]))
    out = {
        "schemaVersion": 1,
        "checkedOn": CHECKED_ON,
        "sourceIndex": "https://docs.aws.amazon.com/bedrock/latest/userguide/model-cards.html",
        "note": "Generated from the AWS Bedrock model cards (markdown source). Route tables marked routesInferred use the most common documented destinations for that prefix and source Region because the model card has no table. See docs/bedrock-facts.md.",
        "prefixes": PREFIXES,
        "defaultRoutes": defaults,
        "routeTables": tables,
        "models": models,
    }
    with open(sys.argv[2], "w") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
        f.write("\n")


if __name__ == "__main__":
    main()
