# Atlas Combat Companion (RU) — история изменений / Changelog

## 0.3.6 - 2027-01-01

**RU**

- **@-ссылки статблоков:** `1d@dex`, `@str.mod`, `@save.dex`, `@cr`, `@prof`, `@level`, `@hp`, `@ac` и другие ссылки подставляются из frontmatter в формулы урона, лечения, AoE, КЗ, спасбросков и ОЗ.
- **Универсальное оружие (`1d8/1d10`):** поддерживаются обе формулы; в настройках выбирается первая или вторая (по умолчанию первая). Общий модификатор после пары применяется к обоим вариантам.
- **Публичный API Atlas:** панель плагина выводится через `views.overlayHost` (с запасным слоем), в меню токена добавлены «± ОЗ…» и «Область эффекта…» (`tokens.addMenuItem`), разбор формул идёт через `api.dice.rolls` (с regex-фолбэком), поиск токенов в шаблоне измерения использует публичный `getMeasureRenderer()`.
- **Обновления Atlas и интеграция:** регистрация в Atlas Update Hub через `api.companions.signIn`; обрабатываются события `atlas-vtt:api-ready` / `atlas-vtt:api-unload`.
- **DM screen:** кнопка «🔥 Кинуть на карту» в статблоках теперь работает и в DM screen / окне Atlas — статблок определяется по токену или кэшированному индексу заметок.
- **Полоса временных ОЗ:** размер и положение считаются по диаметру токена Atlas `2*size-1` (Tiny/Small/Medium/Large/Huge/Gargantuan); скрытые токены (`isHidden`) больше не показывают полосу.
- **Исправления разбора:** русские формулы лечения и названия способностей в спасбросках («восстанавливает…», «спасбросок Мудрости») теперь распознаются; неразрешённые `@`-ссылки не дают ложный урон; `acOf`, спасброски и ОЗ без полосы понимают вычисляемые значения.

**EN**

- **Statblock @-references:** `1d@dex`, `@str.mod`, `@save.dex`, `@cr`, `@prof`, `@level`, `@hp`, `@ac` and other references are substituted from frontmatter into damage, healing, AoE, AC, saving throw and HP formulas.
- **Versatile damage (`1d8/1d10`):** both formulas are supported; a setting chooses the first or second one (first by default). A shared modifier after the pair applies to both grips.
- **Atlas public API:** the plugin panel is shown through `views.overlayHost` (with fallback), token menu items "± HP…" and "Area of effect…" are added via `tokens.addMenuItem`, formula parsing uses `api.dice.rolls` (with regex fallback), and finding tokens inside a measurement uses the public `getMeasureRenderer()`.
- **Atlas updates and integration:** registration in the Atlas Update Hub via `api.companions.signIn`; `atlas-vtt:api-ready` / `atlas-vtt:api-unload` lifecycle events are handled.
- **DM screen:** the "🔥 Cast on the map" button in statblocks now works in the DM screen / Atlas view as well — the statblock is found via its token or the cached note index.
- **Temp HP bar:** size and position use the Atlas token diameter `2*size-1` (Tiny/Small/Medium/Large/Huge/Gargantuan); hidden tokens (`isHidden`) no longer show the bar.
- **Parsing fixes:** Russian healing wording and ability names in saving throws ("восстанавливает…", "спасбросок Мудрости") are now recognized; unresolved `@` references no longer produce false damage; `acOf`, saves and HP without a bar now understand computed values.

## 0.3.5 - 2026-12-27

**RU**

- Исправлено: после открытия или смены сцены Atlas плагин больше не принимает восстановленный из сцены журнал бросков (`diceLog`) за новые броски.
- Записи `diceLog`, загруженные вместе со сценой, считаются исходным состоянием.

**EN**

- Fixed: after opening or switching an Atlas scene the plugin no longer treats the roll log (`diceLog`) restored with the scene as new rolls.
- `diceLog` entries loaded together with the scene are treated as the initial state.

## 0.3.4 - 2026-12-27

**RU**

- Добавлена форма обратной связи в настройках: ошибка открывает GitHub Issue с меткой `bug`, запрос на улучшение — с меткой `enhancement`.
- Сведения об окружении можно отключать; добавлена проверка версии Atlas VTT.

**EN**

- Added a feedback form in settings: a bug report opens a GitHub Issue labelled `bug`, a feature request — labelled `enhancement`.
- Environment details can be disabled; an Atlas VTT version check was added.

## 0.3.3 - 2026-12-25

**RU**

- Применение типов урона по частям с сопротивлениями/уязвимостями/иммунитетами, временные HP из заклинаний, учёт оплаты заклинаний (ячейки, заряды, ритуалы), совместимость с мостом 0.5.0.

**EN**

- Per-part damage types with resistances/vulnerabilities/immunities, temporary HP from spells, spell payment accounting (slots, charges, rituals), compatibility with bridge 0.5.0.

## 0.3.2 - 2026-12-23

**RU**

- Проверка КЗ для пакета «атака + урон» из LSS.
- Поддержка нескольких попаданий из LSS (`hitDamages`).
- Учёт признака `crit` от моста.

**EN**

- AC check for the combined attack + damage package from LSS.
- Support for multiple hits from LSS (`hitDamages`).
- Handling of the `crit` flag from the bridge.

## 0.3.1 - 2026-12-17

**RU**

- Переименована настройка обработки нативных бросков статблоков (RU имя и описание).

**EN**

- Renamed the setting for handling native statblock rolls (RU name and description).

## 0.3.0 - 2026-12-16

**RU**

- Синхронизация с мостом: критические попадания и массовое лечение (до 6 целей).

**EN**

- Sync with the bridge: critical hits and mass healing (up to 6 targets).

## 0.2.0 - 2026-12-16

**RU**

- AoE-заклинания из LSS («Огненный шар», «Конус холода»), спасброски и урон, режимы интеграции.

**EN**

- AoE spells from LSS ("Fireball", "Cone of Cold"), saves and damage, integration modes.

## 0.1.0 - 2026-12-15

**RU**

- Форк **Hibrid00/atlas-combat-companion** с полной русской локализацией.

**EN**

- Fork of **Hibrid00/atlas-combat-companion** with full Russian localization.
