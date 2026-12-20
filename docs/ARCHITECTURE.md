# EDGE — architektura

## Podział odpowiedzialności

| Warstwa | Robi | Nie robi |
| --- | --- | --- |
| Kod (adaptery, `context.ts`) | pobiera, waliduje (Zod) i liczy statystyki: forma ważona siłą rywali, metryki zaawansowane, H2H z zanikiem wagi, absencje, zmęczenie, kontekst | nie zgaduje brakujących danych |
| Modele (`models.ts`, `math.ts`) | szacują prawdopodobieństwa dla każdego rynku | nie widzą tekstu |
| Rynek (`selection.ts`) | usuwa marżę (metoda potęgowa), łączy model z rynkiem w skali logitowej (waga modelu = 0,1 × jakość danych; przy większej wadze prognozy na 1410 rozegranych meczach były gorsze), liczy wartość oczekiwaną z uwzględnieniem zwrotu oraz przewagę nad uczciwym kursem (EV + marża bukmachera na tym wyborze) — progi jakości używają przewagi, bo przy jednym bukmacherze EV mierzy głównie jego marżę (mediana ~7% na kursach 1,20–1,30) | nie traktuje dużej rozbieżności jako okazji — odrzuca |
| Claude (`ai/claude.ts`) | pisze uzasadnienie z arkusza faktów (JSON) | nie dodaje faktów; `guardNarrative` odrzuca każdą liczbę spoza cytowanych faktów, wtedy używany jest szablon |
| Walidator (`coupons.ts`) | duplikaty wydarzeń i rynków, kursy, dostępność, korelacja, daty, jakość | kupon z jednym niezaliczonym testem nie jest publikowany |
| Kontrola kursu (`flashscore-odds.ts`) | kursy innych polskich bukmacherów (STS, Fortuna, Superbet, Betfan, LV BET) z porównywarki Flashscore: marża usuwana osobno u każdego, potem mediana. HIGH wymaga co najmniej 3 bukmacherów i kursu Betclic od −3% do +7% względem ich uczciwego kursu; większa „okazja” to zwykle nieaktualny kurs. Brak porównania = brak HIGH |
| Wyniki (`flashscore.ts`, `flashscoreResult`) | wydarzenia Betclic rozliczane z powiązanego meczu Flashscore; piłka, hokej, piłka ręczna i rugby po regulaminowym czasie, koszykówka i baseball z dogrywką; nieznany status = typ czeka |
| Kupony krótkie (`pipeline.ts`, `shortProfile`) | wydarzenie, które nie ma oceny HIGH w przedziale AKO (1,50–2,20), jest analizowane drugi raz w przedziale 1,40–2,00; z takich typów HIGH i z tych, których nie użyły kupony AKO, powstają kupony 2–3 zdarzeń za 3,40–3,70, po kuponach AKO, tym samym generatorem i walidatorem | nie zmienia kuponów AKO ani ich limitu; wydarzenie trafia najwyżej na jeden kupon dnia (unikalny indeks `picks`) |

## Przepływ dziennego przebiegu (`engine/pipeline.ts`)

1. **Terminarz** — wydarzenia dnia (strefa Europe/Warsaw); stabilne ID `źródło:dyscyplina:idŹródła`.
2. **Kursy** — wszystkie notowania z czasem pobrania i czasem aktualizacji u bukmachera; dopasowanie do wydarzeń: ID → zapisane mapowanie → centralny matcher (`providers/matching.ts`), bez zamiany gospodarz/gość.
3. **Statystyki i kontekst**, 4. **Składy i absencje** — dossier tylko dla kandydatów (kurs w przedziale, czas do startu, nie towarzyski), przez łańcuch źródeł z fallbackiem (`engine/stats-chain.ts`, niżej).
5. **Stan danych** (`engine/coverage.ts`) → **prefiltr** → **ocena ryzyka** → **ocena jakości** HIGH / MODERATE / LOW / odrzucone (z kodami powodów).
6. **Kupony** — przeszukiwanie w głąb per bukmacher, maks. prawdopodobieństwo łączne z premią za różnorodność; globalna blokada wydarzeń dnia.
7. **Walidacja** → 8. **Publikacja** (transakcja) → 9. **Uzasadnienia**.

