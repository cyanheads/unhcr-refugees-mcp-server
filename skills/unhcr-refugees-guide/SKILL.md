---
name: unhcr-refugees-guide
description: Use before ranking, summing or comparing figures from unhcr-refugees-mcp-server. Covers new arrivals versus stocks, country identifiers, stateless people under XXA, Palestine refugee series, nowcast limits, regional SQL totals, asylum filters and units, demographic coverage, solutions and footnotes.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.4"
---

## Scope

`unhcr-refugees-mcp-server` serves UNHCR's Refugee Population Statistics Database, keyless. It covers displacement stocks and cross-border flows, sex and age breakdowns, asylum applications and decisions, and durable solutions, with UNRWA's Palestine refugees and IDMC's conflict-IDP estimate beside population rows. Check `reporting_periods` before comparing years. Official stocks may be dated June or December, and flows may cover January–June or the whole year. UNRWA has its own reporting period and IDMC may be carried forward from a prior year. Out of reach: any place below the country (camps, provinces), ethnic groups as a dimension, and the country refugees were resettled from.

## Identifiers

| Identifier | Where it comes from |
|:--|:--|
| Country (ISO3) | `origin` and `asylum` accept ISO3 codes, ISO2 codes, exact UNHCR country names, and common English aliases (`Afghanistan`, `Iran`, `Syria`, `Turkey`, `UK`, `Sri Lanka`), echoing every rewrite in `applied_scope.normalized` and the notice. Use arrays for names with commas (`Congo, Dem. Rep.`) or codes that resemble words. In `SYR AND AFG`, `AND` selects Andorra. In `Syria and Afghanistan`, `and` separates the names. Bare `Congo` selects `COG` (Republic of the Congo). For the Democratic Republic of the Congo, use `COD`. Other ambiguous or partial names fail `unknown_country_code`: look them up with `unhcr_list_reference` topic `countries` and `name_contains` (`stateless` finds `XXA`). UNHCR's own codes (`GFR`) are still refused with the ISO3 to pass instead |
| UNHCR regional bureau | `unhcr_list_reference` topic `regions`. Staged tables carry the same names in `origin_unhcr_region` and `asylum_unhcr_region`, and UN subregions (`Western Europe`, `Western Asia`, …) in `origin_unsd_region` and `asylum_unsd_region`. No column marks the EU or any other bloc |
| `df_XXXXX_XXXXX` | `dataset.name` on a data result that overflowed `limit` or set `stage`, `nowcast_dataset.name` for the nowcast, or your own `register_as` |

## Gates

**How many people fled during a year?** Use `unhcr_get_displacement_flows` and quote `newly_displaced` with its period. It already adds the reported arrival categories and asylum-seekers. Adding application counts again double-counts people. A change in the stock also reflects departures and revisions. The flow snapshot has its own release date, so compare its final period with the API series before joining them. For a question about filings by procedure or unit, use `unhcr_get_asylum_applications`.

**Name the columns a population total sums.**
- `refugees` leaves out `asylum_seekers` and `oip`. A count of everyone displaced across borders from a country adds both.
- Everyone displaced from a country also includes the `idps` on its origin = asylum row: Syria's 5.5M IDPs at end-2025 sit on SYR→SYR, beside the refugees abroad.
- Take IDPs from one series, never both. `idmc_conflict_idps` is the one UNHCR's displacement headline uses (data_notes says so); `idps` counts the IDPs UNHCR protects or assists.
- `hst` (host community), `ooc`, and `stateless` are not displacement categories, and the `returned_*` columns are flows, so keep all of them out of a displacement total. Say which columns you added.
- In SQL, a row-wise `+` is null when any term is null, and `oip` is null on almost every pair row. Wrap each term in `COALESCE(col, 0)` and say you read not-applicable as zero.

**Stateless people sit under origin XXA.** Each stateless count is on an origin `XXA` row whose asylum is the country of residence. In every year from 2005 to 2025, the world stateless total equals the XXA total. To count a stateless population, query origin XXA with that country as asylum; setting origin to the group's country of origin finds none. No ethnic group is a dimension, and a group's name appears only in footnote text, as in Myanmar's caveat on its stateless Rohingya. Displaced stateless people are counted twice. At end-2025 Bangladesh carries 1.18M refugees from Myanmar (origin MMR) and 1.18M stateless people (origin XXA): the same Rohingya in both columns. Myanmar's stateless figure includes stateless Rohingya IDPs. Never add `stateless` to `refugees` or `idps` for the same country.

