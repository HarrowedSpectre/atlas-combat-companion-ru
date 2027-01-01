/* Atlas Combat Companion
 * An Obsidian plugin that works ALONGSIDE Atlas VTT without changing its code:
 * it listens to the rolls in Atlas' dice log, lets you click a target, compares
 * against its AC, rolls damage with Atlas' own animated dice and updates HP with
 * the same store actions Atlas uses. Area spells use Atlas' measure templates.
 *
 * IMPORTANT: Atlas has no public API for this. The plugin reads Atlas' internal
 * view store, so an Atlas update can break it. Disabling the plugin leaves Atlas untouched.
 */
'use strict';
const obsidian = require('obsidian');
const { Plugin, Notice, ItemView, Modal, PluginSettingTab, Setting, TFile, Platform, apiVersion } = obsidian;

const OWN_ROLL = 'roll_acc_';
const FEEDBACK_REPOSITORY = 'HarrowedSpectre/atlas-combat-companion-ru';

const DEFAULTS = {
  language: 'auto',        // auto | en | es | ru
  autoAttack: true,
  autoHeal: true,
  critRule: 'double',      // double = roll twice the dice (PHB) · max = normal dice + extra dice at max
  versatileDamage: 'first', // first = formula before '/' (1d8/1d10 → 1d8) · second = after it
  removeTemplate: true,
  logToAtlas: true,
  atlasDice: true,         // roll damage with Atlas' animated dice
  nativeStatblocks: true,  // handle native Atlas statblock rolls also in "both"/"lss" bridge modes
  diceDelay: 1200,         // ms between the dice and the HP change
  targetTimeout: 90,
  explode: true,
  tempHp: {},
};

// ───────────────────────── language ─────────────────────────
let LANG = 'en';
function detectLang(setting) {
  if (setting === 'en' || setting === 'es' || setting === 'ru') return setting;
  let l = '';
  try { l = window.localStorage.getItem('language') || ''; } catch (e) {}
  if (!l) try { l = obsidian.moment?.locale?.() || ''; } catch (e) {}
  if (/^ru/i.test(l)) return 'ru';
  return /^es/i.test(l) ? 'es' : 'en';
}
/** L('english', 'español', 'русский') */
const L = (en, es, ru) => (LANG === 'es' ? es : LANG === 'ru' ? ru : en);

// ───────────────────────── helpers ─────────────────────────
const ABIL = [
  { en: 'strength', es: 'Fuerza', ru: 'Сила', short: 'Str', ab: ['fue', 'str'] },
  { en: 'dexterity', es: 'Destreza', ru: 'Ловкость', short: 'Dex', ab: ['des', 'dex'] },
  { en: 'constitution', es: 'Constitución', ru: 'Телосложение', short: 'Con', ab: ['con'] },
  { en: 'intelligence', es: 'Inteligencia', ru: 'Интеллект', short: 'Int', ab: ['int'] },
  { en: 'wisdom', es: 'Sabiduría', ru: 'Мудрость', short: 'Wis', ab: ['sab', 'wis'] },
  { en: 'charisma', es: 'Carisma', ru: 'Харизма', short: 'Cha', ab: ['car', 'cha'] },
];
const abilName = (i) => (ABIL[i] ? L(ABIL[i].en[0].toUpperCase() + ABIL[i].en.slice(1), ABIL[i].es, ABIL[i].ru) : '');
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9а-яё]+/g, ' ').trim();
const fixMinus = (s) => String(s ?? '').replace(/[−–]/g, '-');
const rnd = (n) => 1 + Math.floor(Math.random() * n);
const sgn = (n) => (n >= 0 ? '+' + n : String(n));
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ───────────────────────── Atlas public API ─────────────────────────
const ATLAS_NEEDS_API = { major: 0, minor: 4 };
const ATLAS_RELEASE_NOTES = [
  { version: "0.3.6", date: "2027-01-01", markdown: "Версия 0.3.6.\n\n- Поддержка @-ссылок статблоков (включая `1d@dex`, `@str.mod`, `@level`): подстановка значений из frontmatter в формулы урона, лечения и AoE.\n- Разбор кубиков из текста статблока через публичный Atlas API `api.dice.rolls` (с regex-фолбэком).\n- Регистрация в окне обновлений Atlas (Update Hub) через `api.companions.signIn`.\n- Обработка событий жизненного цикла Atlas: `atlas-vtt:api-ready` / `atlas-vtt:api-unload`." },
  { version: "0.3.5", date: "2026-12-27", markdown: "Версия 0.3.5.\n\n- Исправлено: после открытия или смены сцены Atlas плагин больше не принимает восстановленный из сцены журнал бросков (`diceLog`) за новые броски и не показывает сразу карточку ожидающей атаки.\n- Записи `diceLog`, загруженные вместе со сценой, теперь считаются исходным состоянием; обрабатываются только броски, сделанные после загрузки сцены." },
  { version: "0.3.4", date: "2026-12-27", markdown: "Версия 0.3.4.\n\n- Добавлена форма обратной связи в настройках: ошибка открывает GitHub Issue с меткой `bug`, запрос на улучшение — с меткой `enhancement`.\n- Сведения об окружении в обращении можно отключать; в них добавлена проверка версии Atlas VTT." },
  { version: "0.3.3", date: "2026-12-25", markdown: "Обновление 0.3.3 для интеграции с LSS → Atlas Bridge: применение типов урона по частям с сопротивлениями/уязвимостями/иммунитетами, временные HP из заклинаний, учёт оплаты заклинаний (ячейки, заряды, ритуалы), совместимость с мостом 0.5.0." },
  { version: "0.3.2", date: "2026-12-23", markdown: "## Atlas Combat Companion (RU) v0.3.2\n\n- Проверка КЗ для пакета «атака + урон» из LSS: при промахе урон не применяется, при неизвестной КЗ выдаётся предупреждение.\n- Поддержка нескольких попаданий из LSS (`hitDamages`, например «Волшебная стрела»): урон применяется последовательно по кликам.\n- Учёт признака `crit` от моста (включая ручной порог критического попадания персонажа).\n- Обновлена русская локализация настройки обработки нативных бросков статблоков." },
  { version: "0.3.1", date: "2026-12-17", markdown: "v0.3.1: rename native statblock setting — drop the 'in both/LSS mode' wording (RU name and description)" },
  { version: "0.3.0", date: "2026-12-16", markdown: "v0.3.0: bridge sync — critical hits and mass healing (up to 6 targets)" },
  { version: "0.2.0", date: "2026-12-16", markdown: "## Изменения в 0.2.0 (интеграция с LSS → Atlas)\n\n### AoE-заклинания из LSS (Огненный шар / Конус холода)\n— `receiveFromBridge` принимает AoE-событие моста (сторож пропускает `evt.aoe` даже в режиме «Только Atlas»).\n— Через `startAoE` мастер рисует область/направление на карте.\n— `resolveAoE`:\n  - **Оба / LSS**: урон берётся из результата LSS (`bridgeDmg`); игроки ждут спасбросок вручную в LSS (`pendingAoESaves` + карточка «ожидание…»), NPC бросают спас автоматически из своего статблока.\n  - **Atlas**: `bridgeSave: false` — CC сам бросает спас и урон нативно.\n\n### Спасброски и урон\n— Новый метод `applyAoESave()` — применяет урон игроку после ручного спасброска из LSS (половинный/полный, с учётом сопротивлений/уязвимостей/иммунитетов).\n— Ручной спас из LSS привязывается к цели по имени токена." },
  { version: "0.1.0", date: "2026-12-15", markdown: "Форк **Hibrid00/atlas-combat-companion** с полной русской локализацией.\n\n## Что добавлено\n- Русский интерфейс (интерфейс следует за языком Obsidian: English / Español / Русский)\n- Русские статблоки: распознаются атаки, урон, лечение, спасброски (СЛ/КС), типы урона\n- Настройки, карточки результатов, кнопки на карте — переведены" },
];

// ───────────────────────── feedback form ─────────────────────────
function getAtlasVersion(app) {
  try {
    const registry = app?.plugins;
    const plugin = registry?.plugins?.['atlas-vtt'];
    const apiVersion = plugin?.api?.atlasVersion;
    if (typeof apiVersion === 'string' && apiVersion.trim()) return apiVersion.trim();
    const version = plugin?.manifest?.version;
    if (typeof version === 'string' && version.trim()) return version.trim();
    const manifestVersion = registry?.manifests?.['atlas-vtt']?.version;
    if (typeof manifestVersion === 'string' && manifestVersion.trim()) return manifestVersion.trim();
  } catch (e) {}
  return null;
}

function feedbackEnvironment(app, manifest) {
  let os = 'Unknown OS';
  try {
    if (Platform.isWin) os = 'Windows';
    else if (Platform.isMacOS) os = 'macOS';
    else if (Platform.isLinux) os = 'Linux';
  } catch (e) {}
  const proc = typeof globalThis !== 'undefined' ? globalThis.process : undefined;
  const version = typeof manifest?.version === 'string' ? manifest.version : '';
  const api = typeof apiVersion === 'string' ? apiVersion : '';
  const electron = proc?.versions?.electron;
  const obsidian = electron ? `${api} (Electron ${electron})` : api;
  const system = proc?.arch ? `${os} ${proc.arch}` : os;
  const lang = typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'unknown';
  const atlas = getAtlasVersion(app) || L('not detected', 'no detectado', 'не обнаружен');
  return [
    `- ${manifest?.name || 'Atlas Combat Companion'}: ${version}`,
    `- Obsidian: ${obsidian}`,
    `- System: ${system}, language ${lang}`,
    `- Atlas VTT: ${atlas}`,
  ].join('\n');
}

/** Текст обращения для GitHub: только содержимое, без служебных заголовков. */
function feedbackReportBody(report) {
  const descTitle = report.type === 'feature'
    ? L('What would you like to improve', 'Qué te gustaría mejorar', 'Что хотелось бы улучшить')
    : L('What happened', 'Qué ocurrió', 'Что произошло');
  const stepsTitle = report.type === 'feature'
    ? L('How it could work', 'Cómo podría funcionar', 'Как это могло бы работать')
    : L('Steps to reproduce', 'Pasos para reproducir', 'Шаги воспроизведения');
  const lines = [`## ${descTitle}`, '', String(report.description ?? '').trim()];
  if (String(report.steps ?? '').trim()) lines.push('', `## ${stepsTitle}`, '', String(report.steps).trim());
  if (String(report.environment ?? '').trim()) {
    lines.push('', `## ${L('Environment', 'Entorno', 'Окружение')}`, '', String(report.environment).trim());
  }
  return `${lines.join('\n').trim()}\n`;
}

function buildFeedbackIssueUrl(report) {
  const url = new URL(`https://github.com/${FEEDBACK_REPOSITORY}/issues/new`);
  url.searchParams.set('title', String(report.title ?? '').trim());
  url.searchParams.set('body', feedbackReportBody(report));
  url.searchParams.set('labels', report.type === 'feature' ? 'enhancement' : 'bug');
  return url.toString();
}

function formatFeedbackForClipboard(report) {
  return `# ${String(report.title ?? '').trim()}\n\n${feedbackReportBody(report)}`;
}

function abilityIndex(word) {
  const w = norm(word);
  return ABIL.findIndex((a) => norm(a.es) === w || a.en === w || norm(a.ru) === w || a.ab.includes(w) || w.startsWith(norm(a.es).slice(0, 4)) || w.startsWith(a.en.slice(0, 4)) || w.startsWith(norm(a.ru).slice(0, 4)));
}

/** "2d6 + 1d4 - 1" → {dice:[{n,s,sign}], mod} */
function parseFormula(str) {
  // Unresolved `@` reference (as in `1d@dex`): its digits are not a modifier. `*` and `/` are not dice sums.
  if (str == null || /[@*/]/.test(String(str))) return null;
  const f = fixMinus(str).replace(/\s+/g, '');
  const dice = []; let mod = 0; let ok = false;
  const re = /([+-]?)(\d*)d(\d+)|([+-]?)(\d+)/gi; let m;
  while ((m = re.exec(f))) {
    ok = true;
    if (m[3]) dice.push({ n: parseInt(m[2] || '1', 10), s: parseInt(m[3], 10), sign: m[1] === '-' ? -1 : 1 });
    else mod += (m[4] === '-' ? -1 : 1) * parseInt(m[5], 10);
  }
  return ok ? { dice, mod } : null;
}
function formulaText(p) {
  if (!p) return '';
  let t = p.dice.map((d, i) => (i === 0 ? (d.sign < 0 ? '-' : '') : d.sign < 0 ? ' - ' : ' + ') + d.n + 'd' + d.s).join('');
  if (p.mod) t += (t ? (p.mod < 0 ? ' - ' : ' + ') : '') + Math.abs(p.mod);
  return t || '0';
}
/** Roll a formula. crit: 'max' (extra dice at max) | 'double' (twice the dice) | null */
function rollFormula(p, crit = null, extraMod = 0) {
  const rolls = []; let sum = 0; let maxExtra = 0;
  for (const d of p.dice) {
    for (let i = 0; i < d.n; i++) { const v = rnd(d.s); rolls.push({ die: 'd' + d.s, value: v, max: d.s }); sum += d.sign * v; }
    if (crit === 'double') for (let i = 0; i < d.n; i++) { const v = rnd(d.s); rolls.push({ die: 'd' + d.s, value: v, max: d.s }); sum += d.sign * v; }
    if (crit === 'max') { maxExtra += d.sign * d.n * d.s; for (let i = 0; i < d.n; i++) rolls.push({ die: 'd' + d.s, value: d.s, max: d.s, extra: true }); }
  }
  const mod = p.mod + extraMod;
  const total = Math.max(0, sum + maxExtra + mod);
  return { rolls, sum, maxExtra, mod, total };
}
function rollText(r) {
  const normal = r.atlasValues ? r.atlasValues.join(', ') : r.rolls.filter((x) => !x.extra).map((x) => x.value).join(', ');
  let t = `[${normal}]`;
  if (r.maxExtra) t += ` + ${r.maxExtra} (${L('max', 'máx.', 'макс.')})`;
  if (r.mod) t += ` ${r.mod < 0 ? '−' : '+'} ${Math.abs(r.mod)}`;
  return t;
}

// ── damage types (Spanish, English and Russian statblocks) ──
const DAMAGE_TYPES = {
  acido: 'acid', contundente: 'bludgeoning', cortante: 'slashing', frio: 'cold', fuego: 'fire', fuerza: 'force',
  necrotico: 'necrotic', perforante: 'piercing', psiquico: 'psychic', radiante: 'radiant', relampago: 'lightning',
  rayo: 'lightning', electrico: 'lightning', trueno: 'thunder', veneno: 'poison',
  acid: 'acid', bludgeoning: 'bludgeoning', slashing: 'slashing', cold: 'cold', fire: 'fire', force: 'force',
  necrotic: 'necrotic', piercing: 'piercing', psychic: 'psychic', radiant: 'radiant', lightning: 'lightning', thunder: 'thunder', poison: 'poison',
  // Russian (matched after NFD/norm keeps Cyrillic)
  кислота: 'acid', кислотн: 'acid', кислот: 'acid',
  дробящ: 'bludgeoning',
  рубящ: 'slashing',
  холод: 'cold', холода: 'cold', холоду: 'cold',
  огонь: 'fire', огнен: 'fire', огн: 'fire', пламен: 'fire',
  сила: 'force', силов: 'force', сильного: 'force',
  некротич: 'necrotic', некрот: 'necrotic',
  колющ: 'piercing', пробив: 'piercing',
  психическ: 'psychic', психич: 'psychic',
  излуч: 'radiant', лучезар: 'radiant', священ: 'radiant',
  молния: 'lightning', молни: 'lightning', электрич: 'lightning',
  гром: 'thunder', звуков: 'thunder',
  яд: 'poison', яда: 'poison', отравляющ: 'poison', отравл: 'poison',
};
const TYPE_ES = { acid: 'ácido', bludgeoning: 'contundente', slashing: 'cortante', cold: 'frío', fire: 'fuego', force: 'fuerza', necrotic: 'necrótico', piercing: 'perforante', psychic: 'psíquico', radiant: 'radiante', lightning: 'relámpago', thunder: 'trueno', poison: 'veneno' };
const TYPE_RU = { acid: 'кислота', bludgeoning: 'дробящий', slashing: 'рубящий', cold: 'холод', fire: 'огонь', force: 'сила', necrotic: 'некротический', piercing: 'колющий', psychic: 'психический', radiant: 'излучение', lightning: 'молния', thunder: 'гром', poison: 'яд' };
const typeLabel = (t) => (t ? L(t, TYPE_ES[t] ?? t, TYPE_RU[t] ?? t) : '');
function damageTypeIn(text) {
  if (!text) return null;
  const words = norm(text).split(' ').filter(Boolean);
  for (const w of words) if (DAMAGE_TYPES[w]) return DAMAGE_TYPES[w];
  for (const w of words) {
    for (const k of Object.keys(DAMAGE_TYPES)) {
      if (k.length >= 4 && (w.startsWith(k) || k.startsWith(w))) return DAMAGE_TYPES[k];
    }
  }
  return null;
}
const DMG_START = /\bhit\s*:|impacto|da[ñn]o|урон|Урон|попадание|Попадание|наносит|Наносит|damage/i;
const DMG_SPLIT = /\bm[aá]s\b|\bplus\b|(?:^|[^а-я])и(?:$|[^а-я])|а\s+так\s+же|(?:^|[^а-я])плюс(?:$|[^а-я])/i;
const FORMULA_RE = /\d+d\d+(?:\s*[+-]\s*\d+d\d+)*(?:\s*[+-]\s*\d+(?!d))?/i;
const FORMULA_SRC = String.raw`\d+d\d+(?:\s*[+-]\s*\d+d\d+)*(?:\s*[+-]\s*\d+(?!d))?`;
/**
 * Damage parts of an action: [{f, fAlt?, type}] (e.g. "Hit: 7 (1d8 + 3) slashing damage plus 3 (1d6) fire damage").
 * `fm` resolves `@` references (like Atlas' own card does). `formulasOf(text)` may supply the formulas from Atlas'
 * text parser; without it (or when it finds none) the local regex reads them. A `1d8/1d10` pair becomes f + fAlt.
 */
