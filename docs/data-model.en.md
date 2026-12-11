# Data model: why each field exists

> This is not an API reference — for field names, read `app/js/schema.js`.
> This document answers a different question: **why this field, and not another design.**
>
> Code records *what is*; it cannot record *why it was decided that way*. The "why" is what you
> actually need when you take this project and reshape it for your own case.
>
> The Chinese version ([data-model.md](data-model.md)) is the primary one and is updated first.
> This English version mirrors it section by section; if they ever disagree, the Chinese one wins.

---

## 0. Three rules

These three shape the entire model. Break any of them and every later argument collapses.

### Rule 1 — Derived values are never stored

Anything computable is computed on read: interdialytic weight gain %, ultrafiltration rate,
URR, Kt/V, calcium-phosphorus product, on-target rate, BP grade — all of it.

**Why**: store a derived value and you now have two sources of truth. Change pre-dialysis weight
and forget to recompute the percentage; change a target and forget to refresh the grade — the data
starts contradicting itself, and **no code can detect that contradiction**. This project did exactly
that early on (Dec 5, 2026: editing session start/end times left historical "intra-dialysis" flags stale).

**Cost**: everything is recomputed on every render. Measured (4,000 BP readings / 520 sessions /
10-year span, Node 22):

| Operation | Time |
|---|---|
| `bpStats` full statistics | 6.4 ms |
| `decorateBpWindows` full context resolution | 4.2 ms |
| `bpDaily` per-day aggregation | 11.5 ms |
| `bpWindow(90 days)` | 4.5 ms |

A page uses one to three of these; well under 40 ms, imperceptible. Worth paying: in exchange you
get exactly one version of the truth, forever.

### Rule 2 — Deletion writes a tombstone

When removing a record, besides splicing it out of the array, you must write
`meta.deleted[id] = timestamp`.

**Why**: merging across devices is a **union**. Delete on the phone, the laptop still has it, the
union brings it back and pushes it to the server — the user sees "the thing I deleted came back".
That bug is nearly impossible to reproduce and impossible to explain. With a timestamped tombstone,
merge discards when `deletedAt >= record.updatedAt`.

**This is not hypothetical.** It happened here: a verification script pushed 9 fake records to the
server, they were deleted locally, still present remotely, and every sync resurrected them.
Cleaning up required retrofitting tombstones.

### Rule 3 — Context is derived from time, never from what was selected

A BP reading's context (pre / intra / post dialysis) is **not** whatever was picked when saving.
It is determined by **which session time window the reading falls into**.

**Why**: if you store the selected context, then fixing a session's start/end time later invalidates
every historical reading — and requires a data migration to repair. Resolving from the real time
window (`decorateBpWindows`) means correcting a session's times automatically corrects history:
no migration, no re-entry.

---

## 1. Shape

```
archive
├── profile       patient baseline (rarely changes)
├── targets       per-metric target overrides (the prescription)
├── prefs         personal preferences (synced with the archive, not device-local)
├── meta          archive metadata + tombstones
└── record arrays (9 kinds, each record has id and updatedAt)
    ├── bp            blood pressure (with context)
    ├── sessions      dialysis sessions (five stages)
    ├── dryWeights    dry-weight adjustment history
    ├── labs          lab panels (one draw = one row, values are a sparse map)
    ├── meds          current medication list
    ├── medChanges    why a medication was changed
    ├── prescriptions dialysis machine parameters, versioned
    ├── events        events (med taken, symptoms…)
    └── expenses      costs (out-of-pocket required, pre-insurance total optional)
```

**Why arrays of records rather than one row per day**: BP is measured 3–6 times a day, dialysis runs
three times a week, labs come once a month. Three frequencies spanning an order of magnitude —
forcing them into a daily row leaves 90% of the fields empty forever.

---

## 2. `profile` — patient baseline

```js
{ name, sex, birthYear, height, dialysisStart, primaryDisease,
  center, schedule: [2,4,6], scheduleDetail: { 2:{shift:'PM',hours:4} },
  residualUrine, allergies, notes }
```