**Palestine refugees are two disjoint series.** UNRWA's registered refugees are `unrwa_refugees` on origin PSE rows for asylum PSE, JOR, LBN, SYR, and UNK, and on world rows; `refugees` is 0 or null there. Palestinians under UNHCR's mandate are `refugees` on origin PSE rows elsewhere (Greece, Belgium, Iraq, …). A Palestine refugee total, or a world displacement total, adds the two.

**The nowcast answers "now" for a host country only.** It has no origin dimension and no history: one current-month estimate per asylum country, all origins together (`unhcr_list_reference` topic `coverage` names the month). "How many Syrians are in Türkiye now" has no answer past the latest dated population row, so say so rather than quoting Türkiye's nowcast. The nowcast and the published stock count largely the same people. Report the two side by side with their dates, never add or average them, and never read their difference as arrivals. The nowcast stages as its own table, so keep it separate in SQL.

**Bureau and bloc totals come from SQL.** No input filters by region, and listed codes come back one row each, never summed.
- For a UNHCR bureau, expand the dimension, stage, and `GROUP BY asylum_unhcr_region` (hosts) or `origin_unhcr_region` (origins).
- For the EU or any other bloc, list the member ISO3 codes yourself, then sum in SQL. The Europe bureau held 54 countries in 2026, the UN subregions split Europe four ways, and Western Asia straddles the Europe and Middle East bureaus.
- Expand only the dimension you group or rank by. For per-host refugees and IDPs, use `expand: "asylum"`. Expanding both dimensions produces a row per origin–asylum pair without changing bureau totals.

**A headline filter can drop whole countries.**
- `stages` `["N"]` keeps only new applications reported on their own. Countries that report new and repeat claims together (`NR`) disappear: Bulgaria in every year 2021–2025, South Africa in 2023–2025. For 2000–2005 nearly all rows are coded `V`, so `["N"]` returns almost nothing for those years. Inspect the stage distribution before filtering.
- `decision_levels` `["FI"]` drops countries that report other codes: the United States reports under `IN` and `EO`, and countries such as Austria (every year 2016–2025) and Bulgaria report first instance and appeal together (`FA`). Others switch between `FI` and `FA` from year to year; five EU states did in their Afghan decisions over 2016–2025.
- Both asylum tools disclose dropped countries and excluded comparable codes in `data_notes` (and list every reported code in the notice when a filter empties the result). Before a cross-country figure, read those notes and which codes each country reports (`split_by`, or the staged code columns in SQL), then either keep the combined/country-specific codes or leave them out and say which you did.

**A country's unit can switch between years.** The US reports USCIS applications (`IN`) in cases and immigration-court applications (`EO`) in persons in 2016–2020 and 2025, but only persons in 2021–2024. A persons-only US series therefore covers different things in different years. Afghan decisions in Belgium and Finland include case-counted rows too. Report cases beside persons, never added together. In SQL, `GROUP BY unit` or filter `unit = 'persons'`, and say which.

**Demographic shares come from the broken-down part.** `total` includes people with no sex or age breakdown. Compute a sex share over `female_total + male_total`, and an age share over that sum minus the two `*_unknown_age` bands. Report `sex_disaggregated_share` for a sex breakdown and `age_disaggregated_share` for an age breakdown. A row can have full sex coverage and no known ages. In that case a share of children is unknown. At end-2025, 90% of world refugees are broken down by sex, and 2.3M of them have a known sex but no age. Never divide a demographics band by a `unhcr_get_population` count. World stateless at end-2025 is 2.88M in demographics and 4.48M in population.

