# Audit items

`config/audit-items.json` lists the content a school is expected to publish.

| Field | Meaning |
| --- | --- |
| `id` | Short unique name, used in the check id |
| `title` | Shown on the dashboard |
| `severity` | `critical`, `high`, `medium` or `low` |
| `keywords` | Regular expression fragments matched against page titles, headings, addresses and link text |
| `linkHosts` | Optional hosts that count as a match for an external link, for example the Ofsted site |
| `maxAgeMonths` | Longest age of a document before it is out of date, or `null` for no review period |
| `phases` | Optional list of `primary` or `secondary`; the item is skipped for other phases |
| `fix` | Plain English instruction shown when the item fails |

Keywords are wrapped in word boundaries, so `mission` does not match `admissions`.

A document is out of date when its newest academic year in the file name or text is earlier than the current academic year, or when the latest review date is older than `maxAgeMonths`. A future "next review" date always counts as current. Review dates are read from the page text first, then the PDF date, then the server header.