| Field | Why it exists |
|---|---|
| `birthYear` | **Not profile trivia — a computation input.** Pre-dialysis BP reference is age-banded (≥60 → 160/90, else 140/90). Store the year, not the age: age changes, year doesn't. |
| `height` | Denominator of BMI. |
| `dialysisStart` | Vintage. Needed to explain trends like "why is residual function declining". |
| `schedule` | Array of weekdays, `0 = Sunday`. Drives the calendar and **whether today is a dialysis day**. |
| `scheduleDetail` | **Per-weekday shift** (AM/PM, hours). When present it is authoritative and `schedule` is derived from its keys. Why not `schedule: [{dow, shift}]`: old data only has `schedule`, and restructuring forces a migration of everything. Two keys coexist — with detail you know the shift; without it you still know the day. |
| `residualUrine` | 24 h urine volume in mL. With residual urine the UF ceiling can be relaxed, which explains "why this patient can pull 2.5 L without crashing". |

**Common mistake**: putting dry weight in `profile`. See the next section.

---

## 3. `sessions` — dialysis sessions (five stages)

One session, split the way the procedure actually runs. This is the most domain-specific part of the model:

```js
{
  id, date, shift, status, missed, missedReason,
  startAt, endAt, startAtSrc, endAtSrc,        // A  basics
  modality: ['HD'], dialyzer,
  pre:  { wt, sys, dia, hr, gain },            // B  pre-dialysis
  rx:   { dryWt, targetUf, hours, qb, na, k, ca, bicarb, temp, anticoag },  // C  prescription
  intra: [{ time, sys, dia, hr, ufDone, symptoms, action }],               // D  intra-dialysis
  events: [...], medsGiven: [...],
  post: { wt, actualUf, durationActual, durationSrc, sys, dia, hr },       // E  post-dialysis
  adequacy: { bunPre, bunPost, spKtV }         // F  adequacy
}
```

### Why five stages instead of one flat table

Because **the same quantity means different things at different stages and cannot share a field**:

- `pre.wt` (weight on the machine) and `post.wt` (weight off) differ by the ultrafiltrated volume.
  Collapse them into one `wt` and you can never compute how much was removed.
- `pre.sys` and `post.sys` are two independent measurements, four hours and two litres apart.
- `rx.targetUf` (**planned** removal) and `post.actualUf` (**actual** removal) are two facts.
  Their difference is the deviation.

### Three volumes people constantly confuse

This is the core reason the table looks like this:

| Field | Meaning | Unit | Source |
|---|---|---|---|
| `pre.gain` | **Interdialytic weight gain** | kg | Patient weighed before the session, minus weight after the previous one |
| `rx.targetUf` | **Planned removal** for this session | mL | Physician, derived from dry weight |
| `post.actualUf` | **Actual removal** | mL | Machine readout at disconnection |
| `rx.dryWt` | **Dry weight** (target weight for this session) | kg | Physician; may change weekly |

Relationships: `pre.wt ≈ rx.dryWt + pre.gain`, `post.actualUf ≈ pre.gain × 1000 ± residual urine`

**Why `pre.gain` is stored rather than inferred from "pre weight − last post weight"**: the old
algorithm produced absurd values (even negative) whenever the patient changed centres, missed a
weigh-in, or the previous session had no weight. The form now asks for it directly; for legacy
records without it, `calc` falls back to the old algorithm — compatible, but not dependent.

### Why `status` coexists with `startAt/endAt`

`running` is a **derived** state, not something a human selects: a start with no end means running.
`normalize()` recomputes it from timestamps, so you can never have "status says running, but the
patient left hours ago". Only `missed` (skipped) and `partial` (ended early) are explicit human
claims and are preserved.

### Why `adequacy` lives both in the session and in labs

`adequacy.bunPre/bunPost` are the **paired bloods drawn on the machine**; `urea/urea_post` in
`labs` are the **paired values on the lab report**. Both can exist. `labAdequacy()` resolves in this
order: **machine-reported spKt/V on the lab report → else compute from its own urea pair → else fall
back to the session's**. Machine measurement beats formula estimation.

---

## 4. `dryWeights` — why dry weight is its own table

```js
{ id, date, kg, reason, by }
```

**Why not a single `profile.dryWt` field**:

1. **It changes weekly.** A three-month archive holds 3–5 adjustments. As a single field, editing it
   rewrites history — last month's "2.1 kg gain" silently becomes "2.6 kg gain", when that session
   was in fact 2.1.
2. **It has to be traceable.** "Why is BP low all month?" → dry weight went 46.5 → 46.1 → because it
   was lowered by 0.4 kg. Without this table the question is unanswerable.
3. **It needs a reason and an author.** `reason` (follow-up adjustment / too low after session) and
   `by` (who decided) are the first things a physician asks at a follow-up.

Look up a given day with `dryWtAt(date)`: the most recent record on or before that day, else the
earliest one. Not an average — dry weight is a step function, not a continuous signal.

`rx.dryWt` (the value used for that session) versus `dryWeights` (the adjustment history):
the former is "what we dialysed against that day", the latter is "when did it change to what".
**Both are necessary** — sometimes it is changed ad hoc between sessions without going through the
formal adjustment.

---

## 5. `bp` — blood pressure, and why `ctx` is this granular

```js
{ id, at, sys, dia, hr, ctx, arm, posture, medTaken, sessionId, note }
```

`ctx` values: `morning` / `preHD` / `intraHD` / `postHD` / `bedtime` / `symptom` / `other`

**Why "morning / evening" is not enough**: a dialysis patient's BP is not a smooth line — it is
pulled in two directions within a single day:

| Context | Reflects | Different target |
|---|---|---|
| `morning` | Fluid accumulated between sessions | Reference 140/90 (age-adjusted) |
| `preHD` | The peak of the weight gain | Same reference, but usually the highest reading |
| `postHD` | Tolerance after fluid removal | **Low is common**; 110/70 is not automatically "good" |
| `bedtime` | The day's settling trend | — |

With only morning/evening, a post-HD 105/65 gets averaged into "mean BP", dragging it down, and you
read "mean 128/82, well controlled" — **which is false**. The real conclusion is "165 before, 105
after, 60 mmHg swing, hypotensive post-dialysis". Those two conclusions imply completely different
management.

**Why `arm` / `posture` are stored but rarely shown**: an inter-arm difference >10 mmHg is
clinically meaningful, but demanding it every time is excessive burden. Store it, expose it on
demand, don't require it.

**`sessionId` is currently unused.** The BP-to-session link comes from the time window (Rule 3), not
a foreign key. The field exists for the two-shifts-per-day case, where pure time windows are ambiguous.

**`medTaken`**: whether medication was taken **before** this reading. Three states
(`true` / `false` / `null` = not recorded). Used to compare medicated vs unmedicated BP.
The third state matters: `null` means "not filled in", never "didn't take it".

---

## 6. `labs` — one draw, values as a sparse map

```js
{ id, month: '2026-12', date: '2026-12-08', val: { hb: 108, p: 1.82, ... }, note, src: [], edited }
```

- `month` is the filing month; `date` is the draw date. **Neither derives from the other** — a draw
  at month end is filed into the next month's folder.
- `val` is a **metricId → number** sparse map. Of 77 metrics a given draw usually covers 15–25;
  keys not measured simply do not exist.
- `src` records provenance (manual / OCR / import), `edited` flags human modification.

**Why not an array of `{ metric, value }`**: a single-metric trend needs `val[metricId]` in one hit;
an array needs a scan. 77 metrics over several years makes that visible.

**Metric definitions live in `metricsData.js` (77 entries)**: name, unit, decimals, category,
target range, direction. **Ranges live in the metric library; overrides live in `targets`** —
the library is the generic reference, `targets` is this patient's prescription.

---

## 7. `meds` vs `medChanges` — why two tables

```js
meds:       { id, name, scope:'daily'|'dialysis'|'other', dose, freq, start, end, metricId, note, rev }
medChanges: { id, date, medId, from, to, basisMetric, basisValue, decidedBy, recheckDue, result, verdict }
```

`meds` answers "**what am I taking now**"; `medChanges` answers "**why did it become this**".

**Why `meds` alone is not enough** (editing the dose in place): you lose all history. And the first
question at every follow-up is "what was added this month, and how did the BP respond". Keep only the
current dose and that causal chain is gone.