function damagePartsFromDesc(desc, fm = null, formulasOf = null) {
  const d = fixMinus(resolveRefs(desc, fm));
  const i = d.search(DMG_START);
  if (i < 0) return [];
  const part = d.slice(i).split(/\.\s/)[0];
  const out = [];
  for (const p of part.split(DMG_SPLIT)) {
    let list = null;
    if (typeof formulasOf === 'function') {
      try { list = formulasOf(p); } catch (e) { list = null; }
    }
    if (!list || !list.length) {
      const pair = p.match(new RegExp(`(${FORMULA_SRC})\\s*\\/\\s*(${FORMULA_SRC})`, 'i'));
      if (pair) list = [{ formula: pair[1], text: pair[1] }, { formula: pair[2], text: pair[2] }];
      else { const m = p.match(FORMULA_RE); list = m ? [{ formula: m[0], text: m[0] }] : []; }
    }
    const usable = list
      .map((x) => ({ formula: String(x?.formula ?? ''), text: String(x?.text ?? '') }))
      .filter((x) => x.formula && !/@/.test(x.formula) && /\d*d\d+/i.test(x.formula));
    if (!usable.length) continue;
    let f = parseFormula(usable[0].formula);
    if (!f) continue;
    const fAlt = usable[1] ? parseFormula(usable[1].formula) : null;
    // "1d8/1d10 + 3": the modifier written after the pair belongs to both grips.
    if (fAlt && f.mod === 0 && fAlt.mod !== 0 && !/[+-]\s*\d+\s*$/.test(usable[0].formula)) f = { dice: f.dice, mod: fAlt.mod };
    const span = usable[0].text || usable[0].formula;
    const at = p.indexOf(span);
    const after = (at >= 0 ? p.slice(at + span.length) : p).split(/[,;]/)[0].replace(/^\s*\)/, '');
    out.push({ f, ...(fAlt ? { fAlt } : {}), type: damageTypeIn(after) ?? damageTypeIn(p) });
  }
  return out;
}
function typeList(v) {
  if (!v) return [];
  const s = Array.isArray(v) ? v.join(', ') : String(v);
  return [...new Set(norm(s).split(' ').map((w) => DAMAGE_TYPES[w]).filter(Boolean))];
}
/** How a damage type affects a statblock → {mult, note} */
function damageMultiplier(fm, type) {
  if (!fm || !type) return { mult: 1, note: '' };
  if (typeList(fm.damage_immunities).includes(type)) return { mult: 0, note: L(`immune to ${type}`, `inmune a ${typeLabel(type)}`, `неуязвим к ${typeLabel(type)}`) };
  const res = typeList(fm.damage_resistances).includes(type);
  const vul = typeList(fm.damage_vulnerabilities).includes(type);
  if (res && vul) return { mult: 1, note: '' };
  if (res) return { mult: 0.5, note: L(`resists ${type}`, `resiste ${typeLabel(type)}`, `сопротивление ${typeLabel(type)}`) };
  if (vul) return { mult: 2, note: L(`vulnerable to ${type}`, `vulnerable a ${typeLabel(type)}`, `уязвим к ${typeLabel(type)}`) };
  return { mult: 1, note: '' };
}
function applyMult(amount, m) { return m.mult === 0.5 ? Math.floor(amount / 2) : amount * m.mult; }
/** Apply LSS damage parts ({total, formula, type}) to a statblock with resistances/immunities/vulnerabilities. */
function applyDamageParts(fm, parts) {
  if (!Array.isArray(parts) || parts.length === 0) return null;
  let total = 0; const bits = [];
  for (const part of parts) {
    const n = Number(part && part.total);
    if (!Number.isFinite(n)) continue;
    const base = Math.max(0, Math.trunc(n));
    const rawType = part && part.type ? String(part.type).trim() : '';
    const type = rawType ? (damageTypeIn(rawType) ?? DAMAGE_TYPES[norm(rawType)] ?? rawType) : null;
    const m = damageMultiplier(fm, type);
    const got = applyMult(base, m);
    total += got;
    const f = part && part.formula ? `${esc(String(part.formula))} = ` : '';
    bits.push(`${f}${base}${type ? ' ' + esc(typeLabel(type)) : ''}${m.note ? ` → <b>${got}</b> (${m.note})` : ''}`);
  }
  if (!bits.length) return null;
  return { total, detail: bits.join(' + ') + (bits.length > 1 ? ` = <b>${total}</b>` : '') };
}

const HEAL_VERB = /(recupera|cura|sana|restablece|recobra|regenera|regains?|heals?|restores?|лечение?|исцеление?|восстанавл[а-яёА-ЯЁ]+|лечит[а-яёА-ЯЁ]*|исцеля[а-яёА-ЯЁ]*|восполня[а-яёА-ЯЁ]*|регенериру[а-яёА-ЯЁ]*|обновля[а-яёА-ЯЁ]*|возвраща[а-яёА-ЯЁ]*)/i;
const HP_WORD = /(\bPG\b|puntos de golpe|\bHP\b|hit points|(?:^|[^а-яa-z])оз(?:$|[^а-яa-z])|очк[а-яёА-ЯЁ]*\s+здоров[а-яёА-ЯЁ]*|хит[а-яёА-ЯЁ]*|здоров[а-яёА-ЯЁ]*)/i;
function healFromText(text, fm = null) {
  const t = fixMinus(resolveRefs(text, fm));
  for (const s of t.split(/(?<=[.;])\s+|\s\/\s/)) {
    if (!HEAL_VERB.test(s) || !HP_WORD.test(s)) continue;
    const m = s.match(/\d+d\d+(?:\s*[+-]\s*\d+(?!d))?/i);
    if (!m) continue;
    const f = parseFormula(m[0]);
    if (f) return f;
  }
  return null;
}
function isSelfHeal(desc) {
  return !/(una criatura|un aliado|objetivo|tocas|toca a|que veas|a otra|a quien|a creature|an ally|target|you touch|you can see|another|существа|существо|союзник|цель|другого|другому|прикосн|дотрагиваешься|видишь|другое)/i.test(desc);
}
const isAttack = (text) => /ataque|атака|атаки|attack/i.test(text);

// ───────────────────────── statblocks ─────────────────────────
const ABILITY_LISTS = ['actions', 'bonus_actions', 'reactions', 'traits', 'legendary_actions', 'mythic_actions', 'lair_actions', 'spells'];

function fmOf(app, path) {
  if (!path) return null;
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) return null;
  return app.metadataCache.getFileCache(f)?.frontmatter ?? null;
}
function findAbility(fm, name) {
  if (!fm || !name) return null;
  const n = norm(name);
  for (const k of ABILITY_LISTS) {
    const arr = fm[k];
    if (!Array.isArray(arr)) continue;
    for (const a of arr) if (a && typeof a === 'object' && norm(a.name) === n) return a;
  }
  for (const k of ABILITY_LISTS) {
    const arr = fm[k];
    if (!Array.isArray(arr)) continue;
    for (const a of arr) if (a && typeof a === 'object' && a.name && (norm(a.name).startsWith(n) || n.startsWith(norm(a.name)))) return a;
  }
  return null;
}
// ───────────────────────── @ references and statblock numbers ─────────────────────────
function abilityIndexOf(key) {
  const k = norm(key);
  if (!k) return -1;
  return ABIL.findIndex((a) => norm(a.en) === k || norm(a.es) === k || norm(a.ru) === k || a.ab.includes(k));
}
/** Arithmetic only: numbers, + - * / and parentheses; null for anything else (dice, unresolved references). */
function evalArithmetic(value) {
  const s = fixMinus(value).replace(/\s+/g, '');
  if (!s || !/^[0-9+\-*/().]+$/.test(s)) return null;
  let i = 0;
  const fail = () => { throw new Error('bad arithmetic'); };
  const number = () => {
    const m = /^\d+(?:\.\d+)?/.exec(s.slice(i));
    if (!m) fail();
    i += m[0].length;
    return Number(m[0]);
  };
  const factor = () => {
    if (s[i] === '+') { i++; return factor(); }
    if (s[i] === '-') { i++; return -factor(); }
    if (s[i] === '(') { i++; const v = expr(); if (s[i] !== ')') fail(); i++; return v; }
    return number();
  };
  const term = () => {
    let v = factor();
    while (s[i] === '*' || s[i] === '/') { const op = s[i++]; const r = factor(); v = op === '*' ? v * r : v / r; }
    return v;
  };
  function expr() {
    let v = term();
    while (s[i] === '+' || s[i] === '-') { const op = s[i++]; const r = term(); v = op === '+' ? v + r : v - r; }
    return v;
  }
  try { const v = expr(); return i === s.length && Number.isFinite(v) ? v : null; } catch (e) { return null; }
}
function resolveNumber(value, fm, depth = 0) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || depth > 4 || !value.trim()) return null;
  const n = evalArithmetic(resolveRefs(value, fm, depth));
  return Number.isFinite(n) ? n : null;
}
function statScore(fm, idx, depth = 0) {
  if (!fm || idx < 0 || idx >= ABIL.length) return null;
  const read = (v) => resolveNumber(v, fm, depth + 1);
  const stats = fm.stats;
  if (Array.isArray(stats) && stats[idx] !== undefined) {
    const n = read(stats[idx]);
    if (Number.isFinite(n)) return n;
  }
  if (stats && typeof stats === 'object') {
    for (const [k, v] of Object.entries(stats)) if (abilityIndexOf(k) === idx) { const n = read(v); if (Number.isFinite(n)) return n; }
  }
  for (const [k, v] of Object.entries(fm)) {
    if (['stats', 'saves', 'save', 'modifiers'].includes(k) || typeof v === 'object') continue;
    if (abilityIndexOf(k) === idx) { const n = read(v); if (Number.isFinite(n)) return n; }
  }
  return null;
}
function abilityModifier(fm, idx, depth = 0) {
  if (!fm || idx < 0) return null;
  if (fm.modifiers && typeof fm.modifiers === 'object') {
    for (const [k, v] of Object.entries(fm.modifiers)) if (abilityIndexOf(k) === idx) { const n = resolveNumber(v, fm, depth + 1); if (Number.isFinite(n)) return Math.trunc(n); }
  }
  const score = statScore(fm, idx, depth + 1);
  return Number.isFinite(score) ? Math.floor((score - 10) / 2) : null;
}
function proficiencyBonus(fm, depth = 0) {
  if (!fm) return null;
  for (const key of ['proficiency_bonus', 'proficiency', 'prof', 'pb', 'prof_bonus']) {
    if (fm[key] !== undefined) { const n = resolveNumber(fm[key], fm, depth + 1); if (Number.isFinite(n)) return Math.trunc(n); }
  }
  const level = resolveNumber(fm.level, fm, depth + 1);
  if (Number.isFinite(level)) return 2 + Math.floor((level - 1) / 4);
  const m = String(fm.challenge ?? fm.cr ?? '').match(/(?:БМ|prof(?:iciency)?(?:\s+bonus)?)\s*\+?\s*(-?\d+)/i);
  if (m) { const n = parseInt(m[1], 10); if (Number.isFinite(n)) return n; }
  return null;
}
function refValue(path, fm, depth = 0) {
  if (!fm || !path || depth > 4) return null;
  const parts = String(path).split('.').filter(Boolean);
  if (!parts.length) return null;
  const head = parts[0];
  const rest = parts.slice(1).map((x) => norm(x));
  const ab = abilityIndexOf(head);
  if (ab >= 0) {
    const suffix = rest[0] ?? '';
    if (!suffix || suffix === 'score' || suffix === 'value') return statScore(fm, ab, depth + 1);
    if (suffix === 'mod' || suffix === 'modifier' || suffix === 'modificator' || suffix === 'bonus') return abilityModifier(fm, ab, depth + 1);
    if (suffix === 'save' || suffix === 'saving' || suffix === 'saving_throw' || suffix === 'savingthrow') return saveBonus(fm, ab, depth + 1);
    return null;
  }
  const low = norm(head);
  if (low === 'stats' || low === 'stat') {
    const key = rest[0];
    if (key === undefined) return null;
    const idx = /^\d+$/.test(key) ? parseInt(key, 10) : abilityIndexOf(key);
    return idx >= 0 ? statScore(fm, idx, depth + 1) : null;
  }
  if (low === 'saves' || low === 'save') {
    const idx = rest[0] ? abilityIndexOf(rest[0]) : -1;
    return idx >= 0 ? saveBonus(fm, idx, depth + 1) : null;
  }
  if (low === 'modifiers' || low === 'modifier') {
    const idx = rest[0] ? abilityIndexOf(rest[0]) : -1;
    return idx >= 0 ? abilityModifier(fm, idx, depth + 1) : null;
  }
  if (low === 'prof' || low === 'proficiency' || low === 'pb' || low === 'profbonus' || low === 'proficiencybonus') return proficiencyBonus(fm, depth + 1);
  if (parts.length > 1) return null;
  let raw = fm[head];
  if (raw === undefined) raw = fm[head.replace(/-/g, '_')];
  if (raw === undefined) {
    const k = Object.keys(fm).find((x) => norm(x) === low);
    if (k !== undefined) raw = fm[k];
  }
  if (raw === undefined || raw === null || typeof raw === 'object') return null;
  const n = resolveNumber(raw, fm, depth + 1);
  return Number.isFinite(n) ? n : null;
}
/** Replaces `@` references (`1d@dex`, `10 + @dex.mod`) with their numbers; unknown ones stay as written. */
function resolveRefs(text, fm, depth = 0) {
  const s = String(text ?? '');
  if (!fm || depth > 4 || s.indexOf('@') < 0) return s;
  let out = '', i = 0;
  const re = /@([\p{L}_][\p{L}\p{N}_-]*(?:\.[\p{L}\p{N}_-]+)*)/gu;
  let m;
  while ((m = re.exec(s))) {
    const at = m.index;
    const before = at > 0 ? s[at - 1] : '';
    const isRef = at === 0 || !/[\p{L}\p{N}]/u.test(before) || /[dD]/.test(before);
    if (!isRef) continue;
    const value = refValue(m[1], fm, depth + 1);
    if (!Number.isFinite(value)) continue;
    out += s.slice(i, at);
    if (value < 0) {
      const sign = /([+-])([ \t]*)$/.exec(out);
      if (sign) out = out.slice(0, sign.index) + (sign[1] === '+' ? '-' : '+') + sign[2] + String(Math.abs(value));
      else out += `(${value})`;
    } else out += String(value);
    i = at + m[0].length;
  }
  return out + s.slice(i);
}
function acOf(fm) {
  const v = resolveNumber(fm?.ac ?? fm?.armor_class, fm);
  return Number.isFinite(v) ? Math.floor(v) : null;
}
function saveBonus(fm, idx, depth = 0) {
  if (!fm || idx < 0) return 0;
  const a = ABIL[idx];
  const read = (v) => { const n = resolveNumber(v, fm, depth + 1); return Number.isFinite(n) ? n : null; };
  let r = null;
  if (Array.isArray(fm.saves)) for (const o of fm.saves) { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) if (abilityIndexOf(k) === idx) { const n = read(v); if (n !== null) r = n; } }
  else if (fm.saves && typeof fm.saves === 'object') for (const [k, v] of Object.entries(fm.saves)) if (abilityIndexOf(k) === idx) { const n = read(v); if (n !== null) r = n; }
  if (r === null && typeof fm.save === 'string') {
    const keys = [norm(a.en), norm(a.es), norm(a.ru), ...a.ab];
    for (const seg of fm.save.split(/[;,]/)) {
      const words = norm(seg).split(' ').filter(Boolean);
      if (!words.some((w) => keys.some((k) => k && (w === k || w.startsWith(k))))) continue;
      const m = fixMinus(seg).match(/-?\d+/);
      if (m) { const n = parseInt(m[0], 10); if (Number.isFinite(n)) { r = n; break; } }
    }
  }
  if (r === null && fm.modifiers && typeof fm.modifiers === 'object') for (const [k, v] of Object.entries(fm.modifiers)) if (abilityIndexOf(k) === idx) { const n = read(v); if (n !== null) r = n; }
  if (r === null) r = abilityModifier(fm, idx, depth + 1);
  return Number.isFinite(r) ? r : 0;
}

