# EDGE — system wizualny

Punkt odniesienia: ciemnozielona, premium aplikacja sportowa — głęboka leśna zieleń, subtelne gradienty, zaokrąglone karty, jeden limonkowy akcent. Bez neonów, bez „dashboardu AI”, bez emoji.

## Kolor (OKLCH, `src/app/globals.css`)

| Token | Wartość | Rola |
| --- | --- | --- |
| `--bg` | `oklch(0.165 0.022 158)` | tło aplikacji |
| `--surface` / `-2` / `-3` | kolejne poziomy zieleni | karty, pola, wyróżnienia |
| `--ink` / `-2` / `-3` | tekst główny / drugorzędny / pomocniczy | |
| `--lime` | `oklch(0.915 0.19 123)` | akcent: główna akcja, numer kuponu, seria danych — maks. ~10% powierzchni |
| `--win` `--loss` `--void` `--pending` | statusy | zawsze z etykietą tekstową, nigdy sam kolor |

Strategia: stonowana — przyciemnione neutralne z odcieniem zieleni i jeden akcent.

## Typografia

Onest (latin + latin-ext), jedna rodzina w kilku grubościach. Liczby tabelaryczne (`.num`) wszędzie tam, gdzie porównuje się wartości. Duże kursy w grubości 200–300.

## Komponenty i zasady

- Karta (`.card`) z jednym cieniem i 1px obramowaniem; bez kart w kartach.
- Kupon: limonkowa „zakładka” z numerem AKO wcięta w górną krawędź (motyw z referencji „Live”).
- Mapa dnia: przechylona płaszczyzna boiska; tory dyscyplin, oś godzin, punkty = wydarzenia.
- Wykresy: jedna seria w limonce, wycofana siatka, jedna oś, podpowiedzi po najechaniu, linie 2px.
- Brak pasków bocznych na kartach, gradientowego tekstu i etykiet nad każdą sekcją.

## Ruch

- Krzywa `cubic-bezier(0.23, 1, 0.32, 1)`; elementy UI poniżej 300 ms.
- `scale(0.97)` przy naciśnięciu (`.press`); hover tylko dla `(hover: hover) and (pointer: fine)`.
- Rozwijanie nóg kuponu: Motion (wysokość + przezroczystość), z wersją bez ruchu dla `prefers-reduced-motion`.
- Szkielety ładowania (`.skeleton`) zamiast spinnerów dla całych widoków.

## Warstwy

Semantyczne `--z-*`: nav → sticky → dialog → toast → tooltip. Żadnych 999.
