# Atlas Combat Companion (RU)

> **Форк** автора **HarrowedSpectre** репозитория [Hibrid00/atlas-combat-companion](https://github.com/Hibrid00/atlas-combat-companion) с русской локализацией.

Автоматизация боя для [Atlas VTT](https://atlas-vtt.dev) в Obsidian. Бросьте атаку из статблока, кликните по цели — и плагин проверит её КЗ, бросит урон собственными анимированными костями Atlas и спишет ОЗ. Заклинания области действуют так же: рисуете шаблон, каждый внутри бросает спасбросок, и урон применяется, а при успехе — половина.

> **В разработке.** У Atlas пока нет публичного API для этого. Плагин читает внутреннее состояние вью Atlas, поэтому обновление Atlas может его сломать. Он никогда не изменяет файлы или код Atlas: отключите его — и Atlas работает как прежде.

Протестировано с Atlas VTT 0.22.x. Работает со статблоками на английском, испанском и русском, а интерфейс следует за языком Obsidian (английский, испанский или русский).

## Что умеет

**Прицельные атаки**
1. Нажмите на атаку в статблоке токена в Atlas (бросок d20).
2. Кликните по цели на карте.
3. Плагин сравнивает результат с КЗ цели (`ac`):
   - **Промах**: карточка сообщает об этом (натуральная 1 всегда промахивается).
   - **Попадание**: он читает урон из действия («Попадание: 7 (1к8 + 3) рубящего урона плюс 3 (1к6) огнём»), бросает его костями Atlas и обновляет полосу ОЗ цели.
   - **Натуральная 20**: критическое попадание. Выберите правило в настройках: бросок удвоенных костей (по правилам) или обычные кости плюс дополнительные по максимуму (частый домашний вариант).
   - Если урон не удалось прочитать, он просит вас бросить его в Atlas и применяет этот бросок.

**Типы урона**: сопротивления, уязвимости и иммунитеты из статблока цели (`damage_resistances`, `damage_vulnerabilities`, `damage_immunities`) уменьшают вдвое, удваивают или обнуляют каждую часть урона по отдельности.

**Заклинания области со спасбросками**
- Рядом с заклинаниями и способностями области в статблоке Atlas появляется кнопка **🔥 Кинуть на карту** («сфера радиусом 20 футов… СЛ 15 спасбросок Ловкости… половина урона»).
- Или используйте кнопку **🔥 Область** на карте. Она перечисляет области из статблока выбранного токена плюс шаблоны (Огненный шар, Огненные ладони, Волна грома, Молния, Конус холода, Сон, Скользкое масло), и каждое поле можно редактировать.
- Нарисуйте шаблон инструментом измерений Atlas. Плагин подгоняет его под точный размер, показывает, кто внутри (включая скрытых токенов), чтобы вы могли снять галочку с кого угодно, бросает каждому спасбросок с его бонусом и применяет урон. Он также включает анимированный эффект шаблона Atlas (огонь, мороз, молния…) и добавляет короткий взрыв.

**Лечение**: способности и заклинания, восстанавливающие ОЗ («восстанавливает 2к4 + 2 хита»), применяются к заклинателю или к токену, по которому вы кликнете, если цель другой.

**± ОЗ**: выберите токены и введите число или формулу, чтобы нанести урон (опционально с типом урона), вылечить или дать временные ОЗ. Временные ОЗ тратятся до ОЗ и показываются синей полосой под токеном.

Каждый результат появляется небольшой карточкой на карте и в журнале бросков Atlas.

## Установка (бета, через BRAT)

1. Установите **BRAT** из плагинов сообщества Obsidian.
2. BRAT → *Add beta plugin* → вставьте `https://github.com/HarrowedSpectre/atlas-combat-companion-ru`.
3. Включите **Atlas Combat Companion** в *Настройки → Плагины сообщества*.

Ручная установка: скопируйте `main.js`, `manifest.json` и `styles.css` из последнего релиза в `<ваше хранилище>/.obsidian/plugins/atlas-combat-companion/`.

## Какие поля статблока читает

Стандартный frontmatter статблока Atlas: `ac`, `hp`, `stats`, `saves`, `actions`, `bonus_actions`, `reactions`, `traits`, `legendary_actions`, `spells` и три списка `damage_*`. Бонус атаки и урон берутся из `desc` действия.

## Настройки

Язык · прицельные атаки вкл/выкл · автоматическое лечение вкл/выкл · правило критического попадания · бросать костями Atlas · эффект взрыва · удалять шаблон после разрешения · записывать в журнал бросков Atlas · секунд на выбор цели.

## Обратная связь

Баг-репорт и идеи приветствуются в issues или в Discord Atlas VTT (#-showcase). Полезнее всего прислать действие статблока, урон или область которого не были прочитаны верно.

## Лицензия

MIT

---

### In English

**Atlas Combat Companion (RU)** — a fork by **HarrowedSpectre** of [Hibrid00/atlas-combat-companion](https://github.com/Hibrid00/atlas-combat-companion) with Russian localization.

Combat automation for [Atlas VTT](https://atlas-vtt.dev) in Obsidian. Roll an attack from a statblock, click the target, and the plugin checks its AC, rolls the damage with Atlas' own animated dice and takes the HP off. Area spells work the same way: draw the template, everyone inside rolls the save, and damage is applied with half on a success.

> **Work in progress.** Atlas has no public API for this yet. The plugin reads Atlas' internal view state, so an Atlas update may break it. It never changes Atlas' files or code: disable it and Atlas works exactly as before.

Tested with Atlas VTT 0.22.x. Works with English, Spanish and Russian statblocks, and the interface follows Obsidian's language (English, Spanish or Russian).

**Install:** install **BRAT** from Obsidian's community plugins → BRAT → *Add beta plugin* → paste `https://github.com/HarrowedSpectre/atlas-combat-companion-ru` → enable **Atlas Combat Companion** in *Settings → Community plugins*. Manual install: copy `main.js`, `manifest.json` and `styles.css` from the latest release to `<your vault>/.obsidian/plugins/atlas-combat-companion/`.

## License

MIT