/** Reads an area of effect from an action's description (Spanish, English or Russian). */
function aoeFromAbility(a, fm = null) {
  const desc = fixMinus(resolveRefs(a?.desc ?? '', fm));
  if (!/salvaci|saving throw|\bsave\b|спасброс|спасброска|спасброску|Слспасброс|спасброском/i.test(desc)) return null;
  let shape = null, size = null, m;
  if ((m = desc.match(/(\d+)\s*pies de radio/i)) || (m = desc.match(/(\d+)[- ]f(?:oo|ee)t[- ]radius/i)) || (m = desc.match(/(\d+)\s*фут(?:ов|а|ах)?\s+(?:в\s+радиусе|радиусом|в\s+диаметре)/i)) || (m = desc.match(/(?:в\s+радиусе|радиусом)\s+(\d+)\s*фут/i))) { shape = 'circle'; size = +m[1]; }
  else if ((m = desc.match(/cono de (\d+)\s*pies/i)) || (m = desc.match(/(\d+)[- ]f(?:oo|ee)t cone/i)) || (m = desc.match(/кон(?:ус|усом)?\s+(?:из\s+)?(\d+)\s*фут/i))) { shape = 'cone'; size = +m[1]; }
  else if ((m = desc.match(/(?:cubo|cuadrado) de (\d+)\s*pies/i)) || (m = desc.match(/(\d+)[- ]f(?:oo|ee)t (?:cube|square)/i)) || (m = desc.match(/(?:куб|квадрат)(?:ом)?\s+(?:со\s+стороной\s+)?(\d+)\s*фут/i))) { shape = 'square'; size = +m[1]; }
  else if ((m = desc.match(/l[ií]nea de (\d+)\s*pies/i)) || (m = desc.match(/(\d+)[- ]f(?:oo|ee)t[- ](?:long )?line/i)) || (m = desc.match(/лини[яей]\s+(?:в\s+)?(\d+)\s*фут/i))) { shape = 'line'; size = +m[1]; }
  else if ((m = desc.match(/a (\d+)\s*pies (?:de ti|de él|de ella|alrededor)/i)) || (m = desc.match(/within (\d+) f(?:oo|ee)t of (?:you|it|him|her)/i)) || (m = desc.match(/(?:в\s+пределах|вокруг)\s+(\d+)\s*фут/i))) { shape = 'circle'; size = +m[1]; }
  if (!shape) return null;
  let save = -1, dc = null, sv;
  const ABIL_WORD = '([A-Za-zÀ-ÿА-Яа-яЁё]+)';
  if ((sv = desc.match(new RegExp(`salvaci[oó]n de ${ABIL_WORD}[^.]*?CD (\\d+)`, 'i')))) { save = abilityIndex(sv[1]); dc = +sv[2]; }
  else if ((sv = desc.match(new RegExp(`CD (\\d+)[^.]*?salvaci[oó]n de ${ABIL_WORD}`, 'i')))) { dc = +sv[1]; save = abilityIndex(sv[2]); }
  else if ((sv = desc.match(new RegExp(`DC (\\d+) ${ABIL_WORD} saving throw`, 'i')))) { dc = +sv[1]; save = abilityIndex(sv[2]); }
  else if ((sv = desc.match(new RegExp(`${ABIL_WORD} Saving Throw:\\s*DC (\\d+)`, 'i')))) { save = abilityIndex(sv[1]); dc = +sv[2]; }
  else if ((sv = desc.match(new RegExp(`спасбросок\\s+${ABIL_WORD}[^.]*?(?:СЛ|КС|сложность)\\s+(\\d+)`, 'i')))) { save = abilityIndex(sv[1]); dc = +sv[2]; }
  else if ((sv = desc.match(new RegExp(`(?:СЛ|КС|сложность)\\s+(\\d+)[^.]*спасбросок\\s+${ABIL_WORD}`, 'i')))) { dc = +sv[1]; save = abilityIndex(sv[2]); }
  else if ((sv = desc.match(new RegExp(`(?:СЛ|КС)\\s+(\\d+)\\s+${ABIL_WORD}`, 'i')))) { dc = +sv[1]; save = abilityIndex(sv[2]); }
  const dm = desc.match(/\d+d\d+(?:\s*[+-]\s*\d+(?!d))?/);
  const eff = desc.match(/(Incapacitad\w|Derribad\w|Asustad\w|Hechizad\w|Envenenad\w|Cegad\w|Aturdid\w|Inconsciente|Paralizad\w|Apresad\w|Incapacitated|Prone|Frightened|Charmed|Poisoned|Blinded|Stunned|Unconscious|Paralyzed|Restrained|Недееспособн|Сбит с ног|Повержен|Испуган|Очарован|Отравлен|Ослеплен|Ошеломлен|Без сознания|Парализован|Скован|Опутан)/);
  return { name: a.name, shape, size, save, dc, damage: dm ? dm[0] : '', type: dm ? (damageTypeIn(desc.slice(desc.indexOf(dm[0]))) ?? '') : '', half: /mitad|half as much|половину|половина/i.test(desc), effect: eff ? eff[1] : '' };
}