Dodatkowo: `recheckUpcoming` (kurs, dostępność, składy przed startem → alerty, bez zmiany typu) i `settleDue` (wyniki → WIN/LOSS/VOID/PENDING).

## Łączenie wydarzeń między dostawcami i fallback statystyk

Terminarz i kursy pochodzą z Betclic, statystyki z innych źródeł — każde zna wydarzenie pod innym ID i inną nazwą. Diagnoza pierwotnego błędu: krok statystyk szukał dostawcy o tym samym `source` co wydarzenie („betclic”), więc żadne wydarzenie nie dostawało dossier i wszystko było odrzucane jako „Niewystarczające dane”, zanim jakiekolwiek API statystyk zostało odpytane.

**Centralny matcher** (`providers/matching.ts`) — jedno miejsce dla kursów i statystyk. Wydarzenie jest łączone, gdy zgadzają się naraz:

- godzina startu (≤ 5 min pełna waga, do 180 min przy przełożeniach);
- **obie** strony — nazwy normalizowane (diakrytyki, ø/æ/ß, polskie egzonimy i nazwy reprezentacji, skróty klubowe FC/HK/VK/BC, lata założenia, odmiana „Palangos/Palanga”, transliteracja „Inchon/Incheon”, złożenia „Sea Horses/SeaHorses”, inicjały i skróty imion zawodników „Pliskova Ka./Kr.”);
- oznaczenia kobiet / młodzieży (U19…) / rezerw — z nazwy drużyny lub rozgrywki;
- kraj, jeśli obie strony go podają.

Próg pewności 0,72; jeśli drugi kandydat jest równie prawdopodobny (różnica < 0,06), dane **nie są przypisywane** (`ambiguous`). Każde połączenie trafia do `event_mappings` z pewnością, rodzajem (`odds` / `stats`) i uzasadnieniem (`evidence`). Odwrócona kolejność gospodarz/gość jest wykrywana i dossier jest odwracane.

**Wejścia modeli z Flashscore** (`flashscore-proto.ts → derivedMetrics`), liczone z liczb opublikowanych dla ostatnich 6 meczów każdej strony:
- koszykówka — posiadania (FGA − OREB + TOV + 0,44·FTA), tempo, ORtg, DRtg, eFG%, TS%, TOV% z box score;
- siatkówka, tenis stołowy, badminton — % wygranych punktów z wyników setów (`df_sur`);
- piłka nożna — xG od dostawcy; gdy go nie ma, a są strzały: xG ≈ 0,058·niecelne + 0,196·celne (dopasowane na 314 meczach z oboma, R² 0,62), oznaczone jako szacowane (niższa wiarygodność danych);
- hokej — xG ≈ strzały na bramkę × 10,3% (98 meczów), GSAx = xGA − stracone gole; oznaczone jako szacowane.
Gdzie dostawca nie publikuje statystyk meczowych (niższe ligi), model działa na samych wynikach.

**Ocena jakości**: brak informacji (składy przed publikacją, brak danych kadrowych, dane częściowe) obniża jakość danych, ale nie liczy się jako ostrzeżenie; ostrzeżeniem jest tylko informacja przeciw typowi. Typy over/under dostają argumenty z historii goli/punktów względem tej konkretnej linii (ostatnie mecze obu stron, H2H, średnie sezonu).