**Solutions columns start in different years, and resettlement has no departure country.** At world level, resettlement runs from 1959, refugee returns from 1965, naturalisation from 1990, and IDP returns from 1997. Earlier years are null, not zero, so start each trend at its column's first non-null year. Resettlement is recorded only against the destination, and first-asylum hosts (Türkiye, Lebanon, Pakistan, Uganda, …) carry null resettlement. No tool says which country refugees were resettled from. The `returned_refugees` and `returned_idps` columns on population rows are the same series as in `unhcr_get_solutions`, so count them once.

**Read a footnote before applying it.** On API results, `footnotes_total` excludes caveats naming a country in a summed dimension. Even a zero count can hide relevant caveats. Check `data_notes` and expand that dimension, preserving any dimension already expanded. A caveat naming only an asylum country attaches to every origin's row there. Germany's caveat about arrivals from Ukraine, for example, attaches to the Syrian row in Germany. A call returns at most 20 caveats, those on its inline rows first. When `footnotes_total` exceeds the number returned, list the origin and asylum codes of the rows you report, split across calls until each call's `footnotes_total` equals the number it returns. For a ranking, reselect the hosts by code so each call covers only the rows you cite.

**Read the footnotes before comparing asylum years.** `unhcr_get_asylum_applications` and `unhcr_get_asylum_decisions` return `footnotes` like the other API datasets, and `reporting_periods` gives the release period, which a footnote can narrow. UNHCR's caveat on the United States' 2024 applications and decisions limits them to January–June, so 2023 to 2024 is not a like-for-like fall. Every asylum row can carry a caveat whatever its counts, a zero included. A year with no row carries no caveat: an absent year has nothing to attach one to, so a gap in a series is not a clean year.

## Workflows

**SQL over staged results.** A result larger than `limit`, or one called with `stage`, is staged as a `df_XXXXX_XXXXX` table named in `dataset.name` (the nowcast's in `nowcast_dataset.name`). Call `unhcr_dataframe_describe` with that name for the columns before writing SQL, then `unhcr_dataframe_query` with one read-only SELECT. Aggregate in SQL rather than reading rows out, since the query returns only a short preview of rows unless you ask for more. Join tables from different tools on `year` and the ISO3 columns. On the hosted instance listing is off and every caller shares one staging budget. Keep each name you are given, and re-run the producing call when a table comes back `missing_table`.

**Bureau totals.** `unhcr_get_population` with expand asylum and the year, then:

```sql
SELECT asylum_unhcr_region AS bureau, SUM(refugees) AS refugees_hosted,
       SUM(idps) AS idps, SUM(idmc_conflict_idps) AS idmc_conflict_idps
FROM df_XXXXX_XXXXX
GROUP BY 1 ORDER BY 1
```

The null-bureau group holds Unknown (`UNK`) and IDMC's Abyei Area (`AB9`), which has no UNHCR bureau.

**Bloc recognition rates** (Afghans in the EU, 2016–2025). Call `unhcr_get_asylum_decisions` with origin AFG, the 27 member codes in asylum, and the window. Check each country's levels and units in the staged table with `string_agg(DISTINCT decision_levels, ' | ')` and `string_agg(DISTINCT unit, ',')` grouped by `asylum_iso3`. Then compute the rates from the sums:

```sql
SELECT year,
       ROUND(100 * CAST(SUM(recognized) AS DOUBLE) / SUM(substantive_decisions), 1) AS refugee_recognition_rate,
       ROUND(100 * CAST(SUM(recognized + complementary_protection) AS DOUBLE) / SUM(substantive_decisions), 1) AS total_protection_rate
FROM df_XXXXX_XXXXX
WHERE unit = 'persons' AND substantive_decisions IS NOT NULL
GROUP BY year ORDER BY year
```

The WHERE clause filters numerator and denominator alike. Averaging the per-country rate columns instead puts the 2020 EU Total Protection Rate at 42.5% rather than 59.6%.

**Children's share of a host's refugees.** Call `unhcr_get_demographics` with the asylum country, `population_types: ["REF"]`, and the year. For each sex, subtract its unknown-age count from its total. Where that difference is positive, add the 0–4, 5–11 and 12–17 bands. Divide the combined child count by the combined known-age count and report `age_disaggregated_share` alongside it. A sex with no known ages contributes nobody to either count. If a required count is missing or the denominator is zero, report the share as unknown.