// ───────────────────────── the plugin ─────────────────────────
module.exports = class AtlasCombatCompanion extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    if (this.settings.critRule === 'casa') this.settings.critRule = 'max';
    if (this.settings.critRule === 'doble') this.settings.critRule = 'double';
    LANG = detectLang(this.settings.language);
    this.views = new Map();      // Atlas view → {unsub, overlay, seen}
    this.pending = null;          // action waiting for a click on the map
    this.cards = [];
    this.lssMode = 'both';        // режим интеграции с мостом LSS: 'both'|'lss'|'atlas'
    this._bridgeTarget = null;        // цель, выбранная для атаки из моста (ждём урон LSS)
    this.apiMenuRemovers = [];        // строки меню токена, добавленные через API Atlas
    this.atlasApi = this.atlasApiNow();
    this.overlay = null;              // панель над активным Atlas view (host API или fallback)
    this.hostView = null;
    this.hostGone = null;
    this.hostPending = false;
    this.sheetIndex = null;

    this.addSettingTab(new AccSettings(this.app, this));
    this.addCommand({ id: 'area-of-effect', name: L('Area of effect (spell with a save)…', 'Área de efecto (conjuro con salvación)…', 'Область эффекта (заклинание со спасброском)…'), callback: () => this.openAoE() });
    this.addCommand({ id: 'cancel', name: L('Cancel pending action', 'Cancelar acción pendiente', 'Отменить ожидающее действие'), callback: () => this.cancelPending(L('Cancelled.', 'Cancelado.', 'Отменено.')) });
    this.addCommand({ id: 'damage-heal', name: L('Damage or heal the selected tokens…', 'Dañar o curar los tokens seleccionados…', 'Нанести урон или вылечить выбранные токены…'), callback: () => this.openAdjust() });

    this.app.workspace.onLayoutReady(() => this.scanViews());
    this.registerEvent(this.app.workspace.on('layout-change', () => this.scanViews()));
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.scanViews()));
    this.registerEvent(this.app.workspace.on('atlas-vtt:api-ready', (api) => { this.bindAtlasApi(api ?? this.atlasApiNow()); this.scanViews(); }));
    this.registerEvent(this.app.workspace.on('atlas-vtt:api-unload', () => { this.unbindAtlasMenu(); this.atlasApi = null; this.releaseHostOverlay(); this.scanViews(); }));
    this.bindAtlasApi(this.atlasApi);
    this.registerInterval(window.setInterval(() => this.scanViews(), 3000));
    const loop = () => { if (this.unloaded) return; try { this.drawTempBars(); } catch (e) {} this.barRaf = requestAnimationFrame(loop); };
    this.barRaf = requestAnimationFrame(loop);
    this.registerDomEvent(document, 'keydown', (e) => { if (e.key === 'Escape' && this.pending) this.cancelPending(L('Cancelled.', 'Cancelado.', 'Отменено.')); });

    // "Cast on the map" buttons next to area spells in Atlas' statblock view (DOM only, removed on unload).
    this.sbTimer = null;
    this.sbObserver = new MutationObserver((muts) => {
      const ours = (n) => n.nodeType === 1 && n.classList?.contains('acc-sb');
      if (muts.every((m) => [...m.addedNodes, ...m.removedNodes].every(ours))) return;
      this.scheduleSheet();
    });
    this.app.workspace.onLayoutReady(() => { this.sbObserver.observe(document.body, { childList: true, subtree: true }); this.scheduleSheet(); });
    this.registerEvent(this.app.metadataCache.on('changed', () => { this.sheetIndex = null; this.scheduleSheet(); }));
  }

  onunload() {
    this.sbObserver?.disconnect();
    if (this.sbTimer) clearTimeout(this.sbTimer);
    document.querySelectorAll('.acc-sb').forEach((n) => n.remove());
    this.cancelPending(null);
    this.unloaded = true; if (this.barRaf) cancelAnimationFrame(this.barRaf);
    this.unbindAtlasMenu();
    this.releaseHostOverlay();
    for (const [, rec] of this.views) { try { rec.unsub(); } catch (e) {} rec.overlay?.remove(); rec.bars?.remove(); }
    this.views.clear();
  }

  async saveSettings() { await this.saveData(this.settings); }

  // ───── Atlas views ─────
  atlasViews() {
    const out = [];
    this.app.workspace.iterateAllLeaves((l) => {
      const v = l.view;
      if (v?.getViewType?.() === 'atlas-vtt' && typeof v.store?.getState === 'function' && typeof v.store?.subscribe === 'function') {
        const st = v.store.getState();
        if (!st.isPlayerView) out.push(v);
      }
    });
    return out;
  }
  activeAtlasView() {
    const a = this.app.workspace.getActiveViewOfType(ItemView);
    if (a && this.views.has(a)) return a;
    const vs = this.atlasViews();
    return vs.find((v) => v.leaf === this.app.workspace.getMostRecentLeaf?.()) ?? vs[0] ?? null;
  }
  // ───── Atlas plugin API (0.25+) ─────
  atlasApiNow() {
    try { return this.app?.plugins?.plugins?.['atlas-vtt']?.api ?? null; } catch (e) { return null; }
  }
  useHostOverlay() {
    const api = this.atlasApi ?? this.atlasApiNow();
    return typeof api?.views?.overlayHost === 'function';
  }
  activeAtlasLeafView() {
    const a = this.app.workspace.getActiveViewOfType(ItemView);
    return a && this.views.has(a) ? a : null;
  }
  bindAtlasApi(api) {
    this.unbindAtlasMenu();
    this.atlasApi = api && typeof api === 'object' ? api : null;
    const comp = this.atlasApi?.companions;
    if (comp && typeof comp.signIn === 'function') {
      try {
        const rm = comp.signIn({
          id: this.manifest?.id ?? 'atlas-combat-companion',
          repository: FEEDBACK_REPOSITORY,
          needsApi: ATLAS_NEEDS_API,
          notes: ATLAS_RELEASE_NOTES,
        });
        if (typeof rm === 'function') this.apiMenuRemovers.push(rm);
      } catch (e) { console.warn('[Atlas Combat Companion] companions.signIn', e); }
    }
    const add = this.atlasApi?.tokens?.addMenuItem;
    if (typeof add !== 'function') return;
    const items = [
      { title: L('± HP…', '± PG…', '± ОЗ…'), icon: 'heart-pulse', onClick: (token, tokens) => this.menuAdjust(tokens && tokens.length ? tokens : token ? [token] : []) },
      { title: L('Area of effect…', 'Área de efecto…', 'Область эффекта…'), icon: 'flame', onClick: (token, tokens) => this.menuAoE(tokens && tokens.length ? tokens : token ? [token] : []) },
    ];
    for (const item of items) {
      try { const rm = add(item); if (typeof rm === 'function') this.apiMenuRemovers.push(rm); } catch (e) { console.warn('[Atlas Combat Companion] token menu', e); }
    }
  }
  unbindAtlasMenu() {
    for (const rm of this.apiMenuRemovers ?? []) { try { rm(); } catch (e) {} }
    this.apiMenuRemovers = [];
  }
  /** Formulas of `text` as Atlas' own statblock text parser reads them (API 0.5+), or null. */
  apiFormulas(text) {
    const api = this.atlasApi ?? this.atlasApiNow();
    const rolls = api?.dice?.rolls;
    if (typeof rolls !== 'function') return null;
    try {
      const pieces = rolls(String(text ?? ''));
      const out = [];
      for (const piece of pieces ?? []) {
        const formula = piece && typeof piece.formula === 'string' ? piece.formula : '';
        if (formula) out.push({ formula, text: String(piece.text ?? '') });
      }
      return out.length ? out : null;
    } catch (e) { return null; }
  }
  menuNotice() { new Notice(L('Atlas Combat Companion: open an Atlas scene.', 'Atlas Combat Companion: abre una escena de Atlas.', 'Atlas Combat Companion: откройте сцену Atlas.')); }
  menuAdjust(tokens) {
    const view = this.activeAtlasView();
    if (!view) { this.menuNotice(); return; }
    const st = view.store.getState();
    const ids = (tokens ?? []).map((t) => t?.id).filter((id) => id && st.objects?.tokens?.[id]);
    if (ids.length) { try { st.setSelection(ids); } catch (e) {} }
    this.openAdjust(view, ids.length ? ids : null);
  }
  menuAoE(tokens) {
    const view = this.activeAtlasView();
    if (!view) { this.menuNotice(); return; }
    const st = view.store.getState();
    const ids = (tokens ?? []).map((t) => t?.id).filter((id) => id && st.objects?.tokens?.[id]);
    if (ids.length) { try { st.setSelection([ids[0]]); } catch (e) {} }
    this.openAoE(view);
  }
  releaseHostOverlay() {
    try { this.hostGone?.(); } catch (e) {}
    this.hostGone = null;
    try { this.overlay?.remove(); } catch (e) {}
    this.overlay = null;
    this.hostView = null;
  }
  /** Puts the panel into `views.overlayHost` of the active Atlas tab (keeps it there on tab switches). */
  ensureHostOverlay() {
    if (!this.useHostOverlay()) return;
    const view = this.activeAtlasLeafView();
    if (!view) return;
    if (this.hostView === view && this.overlay?.isConnected) return;
    if (this.hostPending) return;
    const api = this.atlasApi ?? this.atlasApiNow();
    if (typeof api?.views?.overlayHost !== 'function') return;
    this.hostPending = true;
    Promise.resolve()
      .then(() => api.views.overlayHost())
      .then((host) => {
        if (!host?.el) return;
        if (this.activeAtlasLeafView() !== view || !this.views.has(view)) { setTimeout(() => this.scanViews(), 0); return; }
        const overlay = this.overlay && this.overlay.isConnected ? this.overlay : this.buildOverlay(null);
        for (const [, rec] of this.views) if (rec.overlay) { rec.overlay.remove(); rec.overlay = null; }
        try { this.hostGone?.(); } catch (e) {}
        this.overlay = overlay;
        this.hostView = view;
        host.el.appendChild(overlay);
        this.hostGone = typeof host.onGone === 'function' ? host.onGone(() => {
          if (this.overlay === overlay) { this.overlay = null; this.hostView = null; this.hostGone = null; }
        }) : null;
        this.renderOverlays();
      })
      .catch((e) => { console.warn('[Atlas Combat Companion] overlayHost', e); })
      .finally(() => { this.hostPending = false; });
  }
  scanViews() {
    const live = new Set(this.atlasViews());
    for (const [v, rec] of this.views) if (!live.has(v)) {
      try { rec.unsub(); } catch (e) {}
      rec.overlay?.remove(); rec.bars?.remove();
      if (this.hostView === v) this.releaseHostOverlay();
      this.views.delete(v);
    }
    for (const v of live) if (!this.views.has(v)) this.attach(v);
    if (this.useHostOverlay()) {
      for (const [v, rec] of this.views) if (rec.overlay) { rec.overlay.remove(); rec.overlay = null; }
      this.ensureHostOverlay();
    } else {
      if (this.hostView || this.overlay) this.releaseHostOverlay();
      for (const [v, rec] of this.views) {
        if (!rec.overlay) rec.overlay = this.buildOverlay(v);
        else if (!rec.overlay.isConnected) v.containerEl.appendChild(rec.overlay);
      }
      this.renderOverlays();
    }
    for (const [v, rec] of this.views) if (rec.overlay && !rec.overlay.isConnected) v.containerEl.appendChild(rec.overlay);
  }
  attach(view) {
    const seen = new Set((view.store.getState().diceLog ?? []).map((d) => d.id));
    const unsub = view.store.subscribe((st, prev) => {
      try {
        // Atlas restores a scene's saved diceLog when a scene is opened or switched.
        // Treat everything already in it while the map loads as baseline, not new rolls.
        const sceneSwitched = st.mapPath !== prev.mapPath;
        const mapLoading = st.isMapLoading === true;
        const loadStateChanged = st.isMapLoading !== prev.isMapLoading || st.mapLoaded !== prev.mapLoaded;
        if (sceneSwitched || mapLoading || loadStateChanged) {
          seen.clear();
          for (const d of st.diceLog ?? []) seen.add(d.id);
        } else if (st.diceLog !== prev.diceLog) {
          for (const d of [...(st.diceLog ?? [])].reverse()) {
            if (seen.has(d.id)) continue;
            seen.add(d.id);
            this.onRoll(view, d);
          }
        }
        if (this.pending && this.pending.view === view) {
          if (st.selectedIds !== prev.selectedIds) this.onSelection(view, st.selectedIds);
          if (this.pending?.kind === 'aoe-place' && st.objects?.measures !== prev.objects?.measures) this.onMeasures(view, st.objects?.measures ?? {});
        }
      } catch (e) { console.error('[Atlas Combat Companion]', e); }
    });
    this.views.set(view, { unsub, overlay: null, seen });
    if (!this.useHostOverlay()) this.views.get(view).overlay = this.buildOverlay(view);
    setTimeout(() => { try { this.renderOverlays(); } catch (e) {} }, 0);
  }

  // ───── overlay on the map ─────
  buildOverlay(view) {
    const el = document.createElement('div');
    el.className = 'acc-overlay';
    // The overlayHost layer gives its direct children pointer-events:auto; keep the panel's empty area click-through.
    el.style.pointerEvents = 'none';
    const bar = el.createDiv({ cls: 'acc-bar' });
    const target = () => view ?? this.hostView ?? this.activeAtlasView();
    const b1 = bar.createEl('button', { text: L('🔥 Area', '🔥 Área de efecto', '🔥 Область'), attr: { title: L('Area of effect with a save (uses the selected token\'s statblock)', 'Área de efecto con salvación (conjuros de la ficha del token seleccionado)', 'Область эффекта со спасброском (заклинания из статблока выбранного токена)') } });
    b1.onclick = () => this.openAoE(target());
    const b2 = bar.createEl('button', { text: L('± HP', '± PG', '± ОЗ'), attr: { title: L('Damage or heal the selected tokens', 'Dañar o curar los tokens seleccionados', 'Нанести урон или вылечить выбранные токены') } });
    b2.onclick = () => this.openAdjust(target());
    const b3 = bar.createEl('button', { text: '🗑', attr: { title: L('Clear messages', 'Limpiar mensajes', 'Очистить сообщения') } });
    b3.onclick = () => { this.cards = []; this.renderOverlays(); };
    el.createDiv({ cls: 'acc-status' });
    el.createDiv({ cls: 'acc-cards' });
    if (view) view.containerEl.appendChild(el);
    return el;
  }
  renderOverlays() {
    const targets = [];
    if (this.hostView && this.overlay) {
      const rec = this.views.get(this.hostView);
      if (rec) targets.push([this.hostView, rec, this.overlay]);
    } else if (!this.useHostOverlay()) {
      for (const [v, rec] of this.views) if (rec.overlay) targets.push([v, rec, rec.overlay]);
    }
    for (const [v, rec, overlay] of targets) {
      const st = overlay.querySelector('.acc-status');
      if (!st) continue;
      st.empty();
      if (this.pending && this.pending.view === v) {
        st.addClass('is-active');
        st.createDiv({ text: this.pending.message });
        if (this.pending.extraEl) st.appendChild(this.pending.extraEl);
        const c = st.createEl('button', { text: L('Cancel (Esc)', 'Cancelar (Esc)', 'Отменить (Esc)') });
        c.onclick = () => this.cancelPending(L('Cancelled.', 'Cancelado.', 'Отменено.'));
      } else st.removeClass('is-active');
      let tl = overlay.querySelector('.acc-temp');
      if (!tl) { tl = document.createElement('div'); tl.className = 'acc-temp'; overlay.insertBefore(tl, overlay.querySelector('.acc-cards')); }
      tl.empty();
      const toks = v.store.getState().objects?.tokens ?? {};
      const temps = Object.values(toks).map((t) => [t, this.getTemp(v, t.id)]).filter(([, n]) => n > 0);
      if (temps.length) tl.setText(L('🛡 Temp HP: ', '🛡 PG temporales: ', '🛡 Вр. ОЗ: ') + temps.map(([t, n]) => `${t.name} ${n}`).join(' · '));
      const cards = overlay.querySelector('.acc-cards');
      cards.empty();
      for (const c of this.cards.slice(0, 4)) {
        const d = cards.createDiv({ cls: 'acc-card ' + (c.cls ?? '') });
        d.innerHTML = c.html;
        const x = d.createEl('span', { cls: 'acc-x', text: '×' });
        x.onclick = () => { this.cards = this.cards.filter((k) => k !== c); this.renderOverlays(); };
      }
    }
  }
  addCard(html, cls) {
    this.cards.unshift({ html, cls });
    this.cards = this.cards.slice(0, 8);
    this.renderOverlays();
  }
  setPending(p) {
    this.cancelPending(null);
    this.pending = p;
    if (p.kind !== 'aoe-place' && p.kind !== 'aoe-confirm') p.view.store.getState().clearSelection?.();
    p.timer = window.setTimeout(() => { if (this.pending === p) this.cancelPending(L('Time is up to pick a target.', 'Se acabó el tiempo para elegir objetivo.', 'Время на выбор цели истекло.')); }, this.settings.targetTimeout * 1000);
    this.renderOverlays();
  }
  cancelPending(msg) {
    const p = this.pending;
    if (!p) return;
    window.clearTimeout(p.timer);
    this.pending = null;
    this._bridgeTarget = null;
    try { p.onCancel?.(); } catch (e) {}
    if (msg) new Notice('Atlas Combat Companion: ' + msg);
    this.renderOverlays();
  }

  // ───── Atlas rolls ─────
  tokenFor(view, src) {
    const toks = view.store.getState().objects?.tokens ?? {};
    if (src?.tokenId && toks[src.tokenId]) return toks[src.tokenId];
    if (src?.statblockPath) {
      const same = Object.values(toks).filter((t) => t.statblockPath === src.statblockPath);
      const sel = view.store.getState().selectedIds ?? [];
      return same.find((t) => sel.includes(t.id)) ?? (same.length === 1 ? same[0] : null);
    }
    return null;
  }
  onRoll(view, d) {
    if (String(d.id).startsWith(OWN_ROLL) || this.rollingOwn || d.source?.acc) return;
    const src = d.source;
    if (!src || src.type !== 'statblock' || !src.statblockPath) return;
    if (norm(src.abilityName) === 'hp') return; // Atlas rolling a token's HP
    // Нативные броски статблоков можно обрабатывать во всех режимах (в т.ч. «Оба»/«LSS»),
    // если включена настройка nativeStatblocks. Приём из моста (receiveFromBridge) — отдельный путь.
    if (!this.settings.nativeStatblocks) return;
    const fm = fmOf(this.app, src.statblockPath);
    const ab = findAbility(fm, src.abilityName);
    const desc = String(ab?.desc ?? '');
    const hasD20 = (d.rolls ?? []).some((r) => r.die === 'd20' || r.max === 20);

    // Waiting for Atlas' damage roll of an attack whose damage we couldn't read
    if (!hasD20 && this.pending?.kind === 'await-damage' && this.pending.view === view && norm(this.pending.abilityName) === norm(src.abilityName)) {
      const p = this.pending; this.cancelPending(null);
      this.applyDamageRoll(view, p, d.total, `${d.formula} = ${d.total} ${L('(Atlas roll)', '(tirada de Atlas)', '(бросок Atlas)')}`);
      return;
    }

    if (hasD20 && this.settings.autoAttack && isAttack(desc + ' ' + (src.abilityName ?? ''))) {
      const nat = this.naturalD20(d);
      const attacker = this.tokenFor(view, src);
      const total = d.total;
      const name = attacker?.name ?? src.tokenName ?? L('Attacker', 'Atacante', 'Атакующий');
      const parts = damagePartsFromDesc(desc, fm, (t) => this.apiFormulas(t));
      this.setPending({
        kind: 'attack', view, src, attacker, nat, total, dmg: parts.length ? parts : null, abilityName: src.abilityName, minOne: /m[ií]nimo 1|minimum of 1|минимум 1/i.test(desc),
        message: `🎯 ${name} · ${src.abilityName}: ${total}${nat === 20 ? L(' · natural 20!', ' · ¡20 natural!', ' · натуральная 20!') : nat === 1 ? L(' · natural 1', ' · 1 natural', ' · натуральная 1') : ''}. ${L('Click the target on the map.', 'Clica el objetivo en el mapa.', 'Кликните по цели на карте.')}`,
      });
      return;
    }

    if (!hasD20 && this.settings.autoHeal) {
      const heal = healFromText(desc, fm);
      if (heal || (HEAL_VERB.test(desc) && HP_WORD.test(desc))) {
        const me = this.tokenFor(view, src);
        if (isSelfHeal(desc) && me) { this.applyHeal(view, me, d.total, `${src.abilityName}: ${d.formula} = ${d.total}`); return; }
        this.setPending({ kind: 'heal', view, amount: d.total, label: `${src.abilityName}: ${d.formula} = ${d.total}`,
          message: `💚 ${src.abilityName}: ${L(`heals ${d.total} HP. Click who gets it.`, `cura ${d.total} PG. Clica a quién cura.`, `лечит ${d.total} ОЗ. Кликните, кто получает.`)}` });
      }
    }
  }
  naturalD20(d) {
    const d20 = (d.rolls ?? []).filter((r) => (r.die === 'd20' || r.max === 20) && !r.dropped);
    if (d20.length === 1) return d20[0].value;
    const guess = d.total - (Number(d.modifiers) || 0);
    if (d20.some((r) => r.value === guess)) return guess;
    return d20.length ? d20[0].value : null;
  }
  /**
   * Устанавливает режим интеграции с мостом LSS.
   * mode: 'both' — мост шлёт LSS-броски + CC-ru обрабатывает нативные Atlas;
   *       'lss'   — только броски из моста (нативные Atlas для CC-ru игнорируются);
   *       'atlas' — только нативные броски Atlas (мостовые игнорируются).
   */
  setLssMode(mode) {
    if (mode === 'lss' || mode === 'atlas' || mode === 'both') this.lssMode = mode;
  }
  /**
   * Приём броска из моста LSS → Atlas. Ищет токен атакующего по имени.
   * evt: атака { attacker, total, abilityName, isAttack }
   *      урон  { attacker, damageTotal, damageFormula, abilityName, damageOnly:true }
   */
  receiveFromBridge(evt) {
    try {
      if (!evt || (!evt.aoe && typeof evt.total !== 'number' && typeof evt.damageTotal !== 'number' && typeof evt.healTotal !== 'number' && typeof evt.tempHpTotal !== 'number')) return;
      // Режим «только Atlas»: мостовые броски не принимаем, КРОМЕ AoE — CC обработает его нативно
      // (bridgeSave:false из моста → CC сам кидает спас и урон из статблока).
      if (this.lssMode === 'atlas' && !evt.healOnly && !evt.aoe) return;

      // AoE-заклинание из моста: GM рисует область/направление на карте.
      // В режимах Оба/LSS спас идёт вручную из LSS (bridgeSave:true);
      // в режиме Atlas CC бросает спас и урон нативно (bridgeSave:false).
      if (evt.aoe) {
        const v2 = this.activeAtlasView();
        if (!v2) { new Notice('Atlas Combat Companion: нет активной сцены Atlas.'); return; }
        this.startAoE(v2, {
          name: evt.abilityName || 'Заклинание', shape: evt.shape, size: +evt.size,
          save: +evt.save, dc: +evt.dc, damage: evt.damage, type: evt.type,
          half: !!evt.half, caster: evt.attacker,
          bridgeDmg: (typeof evt.bridgeDmg === 'number' ? evt.bridgeDmg : null),
          bridgeSave: !!evt.bridgeSave, // false в режиме Atlas → нативный путь CC
          damageParts: Array.isArray(evt.damageParts) ? evt.damageParts : null,
        });
        return;
      }
      const view = this.activeAtlasView();
      if (!view) { new Notice('Atlas Combat Companion: нет активной сцены Atlas.'); return; }
      const toks = view.store.getState().objects?.tokens ?? {};
      const tok = Object.values(toks).find((t) => t.name && norm(t.name) === norm(evt.attacker));
      const attacker = tok || (evt.attacker ? { id: null, name: evt.attacker } : null);
      const name = evt.attacker || attacker?.name || '';
      const hasD20 = !!(evt.isAttack || /d20/i.test(String(evt.formula || '')) || typeof evt.total === 'number');
      const lssDmg = (evt.damageTotal != null && typeof evt.damageTotal === 'number')
        ? { value: Number(evt.damageTotal), label: evt.damageFormula ? `${evt.damageFormula} = ${evt.damageTotal}` : String(evt.damageTotal) }
        : null;
      const lssHeal = (evt.healTotal != null && typeof evt.healTotal === 'number')
        ? { value: Number(evt.healTotal), label: evt.healFormula ? `${evt.healFormula} = ${evt.healTotal}` : String(evt.healTotal) }
        : null;

      if (typeof evt.tempHpTotal === 'number' && evt.tempHpTotal > 0) {
        const amount = Math.max(0, Math.floor(evt.tempHpTotal));
        this.setPending({
          kind: 'temp', view, amount, label: evt.abilityName || 'Временные HP',
          message: `🛡️ ${name} · ${evt.abilityName || 'Временные HP'}: ${amount} вр. ОЗ. ${L('Click the target on the map.', 'Clica el objetivo en el mapa.', 'Кликните по цели на карте.')}`,
        });
        new Notice(`Atlas Combat Companion: временные HP ${amount} — кликните по токену.`);
        return;
      }

      if (lssHeal) {
        // Лечение из моста: клик по токену, которому восстанавливают HP.
        // Массовое лечение (targets>1): применяет one и тот же результат к нескольким целям,
        // выбор продолжается, пока не кликнуты все цели.
        const targets = Math.max(1, Math.min(12, Number(evt.targets) || 1));
        this.setPending({
          kind: 'heal', view, amount: lssHeal.value, label: evt.abilityName || 'Лечение',
          targets, remaining: targets,
          message: `�pac💚 ${name} · ${evt.abilityName || 'Лечение'}: ${lssHeal.value} ОЗ${targets > 1 ? ` × ${targets}` : ''}. ${L('Click the target on the map.', 'Clica el objetivo en el mapa.', 'Кликните по цели на карте.')}${targets > 1 ? ` (${targets})` : ''}`,
        });
        new Notice(`Atlas Combat Companion: лечение ${lssHeal.value}${targets > 1 ? ` (до ${targets} целей)` : ''} — кликните по токену.`);
        return;
      }

      if (lssDmg) {
        // Урон, следующий за атакой из моста (цель уже выбрана) — применяем к ней сразу, без повторного клика.
        if (this._bridgeTarget && !(typeof evt.total === 'number')) {
          const t = this._bridgeTarget; this._bridgeTarget = null;
          // Крит из моста (LSS уже посчитал удвоенные кости урона) — только оформление карточки.
          const calc = applyDamageParts(fmOf(this.app, t.statblockPath), evt.damageParts);
          const amount = calc ? calc.total : lssDmg.value;
          const detail = calc ? `${esc(lssDmg.label)} → ${calc.detail}` : esc(lssDmg.label);
          this.applyDamageRoll(view, { attacker, target: t, crit: !!evt.crit, abilityName: evt.abilityName || 'Урон (LSS)' }, amount, detail);
          this.renderOverlays();
          return;
        }
        if (typeof evt.total === 'number' && evt.total !== undefined) {
          // Пакет «атака + урон»: выбираем цель, затем применяем урон LSS к ней (без переброса).
          const src = { tokenId: tok?.id, tokenName: name, statblockPath: tok?.statblockPath, abilityName: evt.attackAbility || evt.abilityName };
          this.setPending({
            kind: 'attack', view, src, attacker, nat: Number(evt.nat) ?? null, total: Number(evt.total),
            dmg: null, abilityName: evt.attackAbility || evt.abilityName || L('Attack', 'Ataque', 'Атака'),
            lssDamage: lssDmg, crit: !!evt.crit,
            damageParts: Array.isArray(evt.damageParts) ? evt.damageParts : null,
            message: `⚔️ ${name} (LSS) · ${evt.attackAbility || ''}: ${evt.total}. ${L('Click the target on the map.', 'Clica el objetivo en el mapa.', 'Кликните по цели на карте.')}`,
          });
          new Notice(`Atlas Combat Companion: атака LSS от «${name}» — кликните по цели.`);
        } else {
          // Только урон: клик по токену-цели, урон применяется (никогда не считается атакой).
          const hitDamages = Array.isArray(evt.hitDamages)
            ? evt.hitDamages.map(Number).filter((n) => Number.isFinite(n) && n > 0)
            : [];
          if (hitDamages.length > 1) {
            // Несколько попаданий (например, Волшебная стрела): по одному клику на каждый заряд.
            this.setPending({
              kind: 'lss-damage', view, attacker, abilityName: evt.abilityName,
              damage: hitDamages[0], label: lssDmg.label,
              damages: hitDamages.slice(), hitsTotal: hitDamages.length,
              damageParts: Array.isArray(evt.damageParts) ? evt.damageParts : null,
              message: `⚔️ ${name} (LSS) · ${evt.abilityName || ''}: попадание 1/${hitDamages.length} — урон ${hitDamages[0]}. ${L('Click the target on the map.', 'Clica el objetivo en el mapa.', 'Кликните по цели на карте.')}`,
            });
            new Notice(`Atlas Combat Companion: ${evt.abilityName || 'урон'} — ${hitDamages.length} попаданий, урон ${hitDamages[0]}. Кликните цель.`);
          } else {
            this.setPending({
              kind: 'lss-damage', view, attacker, abilityName: evt.abilityName,
              damage: lssDmg.value, label: lssDmg.label,
              damageParts: Array.isArray(evt.damageParts) ? evt.damageParts : null,
              message: `⚔️ ${name} (LSS) · ${evt.abilityName || ''}: урон ${lssDmg.value}. ${L('Click the target on the map.', 'Clica el objetivo en el mapa.', 'Кликните по цели на карте.')}`,
            });
            new Notice(`Atlas Combat Companion: урон LSS ${lssDmg.value} — кликните по цели.`);
          }
        }
        return;
      }

      // Только атака без урона: ждём урон от LSS (receiveFromBridge с damageOnly применит к выбранной цели).
      const src = { tokenId: tok?.id, tokenName: name, statblockPath: tok?.statblockPath, abilityName: evt.abilityName };
      this.setPending({
        kind: 'attack', view, src, attacker, nat: Number(evt.nat) ?? null, total: Number(evt.total),
        dmg: null, awaitBridgeDamage: true, crit: !!evt.crit, abilityName: evt.abilityName || L('Attack', 'Ataque', 'Атака'),
        message: `⚔️ ${name} (LSS) · ${evt.abilityName || ''}: ${evt.total}. ${L('Click the target on the map.', 'Clica el objetivo en el mapa.', 'Кликните по цели на карте.')}`,
      });
      new Notice(`Atlas Combat Companion: атака LSS от «${name}» — кликните по цели; затем бросьте урон в LSS.`);
    } catch (e) {
      console.error('[Atlas Combat Companion] receiveFromBridge', e);
      new Notice('Atlas Combat Companion: ошибка приёма из моста.');
    }
  }
  onSelection(view, ids) {
    const p = this.pending;
    if (!p || !ids || ids.length !== 1) return;
    const tok = view.store.getState().objects?.tokens?.[ids[0]];
    if (!tok) return;
    if (p.kind === 'attack') {
      if (p.attacker && tok.id === p.attacker.id) return; // clicked the attacker itself
      window.clearTimeout(p.timer); this.pending = null;
      if (p.lssDamage) {
        // Атака + урон из LSS в одном пакете: проверяем КЗ цели, затем применяем урон LSS.
        const tfm = fmOf(this.app, tok.statblockPath);
        const ac = acOf(tfm);
        const nat = p.nat;
        if (ac === null) {
          this.addCard(`<b>${esc(p.attacker?.name ?? '')} → ${esc(tok.name)}</b><br>${p.total} ${L('vs unknown AC', 'vs CA desconocida', 'против неизвестной КЗ')}.`, 'is-warn');
          return;
        }
        const nat20 = nat === 20;
        const hit = nat20 || (nat !== 1 && p.total >= ac);
        const crit = (!!p.crit || nat20) && hit;
        if (!hit) {
          this.addCard(`<b>${esc(p.attacker?.name ?? '')} → ${esc(tok.name)}</b><br>${p.total} ${L('vs AC', 'vs CA', 'против КЗ')} ${ac}: <b>${L('miss', 'falla', 'промах')}</b>${nat === 1 ? L(' (natural 1)', ' (1 natural)', ' (натуральная 1)') : ''}.`, 'is-miss');
          return;
        }
        const hitCalc = applyDamageParts(tfm, p.damageParts);
        const hitAmount = hitCalc ? hitCalc.total : p.lssDamage.value;
        const hitDetail = hitCalc ? `${esc(p.lssDamage.label)} → ${hitCalc.detail}` : esc(p.lssDamage.label);
        this.applyDamageRoll(view, {
          attacker: p.attacker, target: tok, crit,
          abilityName: p.abilityName || 'Урон (LSS)',
          header: `${p.total} ${L('vs AC', 'vs CA', 'против КЗ')} ${ac}`,
        }, hitAmount, hitDetail);
        this.renderOverlays();
      } else if (p.awaitBridgeDamage) {
        // Атака LSS: проверяем по КЗ цели попадание/промах, при попадании ждём урон из LSS.
        const tfm = fmOf(this.app, tok.statblockPath);
        const ac = acOf(tfm);
        const nat = p.nat;
        if (ac === null) {
          this.addCard(`<b>${esc(p.attacker?.name ?? '')} → ${esc(tok.name)}</b><br>${p.total} ${L('vs unknown AC', 'vs CA desconocida', 'против неизвестной КЗ')}.`, 'is-warn');
          return;
        }
        const nat20 = nat === 20;
        const hit = nat20 || (nat !== 1 && p.total >= ac);
        const crit = (!!p.crit || nat20) && hit;
        if (!hit) {
          this.addCard(`<b>${esc(p.attacker?.name ?? '')} → ${esc(tok.name)}</b><br>${p.total} ${L('vs AC', 'vs CA', 'против КЗ')} ${ac}: <b>${L('miss', 'falla', 'промах')}</b>${nat === 1 ? L(' (natural 1)', ' (1 natural)', ' (натуральная 1)') : ''}.`, 'is-miss');
          return;
        }
        this._bridgeTarget = tok;
        this.addCard(`<b>${esc(p.attacker?.name ?? '')} → ${esc(tok.name)}</b><br>${p.total} ${L('vs AC', 'vs CA', 'против КЗ')} ${ac}: <b>${L('hit', 'acierta', 'попадание')}</b>${crit ? L(' · CRITICAL!', ' · ¡CRÍTICO!', ' · КРИТ!') : ''}. ${L('Roll damage in LSS.', 'Tira el daño en LSS.', 'Бросьте урон в LSS.')}`);
        this.renderOverlays();
        new Notice('Atlas Combat Companion: попадание! Бросьте урон в LSS.');
      } else {
        this.resolveAttack(view, p, tok);
        this.renderOverlays();
      }
    } else if (p.kind === 'lss-damage') {
      // Урон из LSS: применяем к выбранному токену напрямую, без повторного броска костей.
      window.clearTimeout(p.timer);
      if (Array.isArray(p.damages) && p.damages.length > 0) {
        const value = Number(p.damages.shift());
        const totalHits = p.hitsTotal || (p.damages.length + 1);
        const done = totalHits - p.damages.length;
        const part = Array.isArray(p.damageParts) && p.damageParts[0] ? [{ total: value, formula: '', type: p.damageParts[0].type }] : null;
        const calc = applyDamageParts(fmOf(this.app, tok.statblockPath), part);
        const amount = calc ? calc.total : value;
        const detail = calc ? calc.detail : esc(String(value));
        this.applyDamageRoll(view, { attacker: p.attacker, target: tok, crit: false, abilityName: p.abilityName || 'Урон (LSS)' }, amount, detail);
        this.renderOverlays();
        if (p.damages.length > 0) {
          p.timer = window.setTimeout(() => { if (this.pending === p) this.cancelPending(L('Time is up to pick a target.', 'Se acabó el tiempo para elegir objetivo.', 'Время на выбор цели истекло.')); }, this.settings.targetTimeout * 1000);
          p.damage = p.damages[0];
          new Notice(`Atlas Combat Companion: попадание ${done}/${totalHits} (урон ${value}). Осталось: ${p.damages.length}, следующий урон ${p.damages[0]} — кликните цель.`);
          return;
        }
        this.pending = null;
        return;
      }
      this.pending = null;
      const calc = applyDamageParts(fmOf(this.app, tok.statblockPath), p.damageParts);
      const amount = calc ? calc.total : p.damage;
      const detail = calc ? calc.detail : esc(p.label || String(p.damage));
      this.applyDamageRoll(view, { attacker: p.attacker, target: tok, crit: false, abilityName: p.abilityName || 'Урон (LSS)' }, amount, detail);
      this.renderOverlays();
    } else if (p.kind === 'heal') {
      // Лечение: применяем результат к кликнутому токену.
      // Для массового лечения (targets > 1) продолжаем кликать следующие цели,
      // пока не выбраны все; таймер перезапускается на каждый клик.
      const isMulti = (p.targets || 1) > 1;
      if (isMulti) {
        const remaining = (p.remaining || 1) - 1;
        this.applyHeal(view, tok, p.amount, p.label);
        this.renderOverlays();
        if (remaining > 0) {
          p.remaining = remaining;
          window.clearTimeout(p.timer);
          p.timer = window.setTimeout(() => { if (this.pending === p) this.cancelPending(L('Time is up to pick a target.', 'Se acabó el tiempo para elegir objetivo.', 'Время на выбор цели истекло.')); }, this.settings.targetTimeout * 1000);
          new Notice(`Atlas Combat Companion: лечение ${p.amount} — осталось целей: ${remaining}. Кликните следующего.`);
          return;
        }
        this.pending = null;
        this.renderOverlays();
        return;
      }
      window.clearTimeout(p.timer); this.pending = null;
      this.applyHeal(view, tok, p.amount, p.label);
      this.renderOverlays();
    } else if (p.kind === 'temp') {
      window.clearTimeout(p.timer); this.pending = null;
      const cur = this.getTemp(view, tok.id);
      const next = Math.max(cur, Number(p.amount) || 0);
      this.setTemp(view, tok.id, next);
      this.renderOverlays();
      this.addCard(`<b>${esc(p.label || 'Временные HP')}</b> → ${esc(tok.name)}: ${cur} → ${next}`, 'is-hit');
    }
  }

  // ───── attack ─────
  resolveAttack(view, p, target) {
    const tfm = fmOf(this.app, target.statblockPath);
    const ac = acOf(tfm);
    const who = `${esc(p.attacker?.name ?? p.src.tokenName ?? L('Attacker', 'Atacante', 'Атакующий'))} → ${esc(target.name)}`;
    if (ac === null) {
      this.addCard(`<b>${who}</b><br>${p.total} ${L('vs unknown AC (the token has no statblock with <code>ac</code>). Your call.', 'contra CA desconocida (el token no tiene ficha con <code>ac</code>). Decide tú.', 'против неизвестной КЗ (у токена нет статблока с <code>ac</code>). Решите сами.')}`, 'is-warn');
      return;
    }
    const nat20 = p.nat === 20;
    const hit = nat20 || (p.nat !== 1 && p.total >= ac);
    const crit = (!!p.crit || nat20) && hit;
    if (!hit) {
      this.addCard(`<b>${who}</b><br>${p.total} ${L('vs AC', 'contra CA', 'против КЗ')} ${ac}: <b>${L('miss', 'falla', 'промах')}</b>${p.nat === 1 ? L(' (natural 1)', ' (1 natural)', ' (натуральная 1)') : ''}.`, 'is-miss');
      this.logRoll(view, { formula: `${L('Attack', 'Ataque', 'Атака')} ${p.total} vs ${L('AC', 'CA', 'КЗ')} ${ac}`, total: p.total, rolls: [], label: `${p.abilityName}: ${L('misses', 'falla contra', 'промахивается по')} ${target.name}`, src: p.src });
      return;
    }
    if (!p.dmg) {
      this.setPending({ kind: 'await-damage', view, target, crit, abilityName: p.abilityName, src: p.src, attacker: p.attacker,
        message: `✔ ${p.attacker?.name ?? ''} ${L('hits', 'acierta a', 'попадает в')} ${target.name} (${p.total} vs ${L('AC', 'CA', 'КЗ')} ${ac})${crit ? L(' · CRITICAL!', ' · ¡CRÍTICO!', ' · КРИТ!') : ''}. ${L(`I can't read the damage of "${p.abilityName}": roll it in Atlas and I'll apply it.`, `No sé leer el daño de «${p.abilityName}»: tíralo en Atlas y lo aplico.`, `Не могу прочитать урон «${p.abilityName}»: бросьте его в Atlas, и я применю его.`)}` });
      return;
    }
    const critMode = crit ? (this.settings.critRule === 'max' ? 'max' : 'double') : null;
    let total = 0; const bits = []; const allRolls = []; let usedAtlas = false;
    const versatile = (part) => (this.settings.versatileDamage === 'second' && part.fAlt ? part.fAlt : part.f);
    p.dmg.forEach((part, i) => {
      let r = null;
      const chosen = versatile(part);
      // With Atlas' dice: "max" crit = normal dice + (extra dice at max) as a flat number
      const f2 = { dice: critMode === 'double' ? chosen.dice.map((d) => ({ ...d, n: d.n * 2 })) : chosen.dice, mod: chosen.mod };
      const maxExtra = critMode === 'max' ? chosen.dice.reduce((s, d) => s + d.sign * d.n * d.s, 0) : 0;
      const f3 = { dice: f2.dice, mod: f2.mod + maxExtra };
      const label = `${p.abilityName} · ${L('damage', 'daño', 'урон')}${part.type ? ' ' + typeLabel(part.type) : ''}${crit ? L(' (crit)', ' (crítico)', ' (крит)') : ''} → ${target.name}`;
      const a = this.atlasRoll(view, formulaText(f3).replace(/\s+/g, ''), p.src, label);
      if (a) {
        usedAtlas = true;
        r = { rolls: [], total: Math.max(0, a.total), maxExtra, mod: f2.mod, sum: a.total - f3.mod, atlasValues: a.values };
      } else r = rollFormula(chosen, critMode);
      if (i === 0 && p.minOne && r.total < 1) r.total = 1;
      const m = damageMultiplier(tfm, part.type);
      const got = applyMult(r.total, m);
      total += got; allRolls.push(...r.rolls);
      bits.push(`${formulaText(chosen)} ${typeLabel(part.type)}: ${rollText(r)} = ${r.total}${m.note ? ` → <b>${got}</b> (${m.note})` : ''}`);
    });
    const critTxt = crit ? (critMode === 'max' ? L('(crit: extra dice at max) ', '(crítico: dados extra al máximo) ', '(крит: доп. кости по максимуму) ') : L('(crit: double dice) ', '(crítico: dados dobles) ', '(крит: удвоенные кости) ')) : '';
    const detail = critTxt + bits.join(' + ') + (p.dmg.length > 1 || bits.some((b) => b.includes('→')) ? ` = <b>${total}</b>` : '');
    if (!usedAtlas) this.logRoll(view, { formula: (crit ? L('CRIT ', 'CRÍTICO ', 'КРИТ ') : '') + p.dmg.map((x) => formulaText(versatile(x))).join(' + '), total, rolls: allRolls, label: `${p.abilityName} → ${target.name}`, src: p.src });
    const go = () => this.applyDamageRoll(view, { target, crit, attacker: p.attacker, abilityName: p.abilityName, header: `${p.total} vs ${L('AC', 'CA', 'КЗ')} ${ac}` }, total, detail);
    if (usedAtlas) setTimeout(go, this.settings.diceDelay ?? 1200); else go();
  }
  applyDamageRoll(view, p, amount, detail) {
    const res = this.changeHP(view, p.target.id, -amount);
    const who = `${esc(p.attacker?.name ?? '')} → ${esc(p.target.name)}`;
    this.addCard(`<b>${who}</b>${p.header ? ' · ' + p.header : ''}<br>${p.crit ? L('<b>CRITICAL!</b> ', '<b>¡CRÍTICO!</b> ', '<b>КРИТ!</b> ') : L('✔ Hit. ', '✔ Impacta. ', '✔ Попадание. ')}${L('Damage', 'Daño', 'Урон')} ${detail}<br>${res}`, p.crit ? 'is-crit' : 'is-hit');
  }

  // Спасбросок цели из LSS для приостановленной AoE-области (режим Оба/LSS).
  applyAoESave(e) {
    const map = this.pendingAoESaves;
    if (!map) return;
    const id = Object.keys(map).find((tid) => {
      const tok = this.activeAtlasView().store.getState().objects?.tokens?.[tid];
      return tok && norm(tok.name) === norm(e.attacker);
    });
    if (!id) return;
    const rec = map[id];
    const saved = typeof e.dc === 'number' ? (e.total >= e.dc) : (e.total >= rec.spell.dc);
    rec.saved = saved;
    const view = this.activeAtlasView();
    const st = view.store.getState();
    const tok = st.objects?.tokens?.[id];
    const dmg = typeof rec.spell.bridgeDmg === 'number' ? rec.spell.bridgeDmg : 0;
    const tfm = fmOf(this.app, tok?.statblockPath);
    let amount = 0; let note = ''; let handled = false;
    if (Array.isArray(rec.spell.damageParts) && rec.spell.damageParts.length) {
      const calc = applyDamageParts(tfm, rec.spell.damageParts);
      if (calc) {
        amount = saved ? (rec.spell.half ? Math.floor(calc.total / 2) : 0) : calc.total;
        note = calc.detail || '';
        handled = true;
      }
    }
    if (!handled) {
      const base = saved && rec.spell.half ? Math.floor(dmg / 2) : (saved ? 0 : dmg);
      const mm = damageMultiplier(tfm, rec.spell.type ? (DAMAGE_TYPES[norm(rec.spell.type)] ?? rec.spell.type) : null);
      amount = applyMult(base, mm);
      if (mm.note && base > 0) note = `${mm.note}: ${base} → ${amount}`;
    }
    this.addCard(`🎯 <b>${esc(tok?.name ?? e.attacker)}</b>${note ? ` · ${note}` : ''} ${saved ? L('<b>успех</b> (половина)', '<b>éxito</b> (mitad)', '<b>success</b> (half)') : L('<b>провал</b> (полный)', '<b>fallo</b> (completo)', '<b>fail</b> (full)')}: ${this.changeHP(view, id, -amount)}`, 'is-aoe');
    delete map[id];
  }

  // ───── HP ─────
  hpOf(tok) {
    const hp = tok?.resources?.hp ?? tok?.hp;
    if (!hp) return null;
    return { current: Number(hp.current) || 0, max: Number(hp.max) || 0 };
  }
  changeHP(view, tokenId, delta) {
    const st = view.store.getState();
    const tok = st.objects?.tokens?.[tokenId];
    if (!tok) return L('Token not found.', 'Token no encontrado.', 'Токен не найден.');
    let hp = this.hpOf(tok);
    if (!hp) {
      const fm = fmOf(this.app, tok.statblockPath);
      const mxRaw = resolveNumber(fm?.hp, fm);
      const mx = Number.isFinite(mxRaw) ? Math.trunc(mxRaw) : null;
      if (mx === null) return `${esc(tok.name)} ${L('has no HP bar: apply it by hand', 'no tiene barra de PG: aplícalo a mano', 'не имеет полосы ОЗ: примените вручную')} (${delta > 0 ? '+' : ''}${delta}).`;
      hp = { current: mx, max: mx };
    }
    let absorbed = 0;
    if (delta < 0) {
      const tmp = this.getTemp(view, tokenId);
      if (tmp > 0) { absorbed = Math.min(tmp, -delta); this.setTemp(view, tokenId, tmp - absorbed); delta += absorbed; }
    }
    const before = hp.current;
    let after = before + delta;
    if (delta > 0 && hp.max) after = Math.min(hp.max, after);
    after = Math.max(0, after);
    st.updateToken(tokenId, { resources: { ...(tok.resources ?? {}), hp: { ...hp, current: after } } });
    const tag = after === 0 ? L(' · <b>down</b>', ' · <b>derribado</b>', ' · <b>сбит</b>') : '';
    const tmpTxt = absorbed ? L(` · ${absorbed} to temp HP (${this.getTemp(view, tokenId)} left)`, ` · ${absorbed} a PG temp. (quedan ${this.getTemp(view, tokenId)})`, ` · ${absorbed} к вр. ОЗ (осталось ${this.getTemp(view, tokenId)})`) : '';
    return `${esc(tok.name)}: ${L('HP', 'PG', 'ОЗ')} ${before} → <b>${after}</b>/${hp.max}${tmpTxt}${tag}`;
  }
  // Temp HP: shared across maps for tokens linked to a statblock note, otherwise per token.
  tempKey(view, tokenId) {
    const tok = view.store.getState().objects?.tokens?.[tokenId];
    if (tok?.statblockPath && tok.kind !== 'prop' && this.isCharacter(tok.statblockPath)) return 'sb:' + tok.statblockPath;
    return (view.store.getState().mapPath ?? '') + '|' + tokenId;
  }
  isCharacter(path) {
    const fm = fmOf(this.app, path);
    if (!fm) return false;
    const str = (v) => Array.isArray(v) ? v.join(' ') : String(v ?? '');
    // NPC-признаки ищем в полях существа (classification/type/subtype/category/role/kind/tags),
    // НЕ в atlas-template: последний у игроков тоже часто "-npc-" (это лишь имя шаблона).
    const creatureText = norm(str(fm.classification) + ' ' + str(fm.type) + ' ' + str(fm.subtype) + ' ' + str(fm.category) + ' ' + str(fm.role) + ' ' + str(fm.kind) + ' ' + str(fm.tags));
    if (/(^|[^а-яa-z])(npc|монстр|монстры|зверь|зверя|враг|враги|enemy|enemies|beast|beasts|monster|monsters|bicho|bestia)([^а-яa-z]|$)/i.test(creatureText)) return false;
    // Игрок: маркер персонажа/игрока в tags/category/role/kind/template/name/type.
    const playerText = norm(str(fm.category) + ' ' + str(fm.tags) + ' ' + str(fm.role) + ' ' + str(fm.kind) + ' ' + str(fm.template) + ' ' + str(fm['atlas-template']) + ' ' + str(fm.name) + ' ' + str(fm.type) + ' ' + str(fm.subtype));
    return /(^|[^а-яa-z])(pc|pj|player|character|персонаж|персонажей?|игрок)([^а-яa-z]|$)/i.test(playerText);
  }
  getTemp(view, tokenId) { return Number(this.settings.tempHp?.[this.tempKey(view, tokenId)]) || 0; }
  setTemp(view, tokenId, n) {
    this.settings.tempHp = this.settings.tempHp ?? {};
    const k = this.tempKey(view, tokenId);
    if (n > 0) this.settings.tempHp[k] = n; else delete this.settings.tempHp[k];
    this.saveSettings();
    this.renderOverlays();
  }

  // ───── blue temp HP bar under each token ─────
  drawTempBars() {
    const any = Object.keys(this.settings.tempHp ?? {}).length > 0;
    for (const [v, rec] of this.views) {
      if (!any) { if (rec.bars) rec.bars.style.display = 'none'; continue; }
      const r = v.renderer; const vp = r?.getViewportInstance?.(); const cv = r?.getCanvasElement?.();
      if (!vp || !cv || !cv.isConnected) { if (rec.bars) rec.bars.style.display = 'none'; continue; }
      if (!rec.bars || !rec.bars.isConnected) { rec.bars = document.createElement('div'); rec.bars.className = 'acc-tempbars'; v.containerEl.appendChild(rec.bars); }
      rec.bars.style.display = '';
      const st = v.store.getState();
      const cell = st.grid?.size ?? 72;
      const scale = Math.abs(vp.scale?.x ?? 1);
      const cr = cv.getBoundingClientRect(), hr = v.containerEl.getBoundingClientRect();
      const seen = new Set();
      for (const t of Object.values(st.objects?.tokens ?? {})) {
        const n = this.getTemp(v, t.id);
        if (!(n > 0) || t.isHidden || t.hidden) continue;
        seen.add(t.id);
        let b = rec.bars.querySelector(`[data-tok="${t.id}"]`);
        if (!b) { b = rec.bars.createDiv({ cls: 'acc-tempbar' }); b.dataset.tok = t.id; b.createDiv({ cls: 'acc-tempbar-fill' }); b.createSpan({ cls: 'acc-tempbar-n' }); }
        const g = vp.toGlobal({ x: t.x, y: t.y });
        const d = cell * tokenDiameterCells(t.size) * scale;
        const w = Math.max(24, d * 0.9);
        b.style.left = (cr.left - hr.left + g.x - w / 2) + 'px';
        b.style.top = (cr.top - hr.top + g.y + d / 2 + d * 0.3 + 6) + 'px';
        b.style.width = w + 'px';
        const max = Number(t.resources?.hp?.max) || 0;
        b.firstChild.style.width = (max ? Math.min(100, (n / max) * 100) : 100) + '%';
        const lab = String(n); if (b.lastChild.textContent !== lab) b.lastChild.textContent = lab;
        b.title = `${t.name}: ${n} ${L('temp HP', 'PG temporales', 'временные ОЗ')}`;
      }
      for (const b of [...rec.bars.children]) if (!seen.has(b.dataset.tok)) b.remove();
    }
  }

  // ───── "Cast on the map" button in Atlas' statblock ─────
  scheduleSheet() {
    if (this.sbTimer) return;
    this.sbTimer = setTimeout(() => { this.sbTimer = null; try { this.decorateSheets(); } catch (e) { console.error('[Atlas Combat Companion]', e); } }, 150);
  }
  sheetFile(sb) {
    const leafEl = sb.closest('.workspace-leaf');
    let file = null;
    if (leafEl) this.app.workspace.iterateAllLeaves((l) => { if (l.containerEl === leafEl && l.view?.file) file = l.view.file; });
    if (file instanceof TFile && file.extension === 'md') return file;
    // Atlas view / DM screen: the view's file is the map; Atlas renders its statblocks from token paths.
    return this.statblockFileForSheet(sb);
  }
  sheetTitle(sb) {
    const head = sb.querySelector('.atlas-sb-header__heading');
    if (!head) return '';
    let text = '';
    for (const el of head.children ?? []) {
      if (el.classList?.contains('atlas-sb-header__subtitle')) continue;
      const part = (el.textContent ?? '').trim();
      if (part) { text = part; break; }
    }
    if (!text) text = (head.querySelector('.atlas-sb-heading, h1, h2, h3')?.textContent ?? '').trim();
    return norm(text);
  }
  statblockFileForSheet(sb) {
    const name = this.sheetTitle(sb);
    if (!name) return null;
    for (const v of this.atlasViews()) {
      const toks = v.store.getState().objects?.tokens ?? {};
      for (const t of Object.values(toks)) {
        if (!t?.statblockPath) continue;
        const f = this.app.vault.getAbstractFileByPath(t.statblockPath);
        if (!(f instanceof TFile)) continue;
        const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
        const names = [fm?.name, t.statblockName, f.basename].map((x) => norm(x ?? '')).filter(Boolean);
        if (names.includes(name)) return f;
      }
    }
    return this.findStatblockNote(name);
  }
  findStatblockNote(name) {
    const path = this.statblockIndex().get(name);
    if (!path) return null;
    const f = this.app.vault.getAbstractFileByPath(path);
    return f instanceof TFile ? f : null;
  }
  statblockIndex() {
    if (this.sheetIndex) return this.sheetIndex;
    const idx = new Map();
    for (const f of this.app.vault.getMarkdownFiles()) {
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (!fm) continue;
      for (const key of [fm.name, f.basename]) {
        const n = norm(key ?? '');
        if (n && !idx.has(n)) idx.set(n, f.path);
      }
    }
    this.sheetIndex = idx;
    return idx;
  }
  decorateSheets() {
    for (const sb of document.querySelectorAll('.atlas-statblock')) {
      if (sb.closest('.atlas-statblock-skeleton')) continue;
      const file = this.sheetFile(sb);
      const fm = file ? this.app.metadataCache.getFileCache(file)?.frontmatter : null;
      if (!fm) { sb.querySelectorAll('.acc-sb').forEach((n) => n.remove()); continue; }
      for (const tr of sb.querySelectorAll('.atlas-sb-trait')) {
        if (tr.closest('.acc-sb')) continue;
        const nm = norm((tr.querySelector('.atlas-sb-trait-name')?.textContent ?? '').replace(/[.:]\s*$/, ''));
        let spell = null;
        if (nm) for (const k of ABILITY_LISTS) for (const a of fm?.[k] ?? []) if (!spell && a && norm(a.name) === nm) spell = aoeFromAbility(a, fm);
        const btn = tr.querySelector('.acc-sb-cast');
        if (!spell) { btn?.remove(); continue; }
        if (btn) continue;
        const b = document.createElement('span');
        b.className = 'acc-sb acc-sb-cast';
        b.textContent = L('🔥 Cast on the map', '🔥 Lanzar en el mapa', '🔥 Кинуть на карту');
        b.title = L('Places the template in the Atlas scene, rolls the saves and applies the damage.', 'Coloca la plantilla en la escena de Atlas, tira las salvaciones y aplica el daño.', 'Размещает шаблон в сцене Atlas, кидает спасброски и применяет урон.');
        for (const t of ['pointerdown', 'mousedown']) b.addEventListener(t, (ev) => ev.stopPropagation());
        b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); this.castFromSheet(file, spell); });
        tr.appendChild(b);
      }
    }
  }
  castFromSheet(file, spell) {
    const views = this.atlasViews();
    let view = null, tok = null;
    const pref = this.activeAtlasView();
    for (const v of [pref, ...views].filter(Boolean)) {
      const t = Object.values(v.store.getState().objects?.tokens ?? {}).find((x) => x.statblockPath === file.path);
      if (t) { view = v; tok = t; break; }
    }
    if (!view) view = pref;
    if (!view) { new Notice(L('Atlas Combat Companion: open an Atlas scene first.', 'Atlas Combat Companion: abre primero la escena de Atlas.', 'Atlas Combat Companion: сначала откройте сцену Atlas.')); return; }
    this.app.workspace.revealLeaf(view.leaf);
    this.app.workspace.setActiveLeaf(view.leaf, { focus: true });
    if (tok) { try { view.store.getState().setSelection([tok.id]); } catch (e) {} }
    this.startAoE(view, { ...spell, caster: tok?.name ?? file.basename });
  }

  applyHeal(view, tok, amount, label) {
    const res = this.changeHP(view, tok.id, amount);
    this.addCard(`💚 <b>${esc(label)}</b><br>${res}`, 'is-heal');
  }
  /** Rolls with Atlas' dice (animation + log). Returns {total, values, formula} or null. */
  atlasRoll(view, formula, src, label) {
    if (this.settings.atlasDice === false) return null;
    let dice = null;
    try { dice = view.serviceManager?.getToolController?.()?.getDiceTool?.(); } catch (e) {}
    if (!dice?.rollDice) return null;
    this.rollingOwn = true;
    try {
      const r = dice.rollDice(formula, { type: 'statblock', acc: true, tokenId: src?.tokenId, statblockPath: src?.statblockPath, tokenName: src?.tokenName, tokenImagePath: src?.tokenImagePath, abilityName: label });
      if (!r || typeof r.total !== 'number') return null;
      const values = (r.rolls ?? []).map((x) => (typeof x === 'number' ? x : x?.value ?? x?.result)).filter((x) => typeof x === 'number');
      return { total: r.total, values, formula: r.formula ?? formula };
    } catch (e) { console.warn('[Atlas Combat Companion] could not roll with Atlas dice', e); return null; }
    finally { this.rollingOwn = false; }
  }
  logRoll(view, { formula, total, rolls, label, src, mod }) {
    if (!this.settings.logToAtlas) return;
    try {
      view.store.getState().addDiceLogEntry({
        id: OWN_ROLL + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
        timestamp: Date.now(), formula, rolls: (rolls ?? []).map(({ die, value, max }) => ({ die, value, max })),
        modifiers: mod ?? 0, total, crit: null, player: 'DM',
        source: { type: 'statblock', tokenId: src?.tokenId, statblockPath: src?.statblockPath, tokenName: src?.tokenName, tokenImagePath: src?.tokenImagePath, abilityName: label },
      });
    } catch (e) { console.warn('[Atlas Combat Companion] could not write to the dice log', e); }
  }

  // ───── damage / heal by hand ─────
  openAdjust(view, ids) {
    view = view ?? this.activeAtlasView();
    if (!view) { new Notice(L('Atlas Combat Companion: open an Atlas scene.', 'Atlas Combat Companion: abre una escena de Atlas.', 'Atlas Combat Companion: откройте сцену Atlas.')); return; }
    const selected = view.store.getState().selectedIds ?? [];
    const list = Array.isArray(ids) && ids.length ? ids : selected;
    if (!list.length) { new Notice(L('Atlas Combat Companion: select one or more tokens first.', 'Atlas Combat Companion: selecciona uno o más tokens primero.', 'Atlas Combat Companion: сначала выберите один или несколько токенов.')); return; }
    new AdjustModal(this.app, this, view, list).open();
  }

  // ───── areas of effect ─────
  openAoE(view) {
    view = view ?? this.activeAtlasView();
    if (!view) { new Notice(L('Atlas Combat Companion: open an Atlas scene.', 'Atlas Combat Companion: abre una escena de Atlas.', 'Atlas Combat Companion: откройте сцену Atlas.')); return; }
    new AoEModal(this.app, this, view).open();
  }
  startAoE(view, spell) {
    const st = view.store.getState();
    const prevTool = { ...st.measureTool };
    const prevActive = st.activeTool;
    const before = new Set(Object.keys(st.objects?.measures ?? {}));
    const shapeName = { circle: L('circle', 'círculo', 'круг'), cone: L('cone', 'cono', 'конус'), square: L('cube', 'cubo', 'куб'), line: L('line', 'línea', 'линия') }[spell.shape];
    const p = {
      kind: 'aoe-place', view, spell, before, prevTool, prevActive,
      message: `🔥 ${spell.name}: ${L(`${spell.size}-foot ${shapeName}. Draw the template on the map (click the origin and drag towards where it points).`, `${shapeName} de ${spell.size} pies. Dibuja la plantilla en el mapa (clic en el origen y arrastra hacia donde apunta).`, `${shapeName} ${spell.size} футов. Нарисуйте шаблон на карте (клик по началу и перетащите туда, куда он направлен).`)}`,
      onCancel: () => {
        window.clearTimeout(p.settle);
        if (p.upHandler) { document.removeEventListener('pointerup', p.upHandler, true); document.removeEventListener('mouseup', p.upHandler, true); }
        this.restoreTool(view, prevTool, prevActive);
      },
    };
    this.setPending(p);
    st.setMeasureTool({ mode: spell.shape, keep: true });
    st.setActiveTool('measure');
  }
  restoreTool(view, prevTool, prevActive) {
    try {
      const st = view.store.getState();
      if (prevTool) st.setMeasureTool({ mode: prevTool.mode, keep: prevTool.keep });
      st.setActiveTool(prevActive && prevActive !== 'measure' ? prevActive : 'move');
    } catch (e) {}
  }
  onMeasures(view, measures) {
    // Atlas creates the template on press and keeps changing it while you drag:
    // wait until the mouse is released (or it stops changing) before using it.
    const p = this.pending;
    const id = Object.keys(measures).find((k) => !p.before.has(k));
    if (!id) return;
    p.seenId = id;
    window.clearTimeout(p.settle);
    p.settle = window.setTimeout(() => this.finishPlacement(view, p), 1500);
    if (!p.upHandler) {
      p.upHandler = () => window.setTimeout(() => this.finishPlacement(view, p), 120);
      document.addEventListener('pointerup', p.upHandler, true);
      document.addEventListener('mouseup', p.upHandler, true);
    }
  }
  finishPlacement(view, p) {
    if (this.pending !== p || p.done) return;
    const measures = view.store.getState().objects?.measures ?? {};
    const ids = Object.keys(measures).filter((k) => !p.before.has(k));
    const id = ids[ids.length - 1];
    const m = id ? measures[id] : null;
    if (!m?.points || m.points.length < 2) return;
    p.done = true;
    window.clearTimeout(p.settle);
    if (p.upHandler) { document.removeEventListener('pointerup', p.upHandler, true); document.removeEventListener('mouseup', p.upHandler, true); }
    window.clearTimeout(p.timer);
    const st = view.store.getState();
    // Snap to the spell's exact size (keeping origin and direction)
    const grid = st.grid ?? {}; const cell = grid.size || 70; const unit = grid.unitDistance || 5;
    const px = (p.spell.size / unit) * cell;
    const [a, b] = m.points; const dx = b.x - a.x, dy = b.y - a.y; const len = Math.hypot(dx, dy) || 1;
    const nb = { x: a.x + (dx / len) * px, y: a.y + (dy / len) * px };
    const patch = { points: [a, nb] };
    if (p.spell.shape === 'line') patch.width = ((p.spell.width || 5) / unit) * cell;
    try { st.patchObject('measures', id, patch); } catch (e) { console.warn('[Atlas Combat Companion] could not resize the template', e); }
    this.restoreTool(view, p.prevTool, p.prevActive);
    this.pending = null;
    window.setTimeout(() => this.confirmAoE(view, p.spell, id), 250);
  }
  tokensInMeasure(view, id) {
    const st = view.store.getState();
    const m = st.objects?.measures?.[id];
    const toks = st.objects?.tokens ?? {};
    try {
      const measureRenderer = view.renderer?.getMeasureRenderer?.() ?? view.renderer?.measureRenderer;
      const ids = measureRenderer?.tokensIn?.(id);
      if (Array.isArray(ids)) {
        // Atlas leaves out hidden tokens (meant for the player view): the GM wants them in.
        const out = new Set(ids.filter((x) => toks[x]));
        for (const t of Object.values(toks)) if ((t.isHidden || t.hidden) && !out.has(t.id) && pointInShape(m, t, st)) out.add(t.id);
        return [...out];
      }
    } catch (e) { console.warn('[Atlas Combat Companion] Atlas tokensIn failed, using own geometry', e); }
    return Object.values(toks).filter((t) => pointInShape(m, t, st)).map((t) => t.id);
  }
  // Visual effect Atlas already ships for templates (fire, frost, lightning, mist, radiance, shadow)
  aoeEffect(spell) {
    const t = norm(spell.type ?? '') + ' ' + norm(spell.name ?? '');
    if (/fuego|fire|llama|flame|ardient|burn|огон|плам|горящ/.test(t)) return 'fire';
    if (/frio|cold|hielo|ice|escarcha|frost|холод|оледен|мороз|ледя/.test(t)) return 'frost';
    if (/relampago|rayo|lightning|electric|trueno|thunder|молн|электрич|гром/.test(t)) return 'lightning';
    if (/radiante|radiant|sagrad|sacred|holy|излуч|лучезар|свет|священ/.test(t)) return 'radiance';
    if (/necrotic|oscur|dark|sombra|shadow|некро|тьм|темн|мрак|тень/.test(t)) return 'shadow';
    if (/veneno|poison|acido|acid|niebla|fog|nube|cloud|bruma|mist|яд|отрав|кисло|туман|облак|дым/.test(t)) return 'mist';
    return null;
  }
  confirmAoE(view, spell, measureId) {
    const st = view.store.getState();
    const fx = this.aoeEffect(spell);
    const FX_COLOR = { fire: '#ec7500', frost: '#8ad1f8', lightning: '#086ddd', mist: '#ffffff', radiance: '#e0ac00', shadow: '#7852ee' };
    if (fx) try { st.patchObject('measures', measureId, { effect: fx, color: FX_COLOR[fx] }); } catch (e) {}
    const toks = st.objects?.tokens ?? {};
    const ids = this.tokensInMeasure(view, measureId).filter((id) => toks[id]?.kind !== 'prop');
    const box = document.createElement('div');
    box.className = 'acc-aoe-list';
    const checks = [];
    if (!ids.length) box.createDiv({ text: L('No tokens inside. Move the template with Atlas or cancel.', 'No hay tokens dentro. Mueve la plantilla con Atlas o cancela.', 'Внутри нет токенов. Переместите шаблон в Atlas или отмените.') });
    else box.createDiv({ cls: 'acc-muted', text: L('Checked = caught in the area (they roll the save and take damage).', 'Marcados = reciben el área (tiran salvación y daño).', 'Отмечены = попадают в область (кидают спасбросок и получают урон).') });
    for (const id of ids) {
      const lab = box.createDiv({ cls: 'acc-aoe-row' });
      const hp = this.hpOf(toks[id]);
      const cb = lab.createEl('input', { type: 'checkbox' }); cb.checked = !hp || hp.current > 0 || !(hp.max > 0);
      cb.title = L('Uncheck only who should NOT be affected', 'Desmarca solo a quien NO deba recibir el área', 'Снимите отметку только с тех, кто НЕ должен получить область');
      lab.createSpan({ text: ' ' + toks[id].name + (hp && hp.max > 0 ? ` (${L('HP', 'PG', 'ОЗ')} ${hp.current}/${hp.max})` : '') });
      checks.push({ id, cb });
    }
    const go = box.createEl('button', { text: L('Confirm and roll', 'Confirmar y tirar', 'Подтвердить и бросить'), cls: 'mod-cta' });
    const recheck = box.createEl('button', { text: L('Recount', 'Recontar', 'Пересчитать') });
    const p = {
      kind: 'aoe-confirm', view, spell, measureId, extraEl: box,
      message: `🔥 ${spell.name}: ${ids.length} ${L('token(s) inside.', 'token(s) dentro.', 'токен(ов) внутри.')} ${spell.save >= 0 && spell.dc ? L(`${abilName(spell.save)} save DC ${spell.dc}`, `Salvación de ${abilName(spell.save)} CD ${spell.dc}`, `СЛ ${spell.dc} спасбросок ${abilName(spell.save)}`) : ''}`,
      onCancel: () => { if (this.settings.removeTemplate) try { view.store.getState().removeObjects([measureId]); } catch (e) {} },
    };
    go.onclick = () => {
      const chosen = checks.filter((c) => c.cb.checked).map((c) => c.id);
      window.clearTimeout(p.timer); this.pending = null;
      this.resolveAoE(view, spell, chosen, measureId);
      this.renderOverlays();
    };
    recheck.onclick = () => { window.clearTimeout(p.timer); this.pending = null; this.confirmAoE(view, spell, measureId); };
    this.setPending(p);
  }
  // Burst: the template grows from its origin with a flash (visual only)
  explode(view, measureId, fx) {
    const st = view.store.getState();
    const m = st.objects?.measures?.[measureId];
    if (!m?.points || m.points.length < 2) return;
    const full = m.points.map((p) => ({ ...p }));
    const a = full[0];
    const t0 = performance.now(), D = 600;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / D);
      const e = Math.max(0.04, 1 - Math.pow(1 - k, 3));
      try { view.store.getState().patchObject('measures', measureId, { points: full.map((p, i) => (i === 0 ? p : { ...p, x: a.x + (p.x - a.x) * e, y: a.y + (p.y - a.y) * e })) }); } catch (er) { return; }
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    try {
      const vp = view.renderer?.getViewportInstance?.(); const cv = view.renderer?.getCanvasElement?.();
      if (!vp || !cv) return;
      const g = vp.toGlobal({ x: a.x, y: a.y }), ge = vp.toGlobal({ x: full[1].x, y: full[1].y });
      const shape = m.shape ?? m.mode;
      const r = shape === 'circle' ? Math.hypot(ge.x - g.x, ge.y - g.y) : Math.hypot(ge.x - g.x, ge.y - g.y) * 0.5;
      const cr = cv.getBoundingClientRect(), hr = view.containerEl.getBoundingClientRect();
      const cx = shape === 'circle' ? g.x : (g.x + ge.x) / 2, cy = shape === 'circle' ? g.y : (g.y + ge.y) / 2;
      const el = document.createElement('div');
      el.className = 'acc-burst acc-burst-' + (fx || 'fire');
      el.style.left = (cr.left - hr.left + cx - r) + 'px';
      el.style.top = (cr.top - hr.top + cy - r) + 'px';
      el.style.width = el.style.height = 2 * r + 'px';
      view.containerEl.appendChild(el);
      setTimeout(() => el.remove(), 1200);
    } catch (er) {}
  }
  resolveAoE(view, spell, ids, measureId) {
    const st = view.store.getState();
    const fx0 = this.aoeEffect(spell);
    if (fx0 && this.settings.explode !== false) this.explode(view, measureId, fx0);
    const toks = st.objects?.tokens ?? {};
    const dmgF = spell.damage ? parseFormula(spell.damage) : null;
    const dtype = spell.type ? (DAMAGE_TYPES[norm(spell.type)] ?? spell.type) : null;
    let dmg = null; let usedAtlas = false;
    if (spell.bridgeDmg != null) {
      // Оба/LSS: урон уже пришёл из LSS — используем его, кости не бросаем
      dmg = { rolls: [], total: Math.max(0, +spell.bridgeDmg), maxExtra: 0, mod: dmgF ? dmgF.mod : 0 };
    } else if (dmgF && dmgF.dice.length + Math.abs(dmgF.mod) > 0) {
      // Atlas / нативный путь: CC бросает сам (без изменений)
      const casterTok = Object.values(toks).find((t) => t.name === spell.caster);
      const a = this.atlasRoll(view, formulaText(dmgF).replace(/\s+/g, ''), { tokenId: casterTok?.id, statblockPath: casterTok?.statblockPath, tokenName: spell.caster, tokenImagePath: casterTok?.imagePath }, `${spell.name} · ${L('damage', 'daño', 'урон')}${dtype ? ' ' + typeLabel(dtype) : ''}`);
      if (a) { usedAtlas = true; dmg = { rolls: [], total: Math.max(0, a.total), maxExtra: 0, mod: dmgF.mod, atlasValues: a.values }; }
      else dmg = rollFormula(dmgF);
    }
    const rest = () => {
      const lines = [];
      if (dmg) lines.push(`${L('Damage', 'Daño', 'Урон')} ${formulaText(dmgF)}${dtype ? ' ' + esc(typeLabel(dtype)) : ''}: ${rollText(dmg)} = <b>${dmg.total}</b>${spell.half ? L(' (half on a save)', ' (mitad si salva)', ' (половина при спасброске)') : ''}`);
      for (const id of ids) {
        const t = toks[id]; if (!t) continue;
        let txt = esc(t.name) + ': ';
        let saved = false;
        if (spell.save >= 0 && spell.dc) {
          if (spell.bridgeSave && this.isCharacter(t.statblockPath)) {
            // Оба/LSS + игрок: спас из LSS приходит асинхронно; урон для этой цели применит applyAoESave.
            this.pendingAoESaves = this.pendingAoESaves || {};
            this.pendingAoESaves[t.id] = { spell, saved: null };
            txt += L('спасбросок в LSS — ожидание…', 'salva en LSS — esperando…', 'спасбросок в LSS — ожидание…');
            lines.push(txt);
            continue;
          }
          const fm = fmOf(this.app, t.statblockPath);
          const bonus = saveBonus(fm, spell.save);
          const d = rnd(20); const tot = d + bonus;
          saved = tot >= spell.dc;
          txt += `${L('save', 'salva', 'спасбросок')} ${d}${bonus ? sgn(bonus) : ''} = ${tot} → ${saved ? L('<b>success</b>', '<b>éxito</b>', '<b>успех</b>') : L('<b>fail</b>', '<b>fallo</b>', '<b>провал</b>')}`;
          if (!fm) txt += L(' (no statblock: bonus 0)', ' (sin ficha: bono 0)', ' (нет статблока: бонус 0)');
        }
        if (dmg) {
          const tfm = fmOf(this.app, t.statblockPath);
          let amount = 0; let handled = false;
          if (spell.bridgeDmg != null && Array.isArray(spell.damageParts) && spell.damageParts.length) {
            const calc = applyDamageParts(tfm, spell.damageParts);
            if (calc) {
              amount = saved ? (spell.half ? Math.floor(calc.total / 2) : 0) : calc.total;
              if (calc.detail) txt += ` · ${calc.detail}`;
              handled = true;
            }
          }
          if (!handled) {
            const base = saved ? (spell.half ? Math.floor(dmg.total / 2) : 0) : dmg.total;
            const mm = damageMultiplier(tfm, dtype);
            amount = applyMult(base, mm);
            if (mm.note && base > 0) txt += ` · ${mm.note}: ${base} → ${amount}`;
          }
          if (amount > 0) txt += ' · ' + this.changeHP(view, id, -amount).replace(esc(t.name) + ': ', '');
          else txt += L(' · no damage', ' · sin daño', ' · без урона');
        } else if (!saved && spell.effect) txt += ' · ' + esc(spell.effect);
        lines.push(txt);
      }
      if (!ids.length) lines.push(L('<i>No tokens checked: no damage applied.</i>', '<i>Ningún token marcado: no se ha aplicado daño.</i>', '<i>Ни один токен не отмечен: урон не применён.</i>'));
      if (dmg && !usedAtlas) this.logRoll(view, { formula: formulaText(dmgF), total: dmg.total, rolls: dmg.rolls, label: spell.name, src: { tokenName: spell.caster } });
      const awaiting = Object.keys(this.pendingAoESaves || {}).length;
      if (awaiting && spell.bridgeSave) {
        lines.push(L(`<i>${awaiting} токен(ов): бросьте их спасбросок в LSS (СЛ ${spell.dc}).</i>`, `<i>${awaiting} token(s): tirad su salvación en LSS (CD ${spell.dc}).</i>`, `<i>${awaiting} token(s): roll their save in LSS (DC ${spell.dc}).</i>`));
      }
      this.addCard(`🔥 <b>${esc(spell.name)}</b>${spell.dc ? ` · ${L('DC', 'CD', 'СЛ')} ${spell.dc} ${abilName(spell.save)}` : ''}<br>${lines.join('<br>')}`, 'is-aoe');
    };
    if (usedAtlas) setTimeout(() => { try { rest(); } catch (e) { console.error('[Atlas Combat Companion]', e); } }, this.settings.diceDelay ?? 1200); else rest();
    if (this.settings.removeTemplate) setTimeout(() => { try { view.store.getState().removeObjects([measureId]); } catch (e) {} }, fx0 ? 4000 : 0);
  }
};

