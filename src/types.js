// Item types: the ONLY place that knows how a data file's items are shaped.
// Each adapter turns a raw item into the uniform shape the UI renders:
// The target-language word of vocab/wordcloze items is `term` (French data) or `es` (Spanish data).
//   { id, source, tag, text, cue, context, multi, options:[{text,label,gloss,correct}], answer, note, english, glossary }
// `label` is shown with the options; `gloss` (a translation) only appears after the answer is graded.
// Every correct option is an equally valid answer (an answer's optional `variant`, e.g. "co" = Colombian, is only a note): picking any one, and nothing wrong, is correct.
// `text` containing BLANK is a cloze; otherwise it is a word shown on its own.
// To add a new item type: add an adapter here and use its name as `type` in data/challenges.json.
export const BLANK = '___';

const cloze = it => ({
  id: it.id, source: it.source, tag: '',
  text: it.text, cue: it.infinitive, context: '', multi: true,
  options: [
    ...it.answers.map(a => ({ text: a.form, label: a.tense, correct: true })),
    ...it.distractors.map(d => ({ text: d.form, label: d.tense, correct: false })),
  ],
  answer: it.answers.map(a => a.form).join(' / '),
  note: it.explanation, english: it.english, glossary: it.glossary || {},
});

const vocab = it => ({
  id: it.id, source: it.book, tag: it.pos,
  text: it.term ?? it.es, cue: '', context: it.example, multi: false,
  options: [{ text: it.en, label: '', correct: true }, ...it.distractors.map(d => ({ text: d, label: '', correct: false }))],
  answer: it.en,
  note: it.note || '', english: it.example_en, glossary: {},
});

// Target-language sentence with a blank and four target-language words (field `term`, or `es` in the Spanish data); translations are revealed after grading.
const wordcloze = it => ({
  id: it.id, source: it.source, tag: '',
  text: it.text, cue: '', context: '', multi: false,
  options: it.options.map(o => ({ text: o.term ?? o.es, label: '', gloss: o.en, correct: !!o.correct })),
  answer: (o => o.term ?? o.es)(it.options.find(o => o.correct)),
  note: it.explanation, english: it.english, glossary: {},
});

export const adapters = { cloze, vocab, wordcloze };
export const normalize = (type, item) => {
  if (!adapters[type]) throw new Error('unknown item type: ' + type);
  return adapters[type](item);
};
