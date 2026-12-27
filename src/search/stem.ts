/**
 * Use of this source code is governed by an MIT-style
 * license that can be found in the LICENSE file or at
 * https://opensource.org/licenses/MIT.
 */

/**
 * The Porter stemmer, as SQLite's FTS5 `porter` tokenizer applies it, so that
 * words read from a file compare equal to words in the search index.
 */

const isVowel = (w: string, i: number): boolean => {
  const c = w[i]!;
  return 'aeiou'.includes(c) || (c === 'y' && i > 0 && !isVowel(w, i - 1));
};

/** Porter's m: how often a vowel run is followed by a consonant run. */
function measure(w: string): number {
  let m = 0;
  for (let i = 1; i < w.length; i++) if (!isVowel(w, i) && isVowel(w, i - 1)) m++;
  return m;
}

const hasVowel = (w: string): boolean => [...w].some((_, i) => isVowel(w, i));
const endsDouble = (w: string): boolean =>
  w.length > 1 && w[w.length - 1] === w[w.length - 2] && !isVowel(w, w.length - 1);
/** Ends consonant-vowel-consonant, the last one not w, x or y. */
const endsCvc = (w: string): boolean => {
  const n = w.length;
  return n > 2 && !isVowel(w, n - 1) && isVowel(w, n - 2) && !isVowel(w, n - 3) && !'wxy'.includes(w[n - 1]!);
};

const STEP2: Array<[string, string]> = [
  ['ational', 'ate'], ['tional', 'tion'], ['enci', 'ence'], ['anci', 'ance'], ['izer', 'ize'], ['logi', 'log'],
  ['bli', 'ble'], ['alli', 'al'], ['entli', 'ent'], ['eli', 'e'], ['ousli', 'ous'], ['ization', 'ize'],
  ['ation', 'ate'], ['ator', 'ate'], ['alism', 'al'], ['iveness', 'ive'], ['fulness', 'ful'], ['ousness', 'ous'],
  ['aliti', 'al'], ['iviti', 'ive'], ['biliti', 'ble'],
];
const STEP3: Array<[string, string]> = [
  ['icate', 'ic'], ['ative', ''], ['alize', 'al'], ['iciti', 'ic'], ['ical', 'ic'], ['ful', ''], ['ness', ''],
];
const STEP4 = [
  'al', 'ance', 'ence', 'er', 'ic', 'able', 'ible', 'ant', 'ement', 'ment', 'ent', 'ion', 'ou', 'ism', 'ate',
  'iti', 'ous', 'ive', 'ize',
];

const longestFirst = (a: string, b: string) => b.length - a.length;
STEP2.sort((a, b) => longestFirst(a[0], b[0]));
STEP3.sort((a, b) => longestFirst(a[0], b[0]));
STEP4.sort(longestFirst);

function replaceSuffix(w: string, rules: Array<[string, string]>): string {
  const rule = rules.find(([suffix]) => w.endsWith(suffix));
  if (!rule) return w;
  const stem = w.slice(0, -rule[0].length);
  return measure(stem) > 0 ? stem + rule[1] : w;
}

/** The stem of a lower-case word. */
export function stem(word: string): string {
  if (word.length < 3 || word.length > 64 || !/^[a-z]+\d*$/.test(word)) return word;
  let w = word;

  if (w.endsWith('sses') || w.endsWith('ies')) w = w.slice(0, -2);
  else if (w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);

  if (w.endsWith('eed')) {
    if (measure(w.slice(0, -3)) > 0) w = w.slice(0, -1);
  } else {
    const cut = w.endsWith('ed') ? 2 : w.endsWith('ing') ? 3 : 0;
    if (cut > 0 && hasVowel(w.slice(0, -cut))) {
      w = w.slice(0, -cut);
      if (/(?:at|bl|iz)$/.test(w)) w += 'e';
      else if (endsDouble(w) && !/[lsz]$/.test(w)) w = w.slice(0, -1);
      else if (measure(w) === 1 && endsCvc(w)) w += 'e';
    }
  }
  if (w.endsWith('y') && hasVowel(w.slice(0, -1))) w = `${w.slice(0, -1)}i`;

  w = replaceSuffix(w, STEP2);
  w = replaceSuffix(w, STEP3);

  const suffix = STEP4.find((s) => w.endsWith(s));
  if (suffix) {
    const rest = w.slice(0, -suffix.length);
    if (measure(rest) > 1 && (suffix !== 'ion' || /[st]$/.test(rest))) w = rest;
  }

  if (w.endsWith('e')) {
    const rest = w.slice(0, -1);
    const m = measure(rest);
    if (m > 1 || (m === 1 && !endsCvc(rest))) w = rest;
  }
  if (endsDouble(w) && w.endsWith('l') && measure(w) > 1) w = w.slice(0, -1);
  return w;
}