/** Diameter of a token in cells: Atlas stores a size multiplier (`size`), diameter = 2*size-1 (Tiny .75 → .5, Large 1.5 → 2). */
function tokenDiameterCells(size) {
  const mult = { tiny: 0.75, small: 0.875, medium: 1, large: 1.5, huge: 2, gargantuan: 2.5 }[String(size ?? '').toLowerCase()] ?? (Number(size) || 1);
  return Math.max(0.5, 2 * mult - 1);
}

// Fallback geometry (in case Atlas doesn't expose tokensIn): does the token touch the template?
function pointInShape(m, tok, st) {
  if (!m?.points || m.points.length < 2) return false;
  const cell = st.grid?.size || 70;
  const sizeCells = tokenDiameterCells(tok.size);
  const half = (sizeCells * cell) / 2 * 0.9;
  const pts = [];
  for (const ox of [-1, 0, 1]) for (const oy of [-1, 0, 1]) pts.push({ x: tok.x + ox * half, y: tok.y + oy * half });
  const [a, b] = m.points; const dx = b.x - a.x, dy = b.y - a.y; const Ln = Math.hypot(dx, dy); if (!Ln) return false;
  const ux = dx / Ln, uy = dy / Ln;
  const inside = (p) => {
    const px = p.x - a.x, py = p.y - a.y; const along = px * ux + py * uy; const across = Math.abs(-px * uy + py * ux);
    switch (m.shape ?? m.mode ?? m.kind ?? m.type) {
      case 'circle': return Math.hypot(px, py) <= Ln + 1;
      case 'cone': { const d = Math.hypot(px, py); if (d > Ln + 1 || d === 0) return d === 0; return Math.acos(Math.max(-1, Math.min(1, along / d))) <= (53.13 / 2) * Math.PI / 180 + 1e-6; }
      case 'square': return along >= -1 && along <= Ln + 1 && across <= Ln / 2 + 1;
      case 'line': return along >= -1 && along <= Ln + 1 && across <= (m.width ?? cell) / 2 + 1;
      default: return false;
    }
  };
  return pts.some(inside);
}

