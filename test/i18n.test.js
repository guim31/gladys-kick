// -----------------------------------------------------------------------------
// Every text Gladys shows exists in the four languages of its interface
// (English, French, German, Spanish): the manifest, the message tables of the
// code and the documentation. German says "du", never the polite "Sie".
// -----------------------------------------------------------------------------

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { INVALID, PARTS, UNKNOWN, WATCHED } from '../src/capabilities/actions.js';
import { SCENE_TEXTS } from '../src/capabilities/scenes.js';
import { MORE, TEXTS, VIEWERS } from '../src/capabilities/widget.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { NAMES } from '../src/devices/channel.js';
import { LANGUAGES } from '../src/i18n.js';
import { STATUS_MESSAGES } from '../src/kick/monitor.js';

const manifest = JSON.parse(
  await readFile(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);

const LANGS = ['en', 'fr', 'de', 'es'];
const POLITE_GERMAN = /(?<!\p{L})(Sie|Ihr|Ihre|Ihren|Ihrem|Ihrer|Ihres)(?!\p{L})/u;

// Upper bounds, in characters: what the Gladys interface shows without cutting.
const MAX = {
  catalog: 100,
  widgetLabel: 30,
  label: 60,
  placeholder: 60,
  description: 300,
  sectionDescription: 1000,
  message: 200,
  short: 24,
  featureName: 40,
};

const sorted = (keys) => [...keys].sort();

/** Checks one multi-language object; returns its problems. */
function problems(value, path, max) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return [`${path} must be a multi-language object`];
  }
  const found = [];
  if (JSON.stringify(sorted(Object.keys(value))) !== JSON.stringify(sorted(LANGS))) {
    found.push(`${path} has [${Object.keys(value)}], expected exactly [${LANGS}]`);
  }
  for (const [lang, text] of Object.entries(value)) {
    found.push(...textProblems(text, `${path}.${lang}`, lang, max));
  }
  return found;
}

function textProblems(text, path, lang, max) {
  if (typeof text !== 'string' || text.trim() === '') {
    return [`${path} is empty`];
  }
  const found = [];
  if (text.length > max) {
    found.push(`${path} has ${text.length} characters (${max} at most)`);
  }
  if (lang === 'de' && POLITE_GERMAN.test(text)) {
    found.push(`${path} uses the polite form: "${text}"`);
  }
  return found;
}

