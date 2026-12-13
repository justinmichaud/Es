// Data validation: `node tools/validate.mjs` (also used by the test suite).
// Rules live here once; data files stay plain JSON.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const BLANK = '___';
const nonEmpty = s => typeof s === 'string' && s.trim().length > 0;

const checkers = {
  cloze(it, c, err) {
    if ((it.text || '').split(BLANK).length !== 2) err('text must contain exactly one ' + BLANK);
    for (const k of ['source', 'infinitive', 'english', 'explanation']) if (!nonEmpty(it[k])) err('missing ' + k);
    const { answers = [], distractors = [] } = it;
    if (!answers.length) err('no answers');
    if (distractors.length < 2 || distractors.length > 6) err('needs 2-6 distractors');
    const all = [...answers, ...distractors];
    for (const o of all) {
      if (!nonEmpty(o.form)) err('option without form');
      if (!(c.labels || []).includes(o.tense)) err(`label "${o.tense}" not allowed in ${c.id}`);
    }
    const forms = all.map(o => (o.form || '').trim().toLowerCase());
    if (new Set(forms).size !== forms.length) err('duplicate option text');
    if (it.glossary !== undefined && (typeof it.glossary !== 'object' || Array.isArray(it.glossary))) err('glossary must be an object');
  },
  vocab(it, c, err) {
    for (const k of ['book', 'pos', 'en', 'example', 'example_en']) if (!nonEmpty(it[k])) err('missing ' + k);
    if (!nonEmpty(it.term ?? it.es)) err('missing term');
    const d = it.distractors || [];
    if (d.length !== 3) err('needs exactly 3 distractors');
    if (new Set([it.en, ...d].map(x => String(x).toLowerCase())).size !== d.length + 1) err('duplicate option text');
  },
};

checkers.wordcloze = (it, c, err) => {
  if ((it.text || '').split(BLANK).length !== 2) err('text must contain exactly one ' + BLANK);
  for (const k of ['source', 'target', 'english', 'explanation']) if (!nonEmpty(it[k])) err('missing ' + k);
  const o = it.options || [];
  if (o.length !== 4) err('needs exactly 4 options');
  if (o.filter(x => x.correct === true).length !== 1) err('needs exactly 1 correct option');
  for (const x of o) if (!nonEmpty(x.term ?? x.es) || !nonEmpty(x.en)) err('option needs es and en (or term and en)');
  if (new Set(o.map(x => String(x.term ?? x.es).trim().toLowerCase())).size !== o.length) err('duplicate option text');
};

export function validate(dataDir) {
  const errors = [];
  const manifest = JSON.parse(readFileSync(join(dataDir, 'challenges.json'), 'utf8'));
  const ids = new Set(), chIds = new Set(), texts = new Set();
  for (const c of manifest) {
    if (chIds.has(c.id)) errors.push(`duplicate challenge id ${c.id}`);
    chIds.add(c.id);
    if (!checkers[c.type]) { errors.push(`${c.id}: unknown type ${c.type}`); continue; }
    if (c.type === 'cloze' && !(Array.isArray(c.labels) && c.labels.length)) errors.push(`${c.id}: cloze challenge needs labels`);
    let items;
    try { items = JSON.parse(readFileSync(join(dataDir, c.file), 'utf8')); } catch (e) { errors.push(`${c.id}: cannot read ${c.file}: ${e.message}`); continue; }
    if (!Array.isArray(items) || !items.length) errors.push(`${c.id}: no items`);
    for (const it of items) {
      const err = m => errors.push(`${c.id}#${it.id}: ${m}`);
      if (!Number.isInteger(it.id)) err('id must be an integer');
      else if (ids.has(it.id)) err('duplicate id (ids are global across challenges)');
      ids.add(it.id);
      const key = c.id + '|' + (it.text || it.term || it.es);
      if (texts.has(key)) err('duplicate sentence/word');
      texts.add(key);
      checkers[c.type](it, c, err);
    }
  }
  return errors;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const errors = [];
  for (const d of ['data', 'fr/data']) validate(join(root, d)).forEach(e => errors.push(`${d}: ${e}`));   // one data folder per app
  errors.forEach(e => console.error(e));
  console.log(errors.length ? `${errors.length} problem(s)` : 'data OK (data/, fr/data/)');
  process.exit(errors.length ? 1 : 0);
}