// ───────────────────────── modals ─────────────────────────
function presets() {
  return [
    { name: L('Fireball', 'Bola de fuego', 'Огненный шар'), shape: 'circle', size: 20, save: 1, dc: 15, damage: '8d6', type: 'fire', half: true },
    { name: L('Burning Hands', 'Manos ardientes', 'Огненные ладони'), shape: 'cone', size: 15, save: 1, dc: 13, damage: '3d6', type: 'fire', half: true },
    { name: L('Thunderwave', 'Onda atronadora', 'Волна грома'), shape: 'square', size: 15, save: 2, dc: 13, damage: '2d8', type: 'thunder', half: true },
    { name: L('Lightning Bolt', 'Relámpago', 'Молния'), shape: 'line', size: 100, width: 5, save: 1, dc: 15, damage: '8d6', type: 'lightning', half: true },
    { name: L('Cone of Cold', 'Cono de frío', 'Конус холода'), shape: 'cone', size: 60, save: 2, dc: 17, damage: '8d8', type: 'cold', half: true },
    { name: L('Sleep', 'Dormir', 'Сон'), shape: 'circle', size: 5, save: 4, dc: 13, damage: '', half: false, effect: L('Incapacitated', 'Incapacitado', 'Недееспособен') },
    { name: L('Grease', 'Grasa', 'Скользкое масло'), shape: 'square', size: 10, save: 1, dc: 13, damage: '', half: false, effect: L('Prone', 'Derribado', 'Сбит с ног') },
  ];
}

