# Pedagogy guide: A2 to B1 Spanish tense/mood cloze practice

Confidence tags: [H] high, [M] medium, [L] judgement call. Sources were consulted from prior knowledge and not re-fetched in this pass; check the URLs before quoting them.

Sources
- PCIC Gramática, A1-A2: https://cvc.cervantes.es/ensenanza/biblioteca_ele/plan_curricular/niveles/06_gramatica_inventario_a1-a2.htm
- PCIC Gramática, B1-B2: https://cvc.cervantes.es/ensenanza/biblioteca_ele/plan_curricular/niveles/06_gramatica_inventario_b1-b2.htm
- CEFR: https://www.coe.int/en/web/common-european-framework-reference-languages
- Aula Internacional syllabus (Difusión): https://www.difusion.com/aula-internacional-plus
- SLA: Bardovi-Harlig 2000 (tense-aspect); Andersen & Shirai (Aspect Hypothesis); Cepeda et al. 2006 (spacing); Rohrer & Taylor 2007 and Kornell & Bjork 2008 (interleaving); Roediger & Karpicke 2006 (retrieval practice).

## 0. Regional norm: Latin American Spanish

All Spanish in `data/` is Latin American, never Peninsular (Castilian): ustedes and not vosotros, the past tenses as in section 2, and Latin American words (carro, celular, computadora, jugo, papa, apartamento, boleto, mesero, estacionar, enojarse, extrañar). Where Latin American countries differ, pick a widely understood word and put the variants in the vocab card's `note`. `tests/latin-american.test.mjs` rejects the common Peninsular words and forms.

Exceptions, kept because every irregular verb needs a card: conducir (manejar is the everyday word) and apetecer (tener ganas de). Their explanations say so. Place names and euros in example sentences are setting, not dialect.

## 1. What to include and exclude

**A2 (include) [H]**
- presente: regular and irregular, including reflexives.
- pretérito perfecto.
- pretérito indefinido: regular, plus the high-frequency irregulars (ser/ir, hacer, tener, estar, decir, poder, venir, dar, ver).
- pretérito imperfecto: regular, plus ser/ir/ver.
- imperativo afirmativo, tú and usted, regular and common irregulars (ven, haz, di, pon, sal, ten, ve).
- ir a + infinitivo.
- estar + gerundio. [M]

**B1 (add) [H]**
- futuro simple (regular, plus the dozen irregular stems).
- condicional simple (advice, politeness, hypothesis).
- pretérito pluscuamperfecto.
- imperativo negativo (tú and usted) and the full affirmative set.
- presente de subjuntivo. [H] It is the core B1 goal in the PCIC B1 inventory.
- Contrast work: indefinido vs imperfecto, indefinido vs perfecto, perfecto vs pluscuamperfecto.

**Exclude**
| Item | Decision | Confidence |
|---|---|---|
| imperfecto de subjuntivo, and si + imperfecto de subjuntivo | Exclude. B2. Receptive exposure only. | [H] |
| condicional compuesto, futuro perfecto, pretérito anterior, perfecto de subjuntivo | Exclude. B2 or higher. | [H] |
| vosotros | Exclude everywhere, along with *os* and *vuestro*. The app teaches Latin American Spanish: ustedes is the only plural "you". | [H] |
| voseo | Exclude from items. Teach as a recognition note only. | [M] |
| presente histórico, futuro de probabilidad, and perífrasis beyond ir a, estar + gerundio, tener que, acabar de, empezar a, volver a | Exclude. Treat tener que, acabar de and empezar a as vocabulary chunks, not tenses. | [M] |
| subjuntivo scope at B1 | Limit to: querer/esperar/ojalá que, es + adjective + que (importante, necesario, posible), cuando + future reference, para que, tal vez/quizá. Stay in the present tense. | [H] |
| imperativo scope | tú and usted only. Skip pronoun-attached chains such as dámelo. Allow at most one clitic. | [M] |
| ir a + infinitivo | Include, but never as the single correct answer against a futuro simple distractor. See section 2. | [H] |
| estar + gerundio | Include a small set (5-10%) in the time-frame challenge, only with now-cues. Low priority. | [M] |

