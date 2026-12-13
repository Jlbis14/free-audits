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
| `sectors` | Optional list of `maintained` or `academy`; the item is skipped for the other kind of school |
| `textKeywords` | Optional expressions matched against a page's own text, for details that sit inside a page, such as the SENCO's name or the hours in the school week |
| `dfe` | What the DfE asks for: `maintained` and `academy` are each `must` or `should`; `source` names other guidance (see `src/checks/audit/dfe.ts`); `condition` describes who it applies to, such as employers of 250 or more people |
| `fix` | Plain English instruction shown when the item fails |

Keywords are wrapped in word boundaries, so `mission` does not match `admissions`.

Review dates can be written as full dates (10 September 2026, 10.09.2026), short dates (10/09/26, Sept 27, 09/2027), terms (Autumn term 2027) or academic years (2027-28). Dates in the document count before dates on the page that links to it, and a recent approval date counts before an older year in the file name.

A document is out of date when its newest academic year in the file name or text is earlier than the current academic year, or when the latest review date is older than `maxAgeMonths`. A future "next review" date always counts as current. Review dates are read from the page text first, then the PDF date, then the server header.

## The DfE list

Each item with a `dfe` entry appears in the DfE list, which says for each one whether it was found or is missing and whether the school must or should publish it. The list follows the DfE pages [What maintained schools must or should publish online](https://www.gov.uk/guidance/what-maintained-schools-must-publish-online) and [What academies, free schools and colleges must or should publish online](https://www.gov.uk/guidance/what-academies-free-schools-and-colleges-should-publish-online), last updated 24 October 2024, plus later statutory guidance on allergy safety (Children's Wellbeing and Schools Act 2026), uniform costs, attendance, safeguarding and relationships and sex education. It was checked on 13 December 2026.

When the kind of school is not known, the stricter duty is shown. A missing `should` item counts as worth improving, not as a legal gap. Contact details come from their own check.

This list checks that something is published, not that it contains every detail the guidance asks for. Read the DfE pages for the full wording.