`scope` has exactly three legal values: `daily` (oral, routine; antihypertensives logged with BP),
`dialysis` (given on the machine, e.g. erythropoietin, L-carnitine), and `other` (everyday meds tied
to neither BP nor dialysis, e.g. sodium bicarbonate — only `other` appears on the "Today → Meds" page).
**Do not put drug classes in it** ("antihypertensive", "phosphate binder") — that is presentation data,
and putting it there breaks grouping. Categories belong in `note`. Stopping a med writes `end`
(the stop date), never deletes the row; deletion goes through tombstones and past dose events stay
in the daily log.

Three `medChanges` fields deserve their own explanation:

| Field | Why |
|---|---|
| `basisMetric` / `basisValue` | **What justified the change** ("because phosphate was 1.9"). A change without a basis is a diary entry |
| `recheckDue` | When to re-check. Set it and the app can surface "phosphate is due this visit" |
| `result` / `verdict` | Outcome and conclusion (`keep` / `adjust` / `stop`). **The last link of the loop** — most record tools omit it |

---

## 8. `prescriptions` — why separate from `meds`

```js
{ id, date, hours, qb, qd, dialysate:{na,k,ca,bicarb,temp}, anticoag, dialyzer, note, rev }
```

`meds` is what the patient swallows; `prescriptions` is what the machine is set to (blood flow,
dialysate composition, dialyzer model). Both are "prescriptions", but one is oral and one is machine
configuration — merged into one table, 80% of the columns would be permanently empty.

**Why `rev` instead of editing in place**: a dialysis prescription means "from this date, do it this
way", and historical sessions must remain explainable ("what settings were used that day"). So you
append a new record, never mutate an old one. Resolve a session's settings with `latestRxBefore(date)`.

---

## 9. `events` — why an event table beyond BP

```js
{ id, date, type:'medTaken', title:'amlodipine', note:'5mg', at, kind:'daily'? }
```

**Taking a medication is not an attribute of a BP reading.** Three doses and two readings a day,
at non-overlapping times. Hanging medication off the BP record forces users to "take a reading in
order to log a pill".

`kind:'daily'` marks doses logged on the "Today → Meds" page (scope=other): the BP page's custom
drug-name candidates and its "not linked to a BP reading" label use it to exclude everyday meds.
The mark survives deletion of the drug, so history never disappears; legacy events without the
mark fall back to matching the drug name against the scope=other list.

Session-level `events` also carry `type:'idh'` (intradialytic hypotension symptoms):
`{id, type:'idh', time, note, at}`, written by the "log symptom" entry in the dialysis day sheet
(added 2026-12-11; before that there was no entry and the trend page's IDH was always 0 for new
data). Consumers (`sessionIdh` / `dialysisSeries`) only count symptoms that were actually recorded
(session events or legacy intra-point `symptoms`) — never guessed.

`events` and BP are interleaved by time in the daily view but **stored completely independently**.

**Why `at` is minute-precise and `date` is redundant**: `date` is the **local** day, used for grouping
and statistics; `at` is a UTC ISO timestamp, used for ordering and cross-timezone correctness.
`date` **cannot** be derived from `at.slice(0,10)` — that is the UTC day, and a 07:00 Beijing reading
lands on the previous day. **This project hit that bug twice.**

---

## 10. `expenses` — fixed enum, no free text

```js
{ id, date, reason:'hd'|'hdmed'|'lab'|'daily'|'other', amount, origAmount|null, note }
```

`amount` is the **out-of-pocket** part (required); `origAmount` is the **pre-insurance total**
(optional; legacy records lack the field). **The insurance-covered part is never stored**: it is
displayed as `origAmount − amount`, a subtraction at render time. Reimbursement rules differ by
region; storing them would mean maintaining a rules table, and bad data is harder to clean up than
no data. `origAmount` counts as "filled" only when > 0, and statistics state the coverage explicitly
("N of M records have a pre-insurance total") so partial data is never mistaken for the whole.
Five fixed reasons, no free input.

**Why**: free input fragments "dialysis fee / haemodialysis / dialysis" into three categories, and
the statistics then produce three small numbers, each wrong. **Fragmented categories destroy the
statistics.**

---

## 11. `targets` / `prefs` / `meta` — three easily confused settings