**Analiza jako zadanie** (`src/server/jobs.ts`): `POST /api/analyze` (wymaga hasła administratora) → 202, `GET` → krok i wynik. Stan zadania jest w bazie (`api_cache`, klucz `job:analysis`), więc postęp widzi każda instancja serwera. Zadanie ma przebiegi rozgrzewające (`runAnalysis({ warmOnly })`): pobierają terminarz, kursy Betclic (cache 25 min z czasem odczytu jako „ostatnia aktualizacja”) i statystyki Flashscore do cache w budżecie czasu (`lib/deadline.ts`, 200 s na Vercelu), a gdy wszystko jest pobrane — właściwy przebieg analizuje z cache. Na Vercelu kolejny przebieg uruchamia `POST /api/analyze/advance` (Bearer `CRON_SECRET`) na publicznym adresie, z którego zadanie wystartowano; na zwykłym serwerze przebiegi idą w pętli w procesie. Przebieg trzyma dzierżawę (lease) odświeżaną co 15 s; gdy przebieg padnie albo przekazanie się zgubi, po 45 s zadanie przejmuje najbliższe zapytanie o postęp lub odsłona strony — atomowo, więc naraz działa co najwyżej jeden przebieg. Zadanie niezakończone po 45 min kończy się błędem z opisem ostatnich problemów. Limit kandydatów ze statystykami `EDGE_DOSSIER_CAP` (domyślnie 600).

**Hosting na Vercelu** (`vercel.json`): region `fra1`, baza Postgres przez `DATABASE_URL` (migracje przy połączeniu, pod blokadą doradczą), cron `daily` (07:00 UTC) startuje analizę dnia, cron `upkeep` (22:30 UTC) rozlicza wyniki; dodatkowo odwiedziny strony co najwyżej co 15 min rozliczają wyniki i weryfikują typy przed startem (`maybeUpkeep`). Oglądanie jest publiczne; akcje wymagają logowania hasłem `EDGE_ADMIN_PASSWORD` (cookie HMAC, `/login`).

**Łańcuch źródeł statystyk**: Flashscore → API-Sports → api-tennis.com (te skonfigurowane). Źródło, które nie obsługuje dyscypliny, nie zna wydarzenia, zwraca błąd lub limit, nie kończy analizy — pytane jest następne. Kolejne źródła uzupełniają tylko luki (H2H, absencje, metryki, składy), nigdy nie nadpisują danych. Każda próba jest zapisywana w `analyses.detail.coverage.attempts`.

**Stan danych** dla każdego wydarzenia: Terminarz, Kursy, Historia spotkań, Statystyki zaawansowane, Tabela, Składy, Kontuzje, H2H — każde `OK / PARTIAL / UNKNOWN / NOT_AVAILABLE` według jawnej reguły (bez sztucznych procentów). Decyzja:

| Status | Kiedy | Skutek |
| --- | --- | --- |
| READY | pełny model dyscypliny i ≥ 5 meczów historii każdej strony | normalna analiza |
| PARTIAL | dane tylko wynikowe lub krótka historia | analiza modelem wynikowym; czynnik ryzyka „Analiza na danych częściowych”, niższa jakość danych |
| INSUFFICIENT | żadne źródło nie zna wydarzenia / brak historii | odrzucenie `INSUFFICIENT_STATS` z listą sprawdzonych źródeł |
| MATCHING_ERROR | dopasowanie niejednoznaczne lub kandydat tuż pod progiem | odrzucenie `DATA_MATCHING_ERROR` — błąd po naszej stronie, widoczny w monitorze |

Brak H2H nie dyskwalifikuje; niepotwierdzone składy są czynnikiem ryzyka, nie powodem odrzucenia.

**Monitor źródeł** (zakładka Źródła danych, tabela `provider_runs`): per dostawca i rola — pobrane, połączone, niejednoznaczne, nieznalezione, bez danych, błędy i limity, zapytania/cache, historia ostatnich analiz; per rozgrywka — przyczyna braku statystyk: „dostawca nie ma wydarzenia” / „jest u dostawcy, nie połączono” / „połączono, brak statystyk” / „błąd połączenia”.

## Modele dyscyplin