## 2. Contrasts worth drilling (ranked by learner difficulty x frequency)

1. **Indefinido vs imperfecto [H, hardest and most frequent].** Indefinido cues: ayer, anoche, el año pasado, de repente, en 2019, una vez, durante tres años, entonces. Imperfecto cues: de niño/a, siempre, todos los días, mientras, cuando era, cada verano, a menudo. Trap: sentences that fit either aspect, for example "Ayer hacía frío" (descriptive imperfecto) vs "Ayer hizo frío" (a bounded event). Use only one-cue, one-reading sentences. Use story-pair sentences ("Mientras cocinaba, sonó el teléfono") so each tense has its own slot, but give the blank only one of them.
2. **Indefinido vs perfecto [H].** The app follows the Latin American norm. A finished action takes the indefinido even if it happened today: "Esta mañana desayuné", "Hoy no pude ir", "Ya terminé". The perfecto is for a period or situation that is still open: hasta ahora, en lo que va del año, últimamente, todavía no, nunca, alguna vez, and repeated events within esta semana / este año. Never use hoy, esta mañana or a bare ya as the cue for a perfecto answer. Parts of Latin America (such as the Río de la Plata) also use the indefinido with open-time cues, so never offer the same person's indefinido as a wrong option on a perfecto card.
3. **Perfecto vs pluscuamperfecto [M].** Cue: a past reference point ("Cuando llegué, ya había salido"), antes de, ya, todavía no. Use ya or a stated second event to set the reference.
4. **Presente / futuro simple / ir a / present for the future [H].** Trap: all four are often defensible (mañana voy / iré / voy a ir). Never offer two as distractors for a sentence that supports both. Fixed rules: "ya voy", scheduled events ("el tren sale a las 5") favour presente. Intention or evidence ("¡Mira esas nubes! Va a llover") favours ir a. Predictions and promises ("Algún día viviré en Chile") favour futuro. Instead of testing futuro vs ir a, test time frame (present/past/future, see challenge 1).
5. **Condicional vs imperfecto for politeness [M].** "Quería/Querría/Quiero un café" are all legitimate. Do not use as a distractor pair. Use condicional for advice ("Yo que tú, iría al médico") and conditional + distractor presente.
6. **Imperativo afirmativo vs negativo [H].** The classic error is "No ven", "no hazlo". Cue: no + verb uses the subjuntivo form (no vengas, no hagas, no pongas). Give the affirmative with a positive-command cue, and keep tú vs usted marked in the sentence (Pablo, usted).
7. **Indicativo vs subjuntivo [H].** Keep it to unambiguous triggers: quiero que, es importante que, ojalá, para que, cuando + future. Exclude at B1: creo que / no creo que contrasts and dubitative adverbs (quizá, tal vez), which allow both moods.

General rule for every item: exactly one defensible answer. If a native speaker would reasonably accept a second option, rewrite the sentence or remove the distractor.

## 3. Item design

- **Options [M]:** 6-8 shuffled. Fewer than 5 permits guessing, more than 9 is a recognition chore.
- **Multi-select [M]:** Avoid it as the default. Use multi-select only where two forms are genuinely both correct (e.g. voy a llamar / llamaré / llamo with mañana). Otherwise one correct answer plus plausible distractors works best.
- **Distractor types [H]:**
  1. Same verb, other tense (the contrast under test).
  2. Same tense, wrong person or number.
  3. Same verb, regular form of an irregular verb (*hacé, *ponó).
  4. Near-orthographic traps (hablo/habló, cantara).
  Avoid distractors that are valid but less natural.