| Key | What it is | Synced with archive | In export |
|---|---|---|---|
| `targets` | Per-metric target overrides (the prescription) | ✅ | ✅ |
| `prefs` | Personal preferences (favourite metrics, custom drug names) | ✅ | ✅ |
| `meta` | Archive metadata (save time, tombstones, demo flag) | ✅ | ✅ |
| AI key in `localStorage` | Model API key (encrypted at rest with your passphrase) | ❌ **never** | ❌ **never** |
| AI memory & shortcuts in `localStorage` | Long-term notes, quick phrases (`aiLocal`) | ❌ **never** | ❌ **never** |

**Why the AI key and AI memory are not in the archive**: the archive gets exported as JSON, mailed as a backup
attachment, and synced to every device. A key inside it would end up sitting in an inbox; memory entries can
say things like "the doctor said I may raise the dose myself", and shortcut phrases are the user's own
sentences (often with drug names and doses). So they live in their own `localStorage` keys — not in
`emptyArchive()`, not in `ARRAY_KEYS`. That isolation is deliberate; don't "helpfully" merge them in.

> 2026-12-10: the AI shortcut table and long-term memory used to sit in `prefs`, so they synced and exported
> with the archive. After a code review they were moved out under the same rule (existing copies are migrated
> once at startup, and `normalize()` strips them from the archive). The key is now encrypted at rest with a
> passphrase; the plaintext only lives in memory for the session.

`meta.deleted` is the tombstone table. `normalize()` does **not** prune it by age: propagation is never
confirmed, so a device that has not synced for a long time (or an old backup) may still hold a deleted record; once its tombstone is gone, the next merge brings the record back. Tombstones are tiny (one id plus one timestamp), so they are kept; pruning would require confirming that no peer still holds the id.

---

## 12. Derived quantities (all in `calc.js`, none stored)

| Quantity | Formula | Reference |
|---|---|---|
| Weight gain % | `pre.gain / rx.dryWt × 100` | ≤5%, flag above |
| Planned UF volume | `(pre.wt − rx.dryWt) × 1000` or `pre.gain × 1000` | — |
| UF rate | `actualUf(mL) / dryWt(kg) / hours` | ≤13 mL/kg/h |
| UF deviation | `actualUf − targetUf` | within ±300 mL |
| URR | `(BUN pre − BUN post) / BUN pre × 100` | ≥65%, ideal 70 |
| Creatinine reduction ratio | `(creat pre − creat post) / creat pre × 100` | no accepted reference; **not graded** |
| spKt/V | Daugirdas II: `−ln(R − 0.008t) + (4 − 3.5R) × UF/W` | ≥1.2 |
| Corrected calcium | `Ca + 0.02 × (40 − albumin)` | — |
| Ca × P product | `Ca(mmol/L)×4.008 × P(mmol/L)×3.097` | <55 mg²/dL² |
| TSAT | `Fe / TIBC × 100` (or `Fe + UIBC` when TIBC absent) | 20–45% |
| BMI | `dryWt / height(m)²` | 18.5–24 |

**Creatinine reduction ratio is not creatinine clearance.** Clearance needs 24 h urine volume and
urine creatinine, which this archive does not hold. This is only the pre/post drop, same convention
as URR.

---

## 13. Porting this model elsewhere

These tables are shaped like **haemodialysis**. When you move to another domain, the fields change
but these "whys" should survive:

| Keep | Because |
|---|---|
| Store the same quantity per stage (pre/post ≠ two random measurements) | The difference itself is information |
| Changes go in their own table, with reason and author | A single-value field rewrites history |
| Adjustment records carry basis / recheck date / conclusion | Only a closed loop is useful at follow-up |
| Compute all derivations on read | Two sources of truth inevitably disagree |
| Tombstone every deletion | Required by union-based multi-device merge |
| Categories are fixed enums | Free text destroys statistics |

Peritoneal dialysis (no weight gain/removal, but dwell volume), chemotherapy (cycles rather than
frequency), rehabilitation (exercises rather than drugs) — all six still hold; every field name
must be redefined.

---

Terms that translate badly are listed in [glossary.md](glossary.md) — "脱水" here is
ultrafiltration, not dehydration, and five others like it.