class AoEModal extends Modal {
  constructor(app, plugin, view) { super(app); this.plugin = plugin; this.view = view; }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('acc-modal');
    contentEl.createEl('h3', { text: L('Area of effect', 'Área de efecto', 'Область эффекта') });
    const st = this.view.store.getState();
    const toks = st.objects?.tokens ?? {};
    const sel = (st.selectedIds ?? []).map((i) => toks[i]).find(Boolean);
    const options = [];
    if (sel?.statblockPath) {
      const fm = fmOf(this.app, sel.statblockPath);
      for (const k of ABILITY_LISTS) for (const a of fm?.[k] ?? []) { const s = aoeFromAbility(a, fm); if (s) options.push({ ...s, from: sel.name }); }
    }
    for (const p of presets()) options.push({ ...p, from: L('Preset', 'Plantilla', 'Шаблон') });
    const spell = { ...options[0], caster: sel?.name ?? '' };
    const fields = {};
    const fill = (s) => {
      Object.assign(spell, s);
      fields.name.setValue(s.name); fields.shape.setValue(s.shape); fields.size.setValue(String(s.size));
      fields.save.setValue(String(s.save ?? -1)); fields.dc.setValue(s.dc ? String(s.dc) : ''); fields.damage.setValue(s.damage ?? '');
      fields.type.setValue(s.type ?? ''); fields.half.setValue(!!s.half); fields.effect.setValue(s.effect ?? '');
    };
    new Setting(contentEl).setName(L('Spell or trait', 'Conjuro o rasgo', 'Заклинание или способность')).setDesc(sel ? L(`Includes the areas in ${sel.name}'s statblock (selected token).`, `Incluye las áreas de la ficha de ${sel.name} (token seleccionado).`, `Включает области из статблока ${sel.name} (выбранный токен).`) : L('Select a token first to see the areas in its statblock.', 'Selecciona antes un token para ver las áreas de su ficha.', 'Сначала выберите токен, чтобы увидеть области его статблока.'))
      .addDropdown((d) => { options.forEach((o, i) => d.addOption(String(i), `${o.name} · ${o.from}`)); d.onChange((v) => fill(options[+v])); });
    new Setting(contentEl).setName(L('Name', 'Nombre', 'Название')).addText((t) => { fields.name = t; t.onChange((v) => (spell.name = v)); });
    new Setting(contentEl).setName(L('Shape', 'Forma', 'Форма')).addDropdown((d) => { fields.shape = d; d.addOptions({ circle: L('Circle / sphere (radius)', 'Círculo / esfera (radio)', 'Круг / сфера (радиус)'), cone: L('Cone (length)', 'Cono (longitud)', 'Конус (длина)'), square: L('Cube (side)', 'Cubo (lado)', 'Куб (сторона)'), line: L('Line (length, 5 ft wide)', 'Línea (longitud, 5 pies de ancho)', 'Линия (длина, 5 футов шириной)') }); d.onChange((v) => (spell.shape = v)); });
    new Setting(contentEl).setName(L('Size (feet)', 'Tamaño (pies)', 'Размер (футы)')).addText((t) => { fields.size = t; t.inputEl.type = 'number'; t.onChange((v) => (spell.size = +v)); });
    new Setting(contentEl).setName(L('Saving throw', 'Salvación', 'Спасбросок')).addDropdown((d) => { fields.save = d; d.addOption('-1', L('No save', 'Sin salvación', 'Без спасброска')); ABIL.forEach((a, i) => d.addOption(String(i), abilName(i))); d.onChange((v) => (spell.save = +v)); });
    new Setting(contentEl).setName(L('DC', 'CD', 'СЛ')).addText((t) => { fields.dc = t; t.inputEl.type = 'number'; t.onChange((v) => (spell.dc = +v || null)); });
    new Setting(contentEl).setName(L('Damage', 'Daño', 'Урон')).setDesc(L('Formula, e.g. 8d6. Empty if it deals no damage.', 'Fórmula, p. ej. 8d6. Vacío si no hace daño.', 'Формула, напр. 8d6. Пусто, если урона нет.')).addText((t) => { fields.damage = t; t.onChange((v) => (spell.damage = v)); });
    new Setting(contentEl).setName(L('Damage type', 'Tipo de daño', 'Тип урона')).setDesc(L('For resistances and immunities (fire, cold, thunder…).', 'Para resistencias e inmunidades (fuego, frío, trueno…).', 'Для сопротивлений и иммунитетов (огонь, холод, гром…).')).addText((t) => { fields.type = t; t.onChange((v) => (spell.type = v)); });
    new Setting(contentEl).setName(L('Half damage on a save', 'Mitad de daño si salva', 'Половина урона при спасброске')).addToggle((t) => { fields.half = t; t.onChange((v) => (spell.half = v)); });
    new Setting(contentEl).setName(L('Effect on a failed save', 'Efecto si falla', 'Эффект при провале спасброска')).setDesc(L('Only noted (e.g. Incapacitated).', 'Solo se anota (p. ej. Incapacitado).', 'Только фиксируется (напр. Недееспособен).')).addText((t) => { fields.effect = t; t.onChange((v) => (spell.effect = v)); });
    fill(options[0]);
    new Setting(contentEl).addButton((b) => b.setButtonText(L('Place on the map', 'Colocar en el mapa', 'Разместить на карте')).setCta().onClick(() => {
      if (!(spell.size > 0)) { new Notice(L('Enter a size in feet.', 'Pon un tamaño en pies.', 'Введите размер в футах.')); return; }
      this.close(); this.plugin.startAoE(this.view, { ...spell });
    }));
  }
  onClose() { this.contentEl.empty(); }
}

