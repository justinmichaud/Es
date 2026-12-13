#!/usr/bin/env python3
"""usage: build_vocab.py out.js in1.json [in2.json...]  -> window.VOCAB (ids from 5001)"""
import json, sys
out, ins = sys.argv[1], sys.argv[2:]
items, seen = [], set()
for p in ins:
    for e in json.load(open(p, encoding="utf-8")):
        k = (e.get("es") or "").strip().lower()
        ok = k and k not in seen and e.get("en") and e.get("example") and e.get("example_en") and len(e.get("distractors", [])) >= 3 \
             and e["en"] not in e["distractors"] and len(set(e["distractors"])) == len(e["distractors"])
        if not ok: print("skip", e.get("es")); continue
        seen.add(k); items.append(e)
for i, e in enumerate(items, 5001): e["id"] = i
open(out, "w", encoding="utf-8").write("window.VOCAB = " + json.dumps(items, ensure_ascii=False, indent=0) + ";\n")
print(len(items), "words")