| Dyscyplina | Model |
| --- | --- |
| Piłka nożna | Poisson z korektą Dixona–Colesa (xG/xGA; xG ze strzałów, gdy brak) |
| Koszykówka, piłka ręczna, rugby | rozkład normalny marginesu i sumy |
| Tenis | łańcuch Markowa punkt → gem → set → mecz (Barnett–Clarke) |
| Siatkówka, tenis stołowy, badminton | programowanie dynamiczne rally-point |
| Hokej | Poisson xGF/xGA z korektą GSAx (szacowane ze strzałów), czas regulaminowy |
| Baseball | Poisson runów z korektą FIP miotacza |
| Krykiet | Elo |

Gdy brakuje statystyk zaawansowanych, a są wyniki, działa **model wynikowy** tej samej rodziny (tier `results`): Poisson na golach zdobytych/straconych (piłka, hokej), rozkład normalny marginesu punktów (koszykówka), Poisson runów bez danych miotacza (baseball), udział wygranych setów → log5 → best-of-n (tenis, siatkówka, tenis stołowy, badminton). Wszystkie wejścia ważone siłą rywali; pokrycie liczone z wagą 0,55, więc taki typ rzadziej osiąga HIGH.

## Źródła danych — wyniki rozpoznania

| Źródło | Rola | Koszt / limity | Uwagi |
| --- | --- | --- | --- |
| [Betclic](https://github.com/TapsHTS/betclic-api) | terminarz i kursy Betclic (domyślne) | bez klucza | nieoficjalne API strony (gRPC-web); `BETCLIC_SOURCE=off` wyłącza |
| [Flashscore](https://github.com/omkarcloud/flashscore-scraper) | statystyki (domyślne): forma, tabele, H2H, statystyki meczowe, nieobecni, składy | bez klucza; EDGE maks. 8 równoległych zapytań, cache | nieoficjalne feedy strony; xG tylko w czołowych ligach; `FLASHSCORE_SOURCE=off` wyłącza |
| [API-Sports](https://api-sports.io/documentation) | terminarz, statystyki, składy, kontuzje, wyniki | free 100 req/dzień na dyscyplinę; płatne od ok. 19 USD/mies. | licencjonowane; brak xG w hokeju i FIP |
| [api-tennis.com](https://www.api-tennis.com/documentation) | tenis | 40–120 USD/mies.; 8 000–200 000 req/dzień | brak kontuzji |
| [ArbiScan Odds API](https://arbiscan.pl/en/odds-api) | kursy PL: STS, Superbet, Betclic, Fortuna, Betfan, LV BET | 1 000–100 000 req/dzień zależnie od planu | główne źródło kursów |
| [Odds-API.io](https://odds-api.io/sportsbooks/europe) ([docs](https://docs.odds-api.io)) | zapasowe źródło kursów PL | od £49/mies.; 5 000 req/h | sts-pl, superbet-pl, betclic-pl, efortuna-pl, betfan-pl, lvbet-pl |
| [OddsPapi](https://oddspapi.io) | rezerwowe | 250 req/mies. za darmo | Fortuna PL potwierdzona |
| [The Odds API](https://the-odds-api.com) | odrzucone | — | regiony zamiast polskich operatorów |
| FBref | odrzucone | — | ochrona Cloudflare (403); obchodzenie zabezpieczeń nie wchodzi w grę |
| Understat | rezerwowe | — | xG tylko 6 lig, te same mecze ma Flashscore |
| football-data.org, balldontlie | po uzyskaniu klucza | free z kluczem | brak xG / tylko NBA — łańcuch przyjmie je jako kolejny fallback |
| Sportradar / Statscore / Opta | docelowo | enterprise | adapter bez zmian w silniku |

forBET i ETOTO: brak udokumentowanego feedu u przebadanych dostawców — oznaczone w interfejsie, nie są „udawane”.

## Baza danych (Drizzle, PostgreSQL / PGlite)

`events`, `event_mappings` (z `kind` i `evidence`), `provider_runs`, `odds_quotes` (bukmacher, rynek, selekcja, linia, kurs, `last_update`, `fetched_at`, dostępność), `dossiers`, `analysis_runs` (kroki, liczniki, notatki), `analyses`, `coupons`, `picks`, `pick_checks`, `api_cache`, `source_health`, `settings`.

Migracja `0001_immutable_recommendations.sql` zakłada wyzwalacze: kursy, rynki i treść opublikowanych kuponów i typów nie mogą zostać zmienione ani usunięte — tylko pola rozliczenia.

## Bezpieczeństwo i niezawodność

- Klucze tylko w zmiennych środowiskowych serwera (`src/server/env.ts` importuje `server-only`); interfejs dostaje wyłącznie flagę „skonfigurowane”.
- `fetchJson`: limit czasu, ponowienia z wykładniczym opóźnieniem i `Retry-After`, licznik zapytań i błędów per źródło, cache w `api_cache` z TTL zależnym od typu danych.
- Każda odpowiedź API walidowana schematem Zod; niezgodne rekordy są pomijane i logowane.
- `POST /api/analyze` i `PUT /api/settings` sprawdzają Origin; `/api/cron/*` wymaga `CRON_SECRET` (porównanie w stałym czasie).
- Blokada przebiegu (proces + baza) — dwa przebiegi nie działają równocześnie.
- Nagłówki bezpieczeństwa w `next.config.ts`.

## Czego celowo nie ma

- **FastAPI** — modele są lekkie (Poisson, Markow, DP); osobna usługa Pythona dodałaby wdrożenie bez zysku.
- **Redis** — cache i blokady mieszczą się w PostgreSQL przy dziennym rytmie pracy.
- **Scrapowanie HTML** — Betclic i Flashscore to feedy danych, z których korzystają same strony (protobuf / tekst), nie parsowanie HTML; brak obchodzenia zabezpieczeń antybotowych.

## Strona statyczna (GitHub Pages)

`.github/workflows/pages.yml` publikuje migawkę aplikacji na GitHub Pages (`https://<konto>.github.io/edge/`):

1. Odtwarza bazę PGlite ze zrzutu na gałęzi `data` (jeden commit z `snapshot.tar.gz`, nadpisywany przy każdym przebiegu; `npm run db:snapshot -- restore`). Zrzut to binarny COPY każdej tabeli — kilka MB zamiast ~250 MB katalogu PGlite z dziennikiem WAL; cache dostawców (`api_cache`) nie jest zapisywany.
2. `npm run ci:refresh` — analiza dnia (od 15:00 także jutra), rozliczenie, ponowne sprawdzenie nóg kuponów; potem przycięcie bazy (kursy i analizy starsze niż 14 dni, poza tymi z kuponów).
3. Zapisuje zrzut z powrotem na gałąź `data` (`npm run db:snapshot -- save`).
4. `npm run build:static` — `next build` z `NEXT_PUBLIC_EDGE_STATIC=1` i `output: "export"`; trasy API i logowanie są na czas budowania odkładane na bok. Każdy proces renderujący czyta własną kopię bazy.
5. `scripts/check-static-links.mjs` sprawdza, czy każdy wewnętrzny link prowadzi do wygenerowanej strony; potem wdrożenie.

Analiza uruchamia się wyłącznie na żądanie: przycisk „Analizuj” na stronie otwiera workflow `analyse-0/1/2.yml` (dziś / jutro / pojutrze), który po sprawdzeniu hasła (sekret `EDGE_ANALYSE_PASSWORD`) uruchamia `pages.yml` z datą. Harmonogram (8:15 i 23:15 czasu zimowego) tylko rozlicza zakończone kupony i publikuje stronę, bez analizy; push na `main` tylko przebudowuje strony. Migawka zawiera strony dni od wczoraj do +2, przebiegi z tych dni, wydarzenia, które przeszły filtr kursu, oraz wszystkie nogi kuponów. Nie ma w niej logowania ani zmiany ustawień — to wymaga serwera (`npm run dev`).

Dni, przebiegi i filtry są w ścieżce URL (`/coupons/2026-12-12`, `/events/day/…`, `/analysis/run/42`, `/history/runs`, `/performance/brutto/football`), więc te same adresy działają z serwerem i bez niego. Identyfikator wydarzenia w adresie ma `~` zamiast `:`.

## Test zasad na historii (football-data.co.uk)

`npm run backtest:football` pobiera wyniki i kursy 22 lig od sezonu 2019/20 (pamięć podręczna w `.data/football-data`) i przepuszcza je przez prawdziwą kontrolę kursu i generator kuponów (`src/server/backtest/football-history.ts`). Bet365 zastępuje Betclic, średnia rynku — innych bukmacherów. Uruchom po każdej zmianie progów lub profilu kuponów.

Stan na 2026-12-20 (56 472 mecze): typy 1,50–2,20 bez kontroli −5,0%, po kontroli −2,6% (±1,4%); AKO 4 zdarzenia 8–10: trafione 11,1% przy szacowanych 11,0%, zwrot −7,3% (±13,6%); krótkie: trafione 27,2%, zwrot −5,8% (±7,5%). Kontrola kursu zmniejsza stratę, ale nie daje przewagi.

Model siły drużyn (gole, strzały, strzały celne, rożne; nauka do 2023/24, ocena na 2024/25–2026/27) przegrał z samymi kursami i nic do nich nie dodał, dlatego nie wybiera typów. Wśród typów po kontroli kursu te, którym dawał co najmniej 5 pp. więcej niż rynek, miały wartość −0,8% wg kursów tuż przed meczem (wobec −2,3% wszystkich): blisko zera, nadal bez zysku i tylko około 1 na 9 typów.

## Zawyżone kursy (próba na sucho)

Krok `value` (`engine/value-bets.ts`, tabela `value_bets`, strona `/value`) szuka przy każdej analizie pojedynczych kursów Betclic o 0–10% wyższych od uczciwego kursu co najmniej 3 innych polskich bukmacherów; najwyżej jeden na wydarzenie, pierwszy znaleziony zostaje. Nie wpływa na kupony ani ich statystyki. Przy rozliczeniu zapisywany jest uczciwy kurs tuż przed meczem (`closing_prob`). Werdykt zapada po 300 typach z tym kursem: próba jest zaliczona tylko wtedy, gdy cały 95% przedział średniej przewagi leży powyżej zera. Progu i reguły nie zmieniać w trakcie próby.

Podstawa (2026-12-20): w historii football-data.co.uk typy Bet365 powyżej średniej rynku miały względem kursów zamknięcia ok. +1% w sezonach 2019–24, ale −0,5% w 2024–26 (nieodróżnialne od zera). Na 1384 rozegranych meczach z oferty Betclic takich kursów było tuż przed meczem 23, więc samej skuteczności nie da się jeszcze ocenić. Surebetów po 12% podatku u pozostałych bukmacherów nie było (0 z 22 374 linii bramkowych i punktowych).

## Ograniczenia

- Adaptery API-Sports, api-tennis.com, ArbiScan i Odds-API.io są zbudowane według dokumentacji, ale bez kluczy nie zostały przetestowane na prawdziwych odpowiedziach. Betclic i Flashscore są przetestowane na prawdziwych danych.
- Flashscore nie publikuje wszystkich rozgrywek z oferty Betclic (np. czeska Liga Pro w tenisie stołowym, część lig NCAA i azjatyckich, debel ITF) — takie wydarzenia uczciwie kończą jako „Niewystarczające dane”. Kluby występujące pod nazwą sponsora (np. Benetton/Treviso) nie są łączone automatycznie.
- Pokrycie hokeja i baseballu w API-Sports nie daje xG ani FIP — modele działają wtedy na prostszych wejściach i niższej jakości danych (rzadziej HIGH).
- Statystyki skuteczności w trybie DEMO opisują działanie silnika na danych syntetycznych, nie rzeczywistą skuteczność.