/** Every multi-language object of the manifest, with its length limit. */
function manifestTexts(root) {
  const texts = [];
  const walk = (value, path, key, parent) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}[${index}]`, key, parent));
      return;
    }
    if (!value || typeof value !== 'object') {
      return;
    }
    const isText =
      ['label', 'description', 'placeholder'].includes(key) ||
      Object.keys(value).some((child) => LANGS.includes(child));
    if (isText) {
      let max = MAX[key] ?? MAX.label;
      if (path === 'manifest.description' || /^manifest\.widgets\[\d+\]\.description$/.test(path)) {
        max = MAX.catalog;
      } else if (/^manifest\.widgets\[\d+\]\.label$/.test(path)) {
        max = MAX.widgetLabel;
      } else if (key === 'description' && parent?.type === 'section') {
        max = MAX.sectionDescription;
      }
      texts.push({ path, value, max });
      return;
    }
    for (const [child, item] of Object.entries(value)) {
      walk(item, `${path}.${child}`, child, value);
    }
  };
  walk(root, 'manifest', null, null);
  return texts;
}

// Tables written one language at a time: same keys everywhere, no empty text.
function tableProblems(table, name, max, render = (value) => value) {
  const found = [];
  if (JSON.stringify(sorted(Object.keys(table))) !== JSON.stringify(sorted(LANGS))) {
    found.push(`${name} has [${Object.keys(table)}], expected exactly [${LANGS}]`);
  }
  for (const lang of LANGS) {
    const entries = table[lang];
    if (typeof entries === 'function') {
      found.push(...textProblems(render(entries), `${name}.${lang}`, lang, max));
      continue;
    }
    if (
      JSON.stringify(sorted(Object.keys(entries ?? {}))) !==
      JSON.stringify(sorted(Object.keys(table.en)))
    ) {
      found.push(`${name}.${lang} does not have the keys of ${name}.en`);
    }
    for (const [key, value] of Object.entries(entries ?? {})) {
      found.push(...textProblems(render(value), `${name}.${lang}.${key}`, lang, max));
    }
  }
  return found;
}

test('the configuration offers the four languages, French by default', () => {
  assert.deepEqual(LANGUAGES, LANGS);
  assert.equal(DEFAULT_CONFIG.language, 'fr');
  const field = manifest.config_schema.find((f) => f.key === 'language');
  assert.deepEqual(
    field.options.map((o) => o.value),
    LANGS,
  );
});

test('every text of the manifest is in English, French, German and Spanish', () => {
  const texts = manifestTexts(manifest);
  assert.ok(texts.length >= 60, `only ${texts.length} texts found in the manifest`);
  const found = texts.flatMap(({ path, value, max }) => problems(value, path, max));
  assert.deepEqual(found, []);
});

test('every message of the code has the four languages', () => {
  const short = new Set(['liveNow', 'live', 'offline', 'refresh', 'watch', 'refreshed']);
  const found = [
    ...Object.entries(STATUS_MESSAGES).flatMap(([k, v]) => problems(v, `STATUS.${k}`, MAX.message)),
    ...Object.entries(PARTS).flatMap(([k, v]) => problems(v, `PARTS.${k}`, MAX.message)),
    ...Object.entries(SCENE_TEXTS).flatMap(([k, v]) => problems(v, `SCENE.${k}`, MAX.message)),
    ...Object.entries(TEXTS).flatMap(([k, v]) =>
      problems(v, `TEXTS.${k}`, short.has(k) ? MAX.short : MAX.message),
    ),
    // Badges hold 16 characters.
    ...problems(TEXTS.live, 'TEXTS.live', 16),
    ...problems(TEXTS.offline, 'TEXTS.offline', 16),
  ];
  assert.deepEqual(found, []);
});

test('the feature names and the built sentences exist in every language', () => {
  assert.deepEqual(tableProblems(NAMES, 'NAMES', MAX.featureName), []);
  for (const n of [1, 2]) {
    assert.deepEqual(
      tableProblems(WATCHED, 'WATCHED', MAX.message, (f) => f(n, 1)),
      [],
    );
    assert.deepEqual(
      tableProblems(VIEWERS, 'VIEWERS', MAX.short, (f) => f(n, String(n))),
      [],
    );
    assert.deepEqual(
      tableProblems(MORE, 'MORE', 80, (f) => f(n)),
      [],
    );
  }
  assert.deepEqual(
    tableProblems(UNKNOWN, 'UNKNOWN', MAX.message, (f) => f('nobody')),
    [],
  );
  assert.deepEqual(
    tableProblems(INVALID, 'INVALID', MAX.message, (f) => f('bad!name')),
    [],
  );
});

test('the four documentations have the same sections', async () => {
  const headings = {};
  for (const lang of LANGS) {
    const text = await readFile(new URL(`../docs/${lang}.md`, import.meta.url), 'utf8');
    assert.ok(text.length >= 300, `docs/${lang}.md is too short`);
    if (lang === 'de') {
      assert.doesNotMatch(text, POLITE_GERMAN, 'docs/de.md uses the polite form');
    }
    headings[lang] = text.match(/^#{1,3} /gm);
  }
  for (const lang of LANGS) {
    assert.deepEqual(
      headings[lang],
      headings.en,
      `docs/${lang}.md sections differ from docs/en.md`,
    );
  }
});

test('the guard catches a missing language, an empty text and the polite German form', () => {
  assert.equal(problems({ en: 'Live', fr: 'En direct', de: 'Live' }, 'x', 60).length, 1);
  assert.equal(
    problems({ en: 'Live', fr: 'En direct', de: '', es: 'En directo' }, 'x', 60).length,
    1,
  );
  assert.equal(problems({ en: 'a', fr: 'a', de: 'a'.repeat(61), es: 'a' }, 'x', 60).length, 1);
  for (const polite of ['Geben Sie', 'Ihr Kanal', 'Ihre App', 'mit Ihrem']) {
    assert.equal(problems({ en: 'a', fr: 'a', de: polite, es: 'a' }, 'x', 60).length, 1, polite);
  }
  assert.deepEqual(
    problems({ en: 'a', fr: 'a', de: 'Siebenschläfer, ihre', es: 'a' }, 'x', 60),
    [],
  );
  const forgotten = structuredClone(manifest);
  delete forgotten.scene_actions[0].fields[0].placeholder.de;
  const found = manifestTexts(forgotten).flatMap(({ path, value, max }) =>
    problems(value, path, max),
  );
  assert.deepEqual(found, [
    'manifest.scene_actions[0].fields[0].placeholder has [en,fr,es], expected exactly [en,fr,de,es]',
  ]);
});
