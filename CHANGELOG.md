# Atlas Combat Companion (RU) — история изменений / Changelog

## 0.3.6 - 2027-01-01

**RU**
- Поддержка @-ссылок статблоков (включая `1d@dex`, `@str.mod`, `@level`): подстановка значений из frontmatter в формулы урона, лечения и AoE.
- Разбор кубиков из текста статблока через публичный Atlas API `api.dice.rolls` (с regex-фолбэком).
- Регистрация в окне обновлений Atlas (Update Hub) через `api.companions.signIn`.
- Обработка событий жизненного цикла Atlas: `atlas-vtt:api-ready` / `atlas-vtt:api-unload`.

**EN**
- Statblock @-reference support (including `1d@dex`, `@str.mod`, `@level`): values from frontmatter are substituted into damage, healing and AoE formulas.
- Dice parsing from statblock text via the public Atlas API `api.dice.rolls` (with regex fallback).
- Registration in the Atlas Update Hub via `api.companions.signIn`.
- Atlas lifecycle event handling: `atlas-vtt:api-ready` / `atlas-vtt:api-unload`.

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
