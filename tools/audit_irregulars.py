#!/usr/bin/env python3
"""Report which irregular verbs x past tenses are covered as ANSWERS in the item sets."""
import json, sys, collections
def load(p):
    s = open(p, encoding="utf-8").read(); return json.loads(s[s.index("["):s.rindex("]")+1])
items = load("data/sentences.js") + load("data/books.js")
IND, IMP, PER, PLU = "pretérito indefinido", "pretérito imperfecto", "pretérito perfecto", "pretérito pluscuamperfecto"
# irregular indefinido (stem/ending irregular, incl. spelling & y-change & e>i/o>u)
ind_irr = "ser ir dar ver estar tener hacer poder poner saber querer venir decir traer conducir producir traducir andar caber haber pedir seguir servir repetir sentir preferir dormir morir divertir vestir mentir reír elegir leer caer creer oír construir destruir huir incluir".split()
ind_spell = "buscar llegar empezar comenzar sacar pagar jugar tocar almorzar".split()
imp_irr = "ser ir ver".split()
part_irr = "abrir cubrir descubrir decir escribir describir hacer deshacer satisfacer poner componer romper ver prever volver devolver resolver morir leer traer creer oír caer reír".split()
base = lambda v: v.replace("se", "", 1) if v.endswith("se") and len(v) > 4 and not v.endswith("ver") else v
cnt = collections.defaultdict(lambda: collections.Counter()); forms = collections.defaultdict(set)
for it in items:
    inf = it["infinitive"].strip().lower(); inf = inf[:-2] if inf.endswith("se") and inf[:-2].endswith(("ar","er","ir","ír")) else inf
    for a in it["answers"]:
        cnt[inf][a["tense"]] += 1; forms[(inf, a["tense"])].add(a["form"])
def rep(title, verbs, tense):
    miss = [v for v in verbs if cnt[v][tense] == 0]
    print(f"{title}: {len(verbs)-len(miss)}/{len(verbs)} covered"); 
    if miss: print("   MISSING:", " ".join(miss))
    thin = [v for v in verbs if cnt[v][tense] == 1]
    if thin: print("   only 1 item:", " ".join(thin))
rep("indefinido irregular", ind_irr, IND); rep("indefinido spelling-change", ind_spell, IND)
rep("imperfecto irregular", imp_irr, IMP)
rep("perfecto irregular participle", part_irr, PER); rep("pluscuamperfecto irregular participle", part_irr, PLU)
# person coverage for the very irregular indefinidos
print("\nindefinido forms present for core irregulars:")
for v in "ser ir dar ver estar tener hacer poder poner saber querer venir decir traer".split():
    print(" ", v, sorted(forms[(v, IND)]))
print("\ntotal items", len(items), " verbs seen", len(cnt))
