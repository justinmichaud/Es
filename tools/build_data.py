#!/usr/bin/env python3
"""Merge item JSON files into data/sentences.js (validates schema, assigns ids).
usage: build_data.py [--var NAME] [--offset N] out.js in1.json [in2.json ...]"""
import json, sys, re
TENSES = {"pretérito indefinido","pretérito imperfecto","pretérito perfecto","pretérito pluscuamperfecto","presente","futuro","condicional"}
args = sys.argv[1:]; var, offset = "SENTENCES", 0
while args and args[0].startswith("--"):
    if args[0] == "--var": var = args[1]
    if args[0] == "--offset": offset = int(args[1])
    args = args[2:]
out, ins = args[0], args[1:]
items, seen, bad = [], set(), 0
for p in ins:
    for it in json.load(open(p, encoding="utf-8")):
        errs = []
        if it.get("text","").count("___") != 1: errs.append("blank count")
        for k in ("source","infinitive","english","explanation"):
            if not it.get(k): errs.append("missing "+k)
        a, d = it.get("answers") or [], it.get("distractors") or []
        if not a or len(d) < 2: errs.append("options")
        forms = [(o.get("form"), o.get("tense")) for o in a+d]
        if len({f for f,_ in forms}) != len(forms) and len(set(forms)) != len(forms): errs.append("dup option")
        if any(t not in TENSES for _,t in forms): errs.append("tense label")
        if it.get("text") in seen: errs.append("dup text")
        if errs: bad += 1; print("skip", errs, it.get("text")); continue
        seen.add(it["text"]); items.append(it)
for i, it in enumerate(items, 1): it["id"] = offset + i
open(out, "w", encoding="utf-8").write("window." + var + " = " + json.dumps(items, ensure_ascii=False, indent=0) + ";\n")
print(len(items), "items,", bad, "skipped")
