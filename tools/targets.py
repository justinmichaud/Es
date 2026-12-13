#!/usr/bin/env python3
"""Irregular-form coverage targets for the four tested past tenses.
usage: targets.py [--missing out.json]   (prints a coverage report; writes missing targets if asked)"""
import json, sys, collections
IND, IMP, PER, PLU = "pretérito indefinido", "pretérito imperfecto", "pretérito perfecto", "pretérito pluscuamperfecto"
P6 = lambda *f: list(f)
T = []  # (infinitive, tense, form)
# --- indefinido: fully irregular verbs, all six persons
strong = {
 "ser": "fui fuiste fue fuimos fuisteis fueron", "ir": "fui fuiste fue fuimos fuisteis fueron",
 "dar": "di diste dio dimos disteis dieron", "ver": "vi viste vio vimos visteis vieron",
 "estar": "estuve estuviste estuvo estuvimos estuvisteis estuvieron", "tener": "tuve tuviste tuvo tuvimos tuvisteis tuvieron",
 "hacer": "hice hiciste hizo hicimos hicisteis hicieron", "poder": "pude pudiste pudo pudimos pudisteis pudieron",
 "poner": "puse pusiste puso pusimos pusisteis pusieron", "saber": "supe supiste supo supimos supisteis supieron",
 "querer": "quise quisiste quiso quisimos quisisteis quisieron", "venir": "vine viniste vino vinimos vinisteis vinieron",
 "decir": "dije dijiste dijo dijimos dijisteis dijeron", "traer": "traje trajiste trajo trajimos trajisteis trajeron",
 "conducir": "conduje condujiste condujo condujimos condujisteis condujeron",
 "andar": "anduve anduviste anduvo anduvimos anduvisteis anduvieron", "caber": "cupe cupiste cupo cupimos cupisteis cupieron",
}
for v, f in strong.items(): T += [(v, IND, x) for x in f.split()]
T.append(("haber", IND, "hubo"))
# --- indefinido: 3rd-person stem/spelling changes
third = {"pedir":"pidió pidieron","seguir":"siguió siguieron","servir":"sirvió sirvieron","repetir":"repitió repitieron",
 "sentir":"sintió sintieron","preferir":"prefirió prefirieron","dormir":"durmió durmieron","morir":"murió murieron",
 "divertir":"divirtió divirtieron","vestir":"vistió vistieron","mentir":"mintió mintieron","reír":"rio rieron","elegir":"eligió eligieron",
 "leer":"leyó leyeron","caer":"cayó cayeron","creer":"creyó creyeron","oír":"oyó oyeron","construir":"construyó construyeron",
 "destruir":"destruyó destruyeron","huir":"huyó huyeron","incluir":"incluyó incluyeron"}
for v, f in third.items(): T += [(v, IND, x) for x in f.split()]
# --- indefinido: yo spelling changes
for v, f in {"buscar":"busqué","llegar":"llegué","empezar":"empecé","comenzar":"comencé","sacar":"saqué","pagar":"pagué","jugar":"jugué","tocar":"toqué","almorzar":"almorcé"}.items(): T.append((v, IND, f))
# --- imperfecto: the three irregular verbs, all persons
for v, f in {"ser":"era eras era éramos erais eran","ir":"iba ibas iba íbamos ibais iban","ver":"veía veías veía veíamos veíais veían"}.items(): T += [(v, IMP, x) for x in f.split()]
# --- irregular participles: >=2 distinct forms per verb in perfecto and in pluscuamperfecto (checked separately)
PART = "abrir cubrir descubrir decir escribir describir hacer deshacer satisfacer poner componer romper ver prever volver devolver resolver morir leer traer creer oír caer reír".split()

def norm(inf):
    inf = inf.strip().lower()
    return inf[:-2] if inf.endswith("se") and inf[:-2].endswith(("ar","er","ir","ír")) else inf
def load(p):
    s = open(p, encoding="utf-8").read(); return json.loads(s[s.index("["):s.rindex("]")+1])
def coverage(items):
    have = collections.defaultdict(set)
    for it in items:
        for a in it["answers"]: have[(norm(it["infinitive"]), a["tense"])].add(a["form"])
    miss = [dict(infinitive=v, tense=t, form=f) for v, t, f in T if f not in have[(v, t)]]
    for tense in (PER, PLU):
        for v in PART:
            n = len(have[(v, tense)])
            for _ in range(max(0, 2 - n)): miss.append(dict(infinitive=v, tense=tense, form="(irregular participle; use a different person than existing items)"))
    return miss
if __name__ == "__main__":
    items = load("data/sentences.js") + load("data/books.js")
    miss = coverage(items)
    need = len(T) + len(PART) * 4
    print(f"targets: {need}  missing: {len(miss)}  covered: {need - len(miss)}")
    by = collections.Counter(m["tense"] for m in miss); print(dict(by))
    if "--missing" in sys.argv: json.dump(miss, open(sys.argv[sys.argv.index("--missing")+1], "w", encoding="utf-8"), ensure_ascii=False, indent=1)
