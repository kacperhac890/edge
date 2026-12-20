# EDGE — analiza wydarzeń sportowych i kupony AKO

EDGE codziennie pobiera terminarz wydarzeń i kursy polskich bukmacherów, analizuje każde wydarzenie modelem właściwym dla dyscypliny i buduje kupony AKO (4 zdarzenia po 1,50–2,20, kupon 8,00–10,00, do 4 dziennie) oraz kupony krótkie (2–3 zdarzenia 1,40–2,00, kupon 3,40–3,70, do 2 dziennie) — tylko wtedy, gdy jakość danych i analizy na to pozwala.

> **Tylko dla osób pełnoletnich.** EDGE szacuje prawdopodobieństwa — nie gwarantuje wyników. Hazard wiąże się z ryzykiem utraty pieniędzy. Pomoc: 801 889 880.

## Szybki start

```bash
npm install --legacy-peer-deps
npm run seed      # tryb DEMO: 45 dni historii + dzisiejsza analiza (ok. 1–2 min)
npm run dev       # http://localhost:3250
```

Bez kluczy API aplikacja działa w **trybie DEMO**: syntetyczne ligi, drużyny, kursy i wyniki, oznaczone w całym interfejsie. Dane DEMO nigdy nie są mieszane z prawdziwymi.

### Tryb LIVE

1. Skopiuj `.env.example` do `.env.local`.
2. Domyślnie działa bez kluczy: terminarz i kursy z Betclic (`BETCLIC_SOURCE`), statystyki z Flashscore (`FLASHSCORE_SOURCE`) — oba źródła nieoficjalne, opisane w `.env.example`. Licencjonowane źródła (`APISPORTS_KEY`, `API_TENNIS_KEY`, `ARBISCAN_API_KEY`, `ODDS_API_IO_KEY`) dochodzą jako kolejne źródła i fallback.
3. Opcjonalnie `ANTHROPIC_API_KEY` (albo lokalnie `ant auth login`) — uzasadnienia pisane przez Claude. Bez klucza powstają z deterministycznego szablonu.
4. Produkcyjnie ustaw `DATABASE_URL` (PostgreSQL 15+). Puste = wbudowany PGlite w `.data/`.
5. Uruchom ponownie serwer. Status źródeł i przycisk „Testuj połączenie” są w zakładce **Źródła danych**.

## Polecenia

| Polecenie | Co robi |
| --- | --- |
| `npm run dev` | serwer deweloperski na porcie 3250 |
| `npm run build` / `npm start` | build i serwer produkcyjny |
| `npm run analyze [-- RRRR-MM-DD [GG:MM]]` | jeden przebieg analizy z wiersza poleceń |
| `npm run seed` | historia DEMO (tylko pusta baza, tylko tryb DEMO) |
| `npm test` | testy jednostkowe (vitest) |
| `npm run lint` / `npm run typecheck` | ESLint / TypeScript |

## Automatyzacja

- `EDGE_SCHEDULER=internal` (domyślnie): harmonogram w procesie Node — ponowna weryfikacja kursów i składów przed startem i rozliczanie wyników. Sama analiza uruchamia się tylko przyciskiem „Analizuj”.
- Zewnętrzny cron: `GET /api/cron/daily|recheck|settle` z nagłówkiem `Authorization: Bearer $CRON_SECRET`.
- Ręcznie: przycisk **Analizuj dzisiaj** w nagłówku.

## Dokumentacja

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — źródła danych, przepływ, silnik, baza, bezpieczeństwo
- [PRODUCT.md](PRODUCT.md) — cel produktu i zasady
- [DESIGN.md](DESIGN.md) — system wizualny