class AdjustModal extends Modal {
  constructor(app, plugin, view, ids) { super(app); this.plugin = plugin; this.view = view; this.ids = ids; }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('acc-modal');
    const toks = this.view.store.getState().objects?.tokens ?? {};
    contentEl.createEl('h3', { text: L('Damage or heal', 'Dañar o curar', 'Урон или лечение') });
    contentEl.createDiv({ text: this.ids.map((i) => toks[i]?.name).filter(Boolean).join(', '), cls: 'acc-muted' });
    let val = '';
    new Setting(contentEl).setName(L('Amount or formula', 'Cantidad o fórmula', 'Величина или формула')).setDesc(L('A number or dice (e.g. 2d4+2).', 'Número o dados (p. ej. 2d4+2).', 'Число или кости (напр. 2d4+2).')).addText((t) => { t.onChange((v) => (val = v)); setTimeout(() => t.inputEl.focus(), 30); });
    let dtype = '';
    new Setting(contentEl).setName(L('Damage type (optional)', 'Tipo de daño (opcional)', 'Тип урона (необязательно)')).setDesc(L('Applies resistances, vulnerabilities and immunities.', 'Aplica resistencias, vulnerabilidades e inmunidades.', 'Применяет сопротивления, уязвимости и иммунитеты.')).addText((t) => t.setPlaceholder(L('fire, slashing…', 'fuego, cortante…', 'огонь, рубящий…')).onChange((v) => (dtype = v)));
    const run = (sign) => {
      const p = parseFormula(val); if (!p) { new Notice(L('Enter a number or a formula.', 'Escribe un número o una fórmula.', 'Введите число или формулу.')); return; }
      const r = rollFormula(p); const lines = [];
      const ty = dtype.trim() ? (DAMAGE_TYPES[norm(dtype)] ?? dtype.trim()) : null;
      for (const id of this.ids) {
        if (!toks[id]) continue;
        if (sign < 0 && ty) {
          const m = damageMultiplier(fmOf(this.app, toks[id].statblockPath), ty);
          const amt = applyMult(r.total, m);
          lines.push((m.note ? m.note + ': ' + r.total + ' → ' + amt + ' · ' : '') + this.plugin.changeHP(this.view, id, -amt));
        } else lines.push(this.plugin.changeHP(this.view, id, sign * r.total));
      }
      this.plugin.addCard(`${sign < 0 ? L('💥 Damage', '💥 Daño', '💥 Урон') : L('💚 Healing', '💚 Curación', '💚 Лечение')} ${p.dice.length ? formulaText(p) + ' ' + rollText(r) + ' = ' : ''}<b>${r.total}</b><br>${lines.join('<br>')}`, sign < 0 ? 'is-hit' : 'is-heal');
      this.close();
    };
    new Setting(contentEl)
      .addButton((b) => b.setButtonText(L('Damage', 'Dañar', 'Урон')).setWarning().onClick(() => run(-1)))
      .addButton((b) => b.setButtonText(L('Heal', 'Curar', 'Лечить')).setCta().onClick(() => run(1)))
      .addButton((b) => b.setButtonText(L('Temp HP', 'PG temporales', 'Вр. ОЗ')).onClick(() => {
        const p = parseFormula(val); if (!p) { new Notice(L('Enter a number or a formula.', 'Escribe un número o una fórmula.', 'Введите число или формулу.')); return; }
        const r = rollFormula(p); const lines = [];
        for (const id of this.ids) {
          if (!toks[id]) continue;
          const now = this.plugin.getTemp(this.view, id);
          const n = Math.max(now, r.total); // they don't stack: keep the higher
          this.plugin.setTemp(this.view, id, n);
          lines.push(`${esc(toks[id].name)}: ${L('temp HP', 'PG temporales', 'вр. ОЗ')} ${now} → <b>${n}</b>`);
        }
        this.plugin.addCard(`🛡 ${L('Temp HP', 'PG temporales', 'Вр. ОЗ')} <b>${r.total}</b> ${L("(they don't stack)", '(no se acumulan)', '(не складываются)')}<br>${lines.join('<br>')}`, 'is-heal');
        this.close();
      }));
  }
  onClose() { this.contentEl.empty(); }
}

class FeedbackModal extends Modal {
  constructor(app, manifest) {
    super(app);
    this.manifest = manifest || {};
    this.type = 'bug';
    this.title = '';
    this.description = '';
    this.steps = '';
    this.includeEnvironment = true;
    this.environment = feedbackEnvironment(app, this.manifest);
    this.descriptionSetting = null;
    this.stepsSetting = null;
    this.environmentSummary = null;
    this.environmentPre = null;
  }
  onOpen() {
    const { contentEl } = this;
    this.setTitle(L('Feedback', 'Comentarios', 'Обратная связь'));
    if (this.modalEl?.addClass) this.modalEl.addClass('acc-feedback-modal');
    contentEl.addClass('acc-modal');
    contentEl.createEl('p', { cls: 'acc-feedback-intro', text: L('Describe an error or suggest an improvement. After clicking “Open on GitHub”, a new issue page in the plugin repository opens with the fields filled in — check the text and press “Create issue”.', 'Describe un error o propón una mejora. Al pulsar «Abrir en GitHub» se abrirá la página de una nueva incidencia en el repositorio del plugin con los campos rellenos: revisa el texto y pulsa «Create issue».', 'Опишите ошибку или предложите улучшение. После нажатия «Открыть на GitHub» откроется страница нового обращения в репозитории плагина с заполненными полями — проверьте текст и нажмите «Create issue».') });
    new Setting(contentEl).setName(L('Request type', 'Tipo de solicitud', 'Тип обращения')).setClass('acc-feedback-field').addDropdown((d) => d.addOptions({ bug: L('Error or defect', 'Error o defecto', 'Ошибка или недоработка'), feature: L('Improvement request', 'Solicitud de mejora', 'Запрос на улучшение') }).setValue(this.type).onChange((v) => { this.type = v === 'feature' ? 'feature' : 'bug'; this.applyWording(); }));
    new Setting(contentEl).setName(L('Title', 'Título', 'Заголовок')).setDesc(L('A short summary — this becomes the GitHub issue title.', 'Resumen corto: será el título de la incidencia en GitHub.', 'Коротко о сути — это будет заголовком обращения на GitHub.')).setClass('acc-feedback-field').addText((t) => {
      t.inputEl.addClass('acc-feedback-input');
      t.inputEl.maxLength = 120;
      t.setPlaceholder(L('For example: damage is not applied to the target', 'Por ejemplo: el daño no se aplica al objetivo', 'Например: не применяется урон по цели')).onChange((v) => { this.title = v; });
    });
    this.descriptionSetting = this.createFeedbackTextarea(L('What happened?', '¿Qué ocurrió?', 'Что произошло?'), L('What did you do, what did you expect, and what happened instead?', '¿Qué hiciste, qué esperabas y qué ocurrió en realidad?', 'Что вы сделали, чего ожидали и что произошло вместо этого?'), 6, (v) => { this.description = v; });
    this.stepsSetting = this.createFeedbackTextarea(L('Steps to reproduce', 'Pasos para reproducir', 'Шаги воспроизведения'), L('Optional. Numbered steps help find the cause faster.', 'Opcional. Los pasos numerados ayudan a encontrar la causa más rápido.', 'Необязательно. Нумерованные шаги помогают быстрее найти причину.'), 5, (v) => { this.steps = v; });
    new Setting(contentEl).setName(L('Include environment details', 'Incluir datos del entorno', 'Приложить сведения об окружении')).setDesc(L('Recommended: plugin, Obsidian and Atlas VTT versions make the problem easier to reproduce. You can disable this — the details will not be included.', 'Recomendado: las versiones del plugin, Obsidian y Atlas VTT facilitan reproducir el problema. Puedes desactivarlo: los datos no se incluirán.', 'Желательно: по версиям плагина, Obsidian и Atlas VTT проще воспроизвести проблему. Можно отключить — тогда сведения не попадут в обращение.')).addToggle((t) => t.setValue(this.includeEnvironment).onChange((v) => { this.includeEnvironment = v; this.updateEnvironmentPreview(); }));
    const details = contentEl.createEl('details', { cls: 'acc-feedback-environment' });
    this.environmentSummary = details.createEl('summary');
    this.environmentPre = details.createEl('pre', { text: this.environment });
    this.updateEnvironmentPreview();
    const actions = contentEl.createDiv({ cls: 'acc-feedback-actions' });
    const copyButton = actions.createEl('button', { text: L('Copy report', 'Copiar informe', 'Скопировать отчёт') });
    copyButton.addEventListener('click', () => { void this.copyReport(); });
    const openButton = actions.createEl('button', { text: L('Open on GitHub', 'Abrir en GitHub', 'Открыть на GitHub'), cls: 'mod-cta' });
    openButton.addEventListener('click', () => this.openIssue());
  }
  onClose() { this.contentEl.empty(); }
  createFeedbackTextarea(name, desc, rows, onInput) {
    const setting = new Setting(this.contentEl).setName(name).setDesc(desc).setClass('acc-feedback-field');
    const area = setting.controlEl.createEl('textarea', { cls: 'acc-feedback-input', attr: { rows: String(rows) } });
    area.addEventListener('input', () => onInput(area.value));
    return setting;
  }
  updateEnvironmentPreview() {
    if (this.environmentSummary) {
      this.environmentSummary.setText(`${L('Environment details', 'Datos del entorno', 'Сведения об окружении')} ${this.includeEnvironment ? L('(will be attached)', '(se adjuntarán)', '(будут приложены)') : L('(will not be attached)', '(no se adjuntarán)', '(не будут приложены)')}`);
    }
    if (this.environmentPre) this.environmentPre.hidden = !this.includeEnvironment;
  }
  applyWording() {
    const bug = this.type === 'bug';
    this.descriptionSetting?.setName(bug ? L('What happened?', '¿Qué ocurrió?', 'Что произошло?') : L('What would you like to improve?', '¿Qué te gustaría mejorar?', 'Что хотелось бы улучшить?')).setDesc(bug ? L('What did you do, what did you expect, and what happened instead?', '¿Qué hiciste, qué esperabas y qué ocurrió en realidad?', 'Что вы сделали, чего ожидали и что произошло вместо этого?') : L('Describe the task or inconvenience this improvement would solve.', 'Describe la tarea o molestia que resolvería esta mejora.', 'Опишите задачу или неудобство, которое решит улучшение.'));
    this.stepsSetting?.setName(bug ? L('Steps to reproduce', 'Pasos para reproducir', 'Шаги воспроизведения') : L('How could it work?', '¿Cómo podría funcionar?', 'Как это могло бы работать?')).setDesc(bug ? L('Optional. Numbered steps help find the cause faster.', 'Opcional. Los pasos numerados ayudan a encontrar la causa más rápido.', 'Необязательно. Нумерованные шаги помогают быстрее найти причину.') : L('Optional. Describe the desired behaviour or interface.', 'Opcional. Describe el comportamiento o la interfaz deseada.', 'Необязательно. Опишите желаемое поведение или интерфейс.'));
  }
  validate() {
    if (!this.title.trim() || !this.description.trim()) {
      new Notice(L('Add a title and description first.', 'Añade primero un título y una descripción.', 'Сначала добавьте заголовок и описание.'));
      return null;
    }
    return { type: this.type, title: this.title, description: this.description, steps: this.steps, environment: this.includeEnvironment ? this.environment : '' };
  }
  async copyReport() {
    const report = this.validate();
    if (!report) return;
    try {
      await navigator.clipboard.writeText(formatFeedbackForClipboard(report));
      new Notice(L('Report copied — paste it into a GitHub issue.', 'Informe copiado: pégalo en una incidencia de GitHub.', 'Отчёт скопирован — вставьте его в обращение на GitHub.'));
    } catch (e) {
      new Notice(L('Could not copy the report to the clipboard.', 'No se pudo copiar el informe al portapapeles.', 'Не удалось скопировать отчёт в буфер обмена.'));
    }
  }
  openIssue() {
    const report = this.validate();
    if (!report) return;
    window.open(buildFeedbackIssueUrl(report), '_blank');
    new Notice(L('Opened GitHub: check the text and press “Create issue”.', 'GitHub abierto: revisa el texto y pulsa «Create issue».', 'Открыл GitHub: проверьте текст и нажмите «Create issue».'));
    this.close();
  }
}

// ───────────────────────── settings ─────────────────────────
class AccSettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const { containerEl: c } = this; c.empty();
    const s = this.plugin.settings; const save = () => this.plugin.saveSettings();
    c.createEl('p', { text: L('This plugin does not modify Atlas: it listens to its rolls and changes HP with the same actions Atlas uses. It relies on Atlas internals, so an Atlas update may break it. Disable it and Atlas works as before.', 'Este plugin no modifica Atlas: escucha sus tiradas y cambia los PG con sus mismas acciones. Usa partes internas de Atlas, así que una actualización de Atlas puede romperlo. Si lo desactivas, Atlas sigue igual.', 'Этот плагин не изменяет Atlas: он слушает его броски и меняет ОЗ теми же действиями, что использует Atlas. Он опирается на внутренности Atlas, поэтому обновление Atlas может его сломать. Если его отключить, Atlas работает как раньше.') });
    new Setting(c).setName(L('Language', 'Idioma', 'Язык')).setDesc(L('Reload the plugin after changing it.', 'Recarga el plugin después de cambiarlo.', 'Перезагрузите плагин после изменения.')).addDropdown((d) => d.addOptions({ auto: L('Same as Obsidian', 'Como Obsidian', 'Как в Obsidian'), en: 'English', es: 'Español', ru: 'Русский' }).setValue(s.language).onChange((v) => { s.language = v; save(); }));
    new Setting(c).setName(L('Targeted attacks', 'Ataques con objetivo', 'Атаки с целью')).setDesc(L('After an attack roll from a statblock, click the target: it is compared with its AC, damage is rolled and subtracted.', 'Tras una tirada de ataque de una ficha, clicas al objetivo y se compara con su CA, se tira el daño y se resta.', 'После броска атаки из статблока кликните по цели: результат сравнивается с её КЗ, бросается урон и вычитается.')).addToggle((t) => t.setValue(s.autoAttack).onChange((v) => { s.autoAttack = v; save(); }));
    new Setting(c).setName(L('Automatic healing', 'Curación automática', 'Автоматическое лечение')).setDesc(L('Rolls of traits that restore HP are added (to yourself, or to the token you click).', 'Las tiradas de rasgos que recuperan PG se suman (a uno mismo, o al token que clicas).', 'Броски способностей, восстанавливающих ОЗ, прибавляются (вам или токену, по которому кликнете).')).addToggle((t) => t.setValue(s.autoHeal).onChange((v) => { s.autoHeal = v; save(); }));
    new Setting(c).setName(L('Handle native statblock rolls in both/LSS mode', 'Procesar tiradas nativas de fichas en modo both/LSS', 'Обрабатывать нативные броски статблоков в режимах Оба/LSS')).setDesc(L('When ON, rolls you make from an Atlas statblock are also handled (attack/heal) while the LSS bridge "both"/"lss" mode is active. LSS-only rolls through the bridge are always handled.', 'ON: las tiradas desde una ficha de Atlas también se procesan (ataque/curación) con el modo puente LSS "both"/"lss". Las tiradas solo-LSS vía puente siempre se procesan.', 'При ВКЛ броски из статблока Atlas также обрабатываются (атака/лечение) в режимах моста «Оба»/«LSS». Броски только-LSS через мост обрабатываются всегда.')).addToggle((t) => t.setValue(s.nativeStatblocks).onChange((v) => { s.nativeStatblocks = v; save(); }));
    new Setting(c).setName(L('Critical hit rule', 'Regla de crítico', 'Правило критического попадания')).addDropdown((d) => d.addOptions({ double: L('Rules as written: roll twice the dice', 'Oficial: tirar el doble de dados', 'По правилам: бросать вдвое больше костей'), max: L('House rule: normal dice + extra dice at max', 'De la casa: dados normales + dados extra al máximo', 'Свой вариант: обычные кости + доп. кости по максимуму') }).setValue(s.critRule).onChange((v) => { s.critRule = v; save(); }));
    new Setting(c).setName(L('Versatile damage', 'Daño versátil', 'Урон универсального оружия')).setDesc(L('Which formula of a `1d8/1d10` entry is rolled.', 'Qué fórmula de `1d8/1d10` se tira.', 'Какая формула из записи `1d8/1d10` используется.')).addDropdown((d) => d.addOptions({ first: L('First formula (1d8)', 'Primera fórmula (1d8)', 'Первая формула (1d8)'), second: L('Second formula (1d10)', 'Segunda fórmula (1d10)', 'Вторая формула (1d10)') }).setValue(s.versatileDamage === 'second' ? 'second' : 'first').onChange((v) => { s.versatileDamage = v === 'second' ? 'second' : 'first'; save(); }));
    new Setting(c).setName(L("Roll damage with Atlas' animated dice", 'Tirar el daño con los dados animados de Atlas', 'Бросать урон анимированными костями Atlas')).addToggle((t) => t.setValue(s.atlasDice).onChange((v) => { s.atlasDice = v; save(); }));
    new Setting(c).setName(L('Burst effect on area spells', 'Efecto de explosión en las áreas', 'Эффект взрыва для областей')).addToggle((t) => t.setValue(s.explode).onChange((v) => { s.explode = v; save(); }));
    new Setting(c).setName(L('Remove the area template after resolving', 'Borrar la plantilla de área al resolver', 'Удалять шаблон области после разрешения')).addToggle((t) => t.setValue(s.removeTemplate).onChange((v) => { s.removeTemplate = v; save(); }));
    new Setting(c).setName(L("Write results to Atlas' dice log", 'Anotar en el registro de dados de Atlas', 'Записывать результаты в журнал бросков Atlas')).addToggle((t) => t.setValue(s.logToAtlas).onChange((v) => { s.logToAtlas = v; save(); }));
    new Setting(c).setName(L('Seconds to pick a target', 'Segundos para elegir objetivo', 'Секунд на выбор цели')).addText((t) => t.setValue(String(s.targetTimeout)).onChange((v) => { s.targetTimeout = Math.max(10, parseInt(v, 10) || 90); save(); }));
    new Setting(c).setName(L('Feedback', 'Comentarios', 'Обратная связь')).setHeading();
    new Setting(c).setName(L('Report an error or suggest an improvement', 'Informar de un error o proponer una mejora', 'Сообщить об ошибке или предложить улучшение')).setDesc(L('Opens a GitHub issue page in HarrowedSpectre/atlas-combat-companion-ru with the text filled in. Bugs get the bug label, improvement requests get enhancement.', 'Abre una página de nueva incidencia en HarrowedSpectre/atlas-combat-companion-ru con el texto relleno. Los errores reciben la etiqueta bug y las solicitudes de mejora enhancement.', 'Откроет страницу создания обращения в GitHub (HarrowedSpectre/atlas-combat-companion-ru) с заполненным текстом. Ошибка получает метку bug, запрос на улучшение — enhancement.')).addButton((b) => b.setButtonText(L('Feedback', 'Comentarios', 'Обратная связь')).setCta().onClick(() => new FeedbackModal(this.app, this.plugin.manifest).open()));
  }
}

module.exports.__test = { damagePartsFromDesc, damageMultiplier, applyDamageParts, typeList, parseFormula, rollFormula, healFromText, aoeFromAbility, saveBonus, findAbility, pointInShape, isAttack, buildFeedbackIssueUrl, formatFeedbackForClipboard, getAtlasVersion, feedbackEnvironment, resolveRefs, resolveNumber, evalArithmetic, acOf, tokenDiameterCells, setLang: (l) => { LANG = l; } };