- **Sentence length [M]:** 8-16 words, one clause with its cue word. One extra sentence of context only for the pluscuamperfecto and the indefinido/imperfecto contrasts.
- **Feedback [H]:** After the answer: (a) the correct form with its tense label in Spanish, (b) the cue word highlighted, (c) a one-line rule in English, (d) why the nearest distractor is wrong. Ten words per section is enough. Do not explain right answers at length.
- **Scheduling [M]:** For a daily app: new items at day 0, then 1, 3, 7, 14, 30, 60 days after correct answers. A failure resets to 1 day and demotes one step. Cap new items per day at 10-15 and reviews at 40-60 per session. Use expanding intervals (Cepeda 2006). The right gap is roughly 10-20% of the desired retention interval.
- **Interleaving vs blocking [M]:** Block while a challenge is new (first 2-3 sessions per contrast), then interleave tenses within the challenge and across challenges (Rohrer & Taylor 2007). Contrast learning benefits from interleaving because the learner must choose the tense, not just apply it. Aspect Hypothesis (Andersen): learners tie indefinido to telic/punctual verbs, so mix state verbs (ser, estar, tener) in the indefinido and action verbs in the imperfecto.

## 4. Vocabulary

- **Deck size [M]:** A2 is about 1000-1500 words (A1 about 600-800, so A2 adds roughly 700), B1 about 2500-3000 words. Target 600-800 new words from A2 to B1. At 5-8 new words per day that takes 3-5 months.
- **Prioritise [H]:** By frequency (top 3000), then thematic need. Verbs and high-frequency collocations first, then nouns.
- **Literary vocabulary (Dune, Cien años de soledad) [M]:** Keep it in a separate "book" deck. Cap at 3-5 new words per session. Skip rare/period words (arrieros, sietemesino) unless they recur. Prefer words you meet in the first 20% of the book, and cap each book's list at 150-200. Mark them as recognition-only (no production drills), and attach the original sentence from the text as the example. Do not mix book words into the core deck's counts.
- **Nouns [H]:** Always show the article with the noun (el mapa, la mano, el agua with its feminine gender noted). Colour-code gender.
- **Example sentences [H]:** Cloze-style practice with a real sentence beats isolated translation. One sentence per word, 6-12 words, from native-like or textbook sources. Reuse the same sentences as cloze items in the tense challenges where appropriate.

## 5. Recommended challenges (besides the past-tense one)

Tense-label strings: `presente`, `pretérito perfecto`, `pretérito indefinido`, `pretérito imperfecto`, `pretérito pluscuamperfecto`, `futuro simple`, `condicional simple`, `ir a + infinitivo`, `estar + gerundio`, `imperativo afirmativo`, `imperativo negativo`, `presente de subjuntivo`.

