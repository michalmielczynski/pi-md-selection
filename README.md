# pi-md-selection

Rozszerzenie [pi](https://pi.dev) (harness `@earendil-works/pi-coding-agent`), które
**po cichu podmienia kopiowanie zaznaczenia**: zaznaczasz tekst myszą w terminalu
tak jak zawsze, a do schowka trafia **wyczyszczony, poprawny Markdown** — bez
miękkich łamań, bez guttra z numerami linii, z wyrównanymi wcięciami list i
odbudowanymi tabelami.

Z punktu widzenia użytkownika nic się nie zmienia: nie ma komendy ani skrótu
kliszowego. Pi i tak kopiuje automatycznie po puszczeniu przycisku myszy
(`copyOnSelect`); rozszerzenie tylko czyści tekst po drodze.

## Co naprawia

Zaznaczenie w TUI to wiersze zekranowane na szerokość okna. Pi odtwarza źródło,
ale tekst nadal wymaga poprawek. `cleanMarkdown` robi:

| Problem ze zaznaczenia | Naprawa |
|---|---|
| miękkie łamanie w punkcie przewinięcia | sklejenie w jedną logiczną linię (poza nagłówkami / listami / cytatami / fence'ami) |
| `\r\n`, białe ogony, wiele pustych linii | normalizacja końców, ≤1 pusty, pojedynczy `\n` na końcu |
| gutter z numerami (`12 │ treść`) | usunięcie kolumny prefixu |
| TSV (`autor\tgpu\tts`) | odbudowa jako GitHub pipe-tabela z wyrównanymi kolumnami |
| tabela pipe z `|-|` | poprawiony separator `\|---\|`, wyrównanie szerokości |
| lista z wcięciami `0/3/5` | wyrównanie do kroków `0/2/4` **wg głębokości**, nie surowych spacji |
| kod w ` ``` ` | verbatim, bez de-wrapu |

## Instalacja

### Szybki test (bez instalacji)

```bash
pi -e ./md-selection.ts
```

### Globalnie (auto-odkrywanie + `/reload`)

```bash
mkdir -p ~/.pi/agent/extensions
cp md-selection.ts ~/.pi/agent/extensions/
```

Pi ładuje `~/.pi/agent/extensions/*.ts` automatycznie przy starcie sesji.

### Jako pakiet pi (z GitHuba)

```bash
pi install git:github.com/michalmielczynski/pi-md-selection
```

Deklaracja ląduje w `~/.pi/agent/settings.json` (`packages`), a pi odświeża
klon przy starcie lub `/reload`. Uwaga: schemat to `git:` (albo `https://…`),
**nie** `gh:` — `gh:` jest traktowany jako ścieżka lokalna i daje
`Error: Path does not exist`.

## Jak to działa (gdzie się wpiąć)

Auto-kopiowanie po zaznaczeniu w `pi-tui` (`tui-alt-screen.js`) przechodzi przez
**jeden punkt zbiorczy** — `TUI.copyTextToClipboard(text)`:

```
mouse-up → copyOnSelect → copySelectionToClipboard()  ┐
                                                       ├─→ copyTextToClipboard(text)
jawne  → copyActiveSelectionToClipboard()             ┘        ├─ copySelection()  (natywny schowek)
                                                               └─ OSC 52          (fallback)
```

Rozszerzenie przechwytuje żywy uchwyt `TUI` (przez niewidoczny `setWidget`) i
podmienia `copyTextToClipboard` na instancji:

```js
const orig = t.copyTextToClipboard.bind(t);
t.copyTextToClipboard = async (text) => orig(cleanMarkdown(text));
```

- `getActiveSelectionText()` zwraca już plain text (`stripTerminalSequences`), więc
  parser nie widzi kodów ANSI.
- Flash „Copied!" i ścieżka schowka (native / OSC 52) zostają nietknięte — wołamy
  oryginalną metodę, tylko na wyczyszczonym tekście.
- Symbol `PATCHED` na instancji pilnuje idempotencji: `/reload` nie zawija metody
  po raz drugi.

## Ograniczenia

- Heurystyka jest konserwatywna: niejednoznaczna liczba/linia bez wyraźnej
  etykiety zostaje nietknięta — fałszywy odczyt jest gorszy niż brak zmiany.
- Depanduje od prywatnej metody `copyTextToClipboard`, nieudokumentowanej w
  typach `.d.ts` pi-tui. Przy dużej zmianie wewnętrznej pi patch może wymagać
  aktualizacji (rzut `as unknown` ma komentarz SAFETY).
- `cleanMarkdown` nie rozpoznaje list z niestandardowymi markerami ani zagnieżdżonych
  bloczków kodu wewnątrz list.

## Licencja

MIT