1. **`time-frame`: "Presente, pasado o futuro" (A2, 90 items) [H].** Tests presente vs pretérito indefinido vs futuro simple vs ir a + infinitivo, plus a few estar + gerundio. Cues: ahora/en este momento (presente or gerundio), ayer/anoche/el año pasado (indefinido), mañana/el próximo año/algún día (futuro simple or ir a). Distractors: the same verb in the other time frames, and the wrong person. Rule: each item has exactly one frame cue. Where mañana is the cue, do not offer both ir a and futuro simple. Use a separate sub-pool: ir a with intention/evidence, futuro with prediction/promise. Justification: it is the entry-level time-frame skill and is quick to write.
2. **`irregular-present`: "Presente irregular" (A2, 90 items) [H].** Presente only. Covers stem changes (e>ie, o>ue, e>i), -go yo forms (tengo, hago, pongo, salgo, digo, vengo), yo irregulars (doy, sé, veo, voy, soy, estoy), and spelling alternations (conozco, construyo). Distractors: the regular (unchanged-stem) form, the form with the wrong stem change, other persons. Rules: nosotros/vosotros keep the stem (so "dormimos" is correct and "duermemos" is wrong). Justification: the most common source of A2 errors, with unambiguous answers. [H]
3. **`imperative`: "Imperativo: afirmativo y negativo" (A2-B1, 70 items) [M].** imperativo afirmativo vs imperativo negativo, tú and usted, with irregular stems. Cues: a "No..." opener signals imperativo negativo. Distractors: presente (tú come), the opposite imperative (no come, no hazlo), the other persons. Rule: always state the addressee (tú/usted) in the sentence. Reflexive and pronoun clitics are out (one clitic maximum).
3b. **`irregular-conjugation`: "Irregular verbs: present & past" (A2-B1, 170 items).** 17 high-frequency irregular verbs (ser, ir, estar, tener, hacer, decir, poder, querer, venir, poner, saber, dar, ver, traer, oír, dormir, pedir), presente and pretérito indefinido, each in five persons (yo, tú, él/ella, nosotros, ellos/ellas; vosotros was removed on purpose, as in every other list; ids 19001+). Cue words (hoy, siempre, ayer, anoche) fix the tense. Distractors: the regularised learner error, other persons, the other tense; ser/ir are never used as each other's distractors because their indefinido forms are identical.
3c. **`irregular-past-common`, `irregular-past-rare`, `irregular-present-common`, `irregular-present-rare` (A2-B2, ids 30001+ and 31001+).** The rest of the irregular verbs, so that together with 3 and 3b every irregular verb in everyday use has a card in each tense where it is irregular (the list is `tests/fixtures/irregular-verbs.json`, checked by `tests/irregular.test.mjs`). The split is by word frequency, moving up some everyday words such as freír and merendar. The past decks also hold irregular participles (he escrito type) that the `past` challenge lacks. Included: stem changes, -go, -zco, strong preterites, i>y, and accent shifts (envío, reúno). Left out: verbs that only follow spelling rules (busqué, cojo), archaic verbs, and verbs whose regular form is also accepted (evacuar, adecuar, licuar, cimentar, repatriar). In the presente cards the fourth option is a subjuntivo, never an indefinido, because most present sentences without a strong cue also accept a past form.
4. **`future-plans`: "Futuro, ir a y condicional" (B1, 70 items) [M].** futuro simple (regular and irregular stems: tendré, haré, podré, saldré, diré), condicional simple (advice and polite requests: yo que tú, deberías, me gustaría), ir a + infinitivo. Cues: algún día, dentro de diez años, seguramente (futuro); si fuera tú / yo que tú / ¿Podrías...? (condicional); ¡Cuidado! va a... (ir a). Distractors: the cross-wrong form (-ré vs -ría), the presente. Rules: do not use quería/querría pairs, and no si + imperfecto de subjuntivo. Justification: new B1 paradigms with no overlap with the early challenges.
5. **`subjunctive-triggers`: "Subjuntivo vs indicativo" (B1, 80 items) [M].** presente de subjuntivo vs presente (indicativo) vs futuro simple after: quiero que, espero que, es importante que, ojalá, para que, cuando + future. Cues are the trigger phrase itself. Distractors: indicative form, wrong person, imperativo form. Rule: exclude creo que / no creo que, quizá, aunque, and any trigger that takes both moods. Priority: highest B1 value but hardest to write cleanly. [H on value, M on item quality]
6. **`past-perfect-contrast`: "Pluscuamperfecto y perfecto" (B1, 60 items) [L, lower priority].** pretérito pluscuamperfecto vs pretérito perfecto vs pretérito indefinido, with a past reference event ("Cuando llegué, ya había..."). Cue: ya/todavía no/antes de + a past anchor. Already partly covered by the existing past-tense challenge, so cut this one first if the challenge list needs trimming.

**Lower priority:** 6, then 3 (the imperative is partly lexical and can be taught in vocabulary decks), then 4. The highest value for the least effort: 1 and 2, then 5.
