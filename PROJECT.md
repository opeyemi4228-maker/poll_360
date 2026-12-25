# Poll360 — the whole project

**From the booth to the broadcast.**

One document covering what this product is, who uses it, how a result travels
through it, and where every part of it lives. Read it start to finish once if
you are new. After that, use it as a map.

> **Current as of 6 November 2026, commit `5043b18`.** 979 tracked files,
> 1,443 tests in 340 suites, all passing. Where an older document in this
> repository disagrees with this one, this one is right. See
> [§24](#24-the-other-documents).

---

## At a glance

| | |
|---|---|
| **What** | Parallel vote tabulation for Nigerian elections. It runs a second, independent count of the same ballot boxes INEC counts, then puts that count in front of a situation room, a newsroom and a video wall |
| **Who** | Thousands of polling unit agents on their phones, and one campaign's situation room of up to sixty people across ten desks |
| **Live** | `poll-360.vercel.app`. Pushing to `main` deploys it, and any other branch gets a throwaway preview |
| **Stack** | Next.js 16 (App Router, Turbopack, `proxy.js`) · React 19 · Tailwind CSS v4 · Postgres on Neon · Prisma 7 · Claude for reading handwriting and understanding questions |
| **Shares a record with** | **Data Bank** (intake, evidence, agent list), **Agent360** (check-ins, SOS) and **RUN** (Rise Up Naija's approved-agent list) |
| **Right now** | The situation room is locked to **Atiku Abubakar**, and the other candidates are watched as the opposition ([§11.9](#119-whose-room-it-is)) |

---

## Contents

1. [What it is](#1-what-it-is)
2. [The rules everything derives from](#2-the-rules-everything-derives-from)
3. [Status: what actually runs](#3-status-what-actually-runs)
4. [Three products, one record, three databases](#4-three-products-one-record-three-databases)
5. [Who uses it](#5-who-uses-it)
6. [Roles and capabilities](#6-roles-and-capabilities)
7. [Addresses: two domains, one deployment](#7-addresses-two-domains-one-deployment)
8. [The journey of a result](#8-the-journey-of-a-result)
9. [Integrity, verification and evidence](#9-integrity-verification-and-evidence)
10. [Reading the sheet](#10-reading-the-sheet)
11. [The situation room](#11-the-situation-room)
12. [The other screens](#12-the-other-screens)
13. [The broadcast desk](#13-the-broadcast-desk)
14. [Ask Poll360 and Poll360 AI](#14-ask-poll360-and-poll360-ai)
15. [INEC's result portal (IReV)](#15-inecs-result-portal-irev)
16. [The data model](#16-the-data-model)
17. [The library](#17-the-library)
18. [Components](#18-components)
19. [Tests](#19-tests)
20. [Scripts](#20-scripts)
21. [Configuration](#21-configuration)
22. [Running locally](#22-running-locally)
23. [Deploying](#23-deploying)
24. [The other documents](#24-the-other-documents)
25. [House style](#25-house-style)
26. [Things to watch](#26-things-to-watch)
27. [Recent history](#27-recent-history)

---

## 1. What it is

Poll360 is a **parallel vote tabulation** system for Nigerian elections. It is
not an electoral commission and it publishes no official result. It runs a
second, independently sourced count of the same ballot boxes INEC counts. When
a figure is announced, there is then something other than trust to hold it
against.

The whole product in one paragraph: a named person stands in a polling unit.
When counting finishes, they read the result off Form EC8A, type the figures
into a phone and photograph the sheet. The system checks the figures against
the sheet and the sheet against its own arithmetic, and attaches the booth
code. It then puts the total in front of a situation room, a newsroom and a
video wall in the same second, always beside the share of booths that total is
built from. Later the same night, it holds that count against INEC's own
published sheets and against what was announced, and says where the three
disagree.

The ground it is sized against, as INEC publishes it ([lib/site.js](lib/site.js)):

| | |
|---|---|
| States | 37 (36 + the Federal Capital Territory) |
| Geopolitical zones | 6 |
| Local governments | 774 |
| Wards | 8,809 |
| Polling units | 176,846 in INEC's current list (see [§26](#26-things-to-watch)) |
| Senatorial districts / federal constituencies | 109 / 360 |

A polling unit code carries its own address. In `SS/LL/WW/UUU` the parts are
state, local government, ward and unit, so the hierarchy is read off the code
rather than stored beside it. Storing both would let the two disagree. On the
night they disagree the code wins, because the code is what is printed on the
sheet in the agent's hand ([lib/units.js](lib/units.js)).

---

## 2. The rules everything derives from

**Silence is not zero.** A booth nobody has reported from is drawn grey and
labelled "no returns yet". It is never shown in a party's colour or as a low
number, because an absence is not a result. The same rule now governs the
lights: grey is not a light ([§11.3](#113-the-lights)), and a missing BVAS figure
is never a zero.

**Coverage travels with every total.** A leader on 4% of booths is not a
leader. Every figure the system publishes carries the share of booths behind
it: on the wall, in the studio, in the export and on every published card.

**It never says "fraud" about a person.** The integrity screens state the
arithmetic and name the unit so a person can read it against its photographed
sheet. "Signs of fraud" is the name of a *family of findings*, and every one of
them opens onto a sheet. None of them is a verdict ([§9](#9-integrity-verification-and-evidence)).
A system that accused people automatically would be worse than useless: the
first false accusation would discredit every true one.

**Nobody approves their own work.** Nobody checks a result they filed, clears a
card they wrote or resolves an item they raised. This is enforced on the item,
not the role, so holding two desks never gets round it
([lib/room/act.js](lib/room/act.js), [app/broadcast/actions.js](app/broadcast/actions.js)).

**The principal decides emphasis, never figures.** A campaign's room is not
neutral and says "us". But nothing may be weighted, favoured or rounded because
a party is the principal ([lib/principal.js](lib/principal.js), [lib/spread.js](lib/spread.js)).

**Command is a clean slate.** The live Command dashboard holds nothing until a
real feed arrives: no past election, at any depth. Earlier elections' results
belong on the Results and analysis screens.

---

## 3. Status: what actually runs

Everything described in this document is built and runs.

| Area | Files | What is in it |
|---|---|---|
| `lib/` | 243 | Domain logic, storage, intake, integrity, the room, Ask Poll360, IReV |
| `public/` | 243 | Map geometry, polling unit lists, icons, party marks, candidate photographs, service worker |
| `components/` | 192 | Every screen |
| `app/` | 136 | Routes, layouts, server actions, 34 API routes |
| `tests/` | 94 | Node's own test runner, no test dependency |
| `scripts/` | 38 | Build, import, seed, migrate, replay, clear, gather |
| `prisma/` | 11 | Schema and 9 migrations |

Two companion documents cover load and attack, and both state their own limits:

- **[SECURITY.md](SECURITY.md)** covers what each defence is for and what it
  deliberately does not do. In short: the content security policy is enforced
  with a per-request nonce. Rate limits are keyed on an established address,
  not a header the caller sends. Failed sign-ins are counted where every
  instance can see them. Every delivery to Data Bank is signed.
- **[SCALE.md](SCALE.md)** covers what this can carry and where the ceiling is.
  Board figures are shared between everybody asking the same question. Totals
  are computed in the database. The ground filter is an index scan. The
  pipeline to Data Bank is bounded and drains itself
  ([lib/circuit.js](lib/circuit.js)).

**Held until further notice:** the room is locked to one candidate
([§11.9](#119-whose-room-it-is)).

---

## 4. Three products, one record, three databases

```
   POLL360                AGENT360                 DATA BANK
   what was the result    was somebody             what arrived, from whom,
                          actually standing        when, and what happened
                          there                    to it
       │                       │                        │
       └───────── figures ─────┴──── check-ins ─────────┤
                                                        │
                        sealed and chained for the eighteen months
                        between a polling day and a tribunal
```

### Data Bank

Data Bank (formerly DumpSite) is the intake, classification and routing hub.
Its source is at `~/Desktop/WebApp/DumpSite`. Everything Poll360 receives is
also delivered there: `REGISTRATION`, `RESULT_SHEET`, `RESULT_FIGURES`,
`SITUATION_REPORT` and `MESSAGE`. All of it goes through one function in
[lib/databank.js](lib/databank.js) and is **signed**
([lib/databank-signature.js](lib/databank-signature.js)).

That door **never blocks and never throws.** Whatever does not land is kept in
`dumpsite_outbox`, and `npm run databank:replay` sends it again. The replay is
safe to run twice because the hub dedupes on the external id every row carries.
A gate and a circuit breaker keep a slow hub from holding thousands of sockets
open on the busiest hour ([lib/circuit.js](lib/circuit.js)).

Data Bank also holds three things Poll360 deliberately does not:

- **The agent list.** Poll360 keeps no list of agents. It asks Data Bank who is
  waiting, records what an administrator decided (which issues a code), and
  checks every sign-in code against it ([lib/databank-agents.js](lib/databank-agents.js)).
- **INEC's published sheets**, in the "INEC Result Datas" account
  ([§15](#15-inecs-result-portal-irev)).
- **Figures that reached the hub another way.** These can be counted on Command
  under four named refusals that stop double counting
  ([lib/hub-returns.js](lib/hub-returns.js)).

Treat Data Bank's own extraction carefully. Items route there, but its
`dumpsite.result_figures` table has been seen empty. Check the extraction
tables, not the item counts.

### Agent360 and RUN

**Agent360** holds check-ins, the SOS and presence scores. It shares a database
with Poll360 under the rule **one writer per table**: the agents' app signs a
request and Agent360 does the writing. The signature covers this body at this
second, cannot be moved onto another phone number, and expires in five minutes
([lib/agent-door.js](lib/agent-door.js), [lib/agent360.js](lib/agent360.js)).
Filing a return never waits on it.

**RUN** (Rise Up Naija) holds the approved polling unit agents. It is a second
sign-in door for agents ([§5](#5-who-uses-it)).

### The three databases

| Database | Setting | What it is for |
|---|---|---|
| The original | `DATABASE_URL` | **What the live site uses.** It reached its plan's storage ceiling once, so it is kept lean and never altered casually |
| Data Bank's | `DATABANK_DATABASE_URL` | Every Poll360 table was copied into Data Bank's `public` schema, which Data Bank does not use itself. When this is set, Poll360 reads and saves there. **Local development uses it.** Unset it to go back to the original. One module decides: [lib/database-url.js](lib/database-url.js) |
| The second | `SECOND_DATABASE_URL` | Photographs and already-delivered bodies, and nothing else. Space beside the working database, not a replacement. If it is unset nothing changes; if it is unreachable, a photograph is kept in the working database instead ([lib/second-database.js](lib/second-database.js)) |

This split has one consequence you cannot forget: **a schema change made locally
has not been made on the live site.** See [§23](#23-deploying).

---

## 5. Who uses it

There are **two separate populations**, in two separate tables, with two
separate session systems.

### Staff accounts (`User`)

These are the room: an administrator and the people at its ten desks. An
administrator issues each one a credential. They sign in with email or phone
and a password ([lib/session.js](lib/session.js)). An account has one home
`role` and may hold extra desks in `roles` (see `rolesOf` in
[lib/roles.js](lib/roles.js)).

### Polling unit agents (`Coordinator`)

There are thousands of them. They sign themselves up and are approved by a
human. Each holds the polling units **assigned** to them
([§11.4](#114-assignments)) and is finished the morning after polling day
([lib/coordinator-session.js](lib/coordinator-session.js)).

They are deliberately not one table with staff. Sharing one meant a sign-in
page addressing both audiences and serving neither, and one code path where a
mistake made for the four thousand could reach the four. The two meet in
exactly one place: the bridge column on `results`, which records that a
coordinator filed the return ([lib/coordinators.js](lib/coordinators.js)).

### How an agent signs in

There are two doors, and both lead to the same session.

**With a code**, which looks like this:

```
    33-0101001-K7M4QX
    ── ─────── ──────
    │     │       └ six random symbols: the credential
    │     └ their booth, so they can check it against their sheet
    └ their state
```

It is not the polling unit code itself. That code is public, printed on every
result sheet, so accepting it would let anybody holding a sheet sign in as that
booth's agent ([lib/agent-code.js](lib/agent-code.js)). Data Bank confirms the
code on every sign-in. When Data Bank cannot be reached, nobody new can sign in
and the form says so plainly. An agent already signed in keeps filing.

**With RUN.** When `RUN_CLIENT_ID`, `RUN_CLIENT_SECRET` and `RUN_REDIRECT_URI`
are set, the sign-in page offers "Sign in with RUN". The agent signs in on
RUN's own page and never types a RUN password into Poll360. Poll360 receives a
verified identity and mints its own session, the same one the code produces
([lib/run-oauth.js](lib/run-oauth.js), [app/agent/run/](app/agent/run/)). The
only difference: Data Bank's update and situation boards attribute by code, so
those two relays are skipped for a RUN agent. The update is still saved and
still reaches the room. If the settings are left unset, the button does not
appear.

---

## 6. Roles and capabilities

All roles and capabilities live in one table ([lib/roles.js](lib/roles.js)):
17 roles and 41 capabilities. Permissions are a table rather than
`if (role === …)` scattered through the app, so "who can see the sheets?" has
one place to be answered.

### Office accounts

| Role | Home | What it is |
|---|---|---|
| `SUPER_ADMIN` | `/admin` | Runs the deployment. Can open everything, and alone issues accounts and assigns agents |
| `SITUATION_ROOM` | `/room` | The original all-in-one room: count, field and output on one dashboard, including the Analytics and Planning heads |
| `VIEWER` | `/console` | Signed in, nothing assigned. Should almost never be seen |

### The room's desks

These are the people of a sixty-person room. Each desk is a role with one
screen of its own and reads only its own ground. **None of them opens the
Analytics or Planning screens, or the old `/room`.**

| Desk | Roles | Screen | Its job |
|---|---|---|---|
| Director | `DIRECTOR` | `/room/director` | Escalations, race calls, what goes on air |
| Super Admin console | `SUPER_ADMIN` | `/room/admin` | Issue desks, place people on ground, import the party's list, set deadlines |
| Zone lead | `ZONE_LEAD` | `/room/zone` | Supervises the observers of one or more zones |
| State observer | `STATE_OBSERVER` | `/room/observer` | Their states, local governments or wards, and the room's own dashboards for that ground |
| Verification | `VERIFIER`, `LEAD_VERIFIER` | `/room/verify` | Results against sheets, corrections. The lead also takes disputes and assigns the queue |
| Technical operations | `TECH_OPS`, `TECH_SECURITY` | `/room/tech` | The flow of data and the services under it. **Reads no sheet, edits no figure.** Security can also end sessions and block addresses |
| Broadcast team | `BROADCAST_WRITER`, `BROADCAST_CLEARER` | `/room/broadcast` | Writes cards from the cleared count. Clears someone else's, and takes the programme live |
| Field operations | `FIELD_OPS`, `WHATSAPP_DESK` | `/room/field` | Chases agents who have not reported, answers SOS, reads WhatsApp |
| Legal and evidence | `LEGAL` | `/room/legal` | Reads the evidence and builds tribunal packs |
| Video wall | `WALL_DEVICE` | `/wall` | A display. Shows what it was set to show and accepts no input |

**Retired, and kept on purpose:** `PU_AGENT` (the old staff booth account,
which can no longer sign in but still authors old rows) and `BROADCASTER`
(merged into the room). An account still holding a retired role is
**stranded**, not promoted: it holds nothing, and the administrator is told to
re-issue it. Promoting a newsroom account to the room would unseal incident
narratives for it.

### The capabilities, grouped

| Group | Capabilities |
|---|---|
| Accounts and system | `accounts:issue` · `system:read` · `assignments:manage` · `staff:assign` · `lights:settings` · `audit:read` · `security:act` |
| The count | `results:file` · `results:upload` · `results:verify` · `results:correct` · `results:second-check` · `results:dispute` · `results:export` · `sheets:read` |
| Comparing records | `gap:read` · `declared:file` · `records:read` |
| The room | `room:read` · `room:counts` · `room:cleared` · `items:resolve-red` · `items:resolve-yellow` · `items:resolve-field` · `items:close-dispute` · `items:escalate` · `items:lead` · `field:act` · `tech:raise` · `tech:run` · `evidence:pack` |
| The field | `incidents:file` · `incidents:read` · `whatsapp:read` · `whatsapp:claim` |
| Broadcast | `broadcast:render` · `broadcast:draft` · `broadcast:clear` · `broadcast:air` · `broadcast:call` · `broadcast:hold` |

There is also one **personal grant**: entering a result read down the phone
(`phoned_in_entry`). It is handed to one named observer or field operator, not
to everybody holding the desk.

The splits that carry an argument:

- **`results:file` vs `results:upload`.** An agent files their own booth and
  cannot name another, because the unit comes from their assignment, not from
  the form. A form that lets somebody type a unit code can file for a booth
  nobody gave them, so that power is a separate grant.
- **`room:counts` vs `room:cleared` vs `room:read`.** The technical desk sees
  what is flowing with no vote figure in it. Broadcast sees only the
  **cleared** count, meaning what may be said on air. Observers see the live
  count for their ground.
- **Draft, clear and air are three powers, not one.** A product that grants
  them as one has no editorial control; it has a button. Race calls and
  corrections (`broadcast:call`) belong to the Director and the Super Admin
  alone.
- **`gap:read` vs `declared:file` vs `records:read`.** Whoever types the
  declared figure decides what our count is held against, so writing it is its
  own grant. `records:read` lets desks read the three-way comparison inside
  their own dashboards without opening the screen where figures are entered.
- **`whatsapp:read`** is the most sensitive read in the product, because a
  thread names a booth and a person in the same breath.
- **A grant is never the whole answer for a scoped role.** The grant says a
  role may do something at all. [lib/ground.js](lib/ground.js) says where.

### The guard

Every dashboard page calls [`requireUser`](lib/guard.js) as its first
statement. It never runs in middleware, in a layout a client route change can
skip, or in the browser. A signed-out visitor goes to sign in. A signed-in
visitor in somebody else's room is sent to their own, not shown a 403, which
would confirm the room exists. `?next=` is never echoed into the sign-in
redirect, because an open redirect is how a phishing link wears your domain.

Every act in the room goes through [lib/room/act.js](lib/room/act.js). Screens
and API routes call the same functions, so a button and an endpoint cannot
disagree, and a hidden button is never the control.

---

## 7. Addresses: two domains, one deployment

Agents do not sign in to Poll360. They open **"Agents"** at its own address,
with its own name, icon and manifest, and install it as its own app. Nothing an
agent sees says Poll360.

It is still one deployment. [proxy.js](proxy.js), Next.js 16's replacement
for `middleware.js`, serves `app/agent` at the root of
`NEXT_PUBLIC_AGENT_URL`, so `/login` there is `app/agent/login`. Anything else
on that address is a missing page. [lib/agent-address.js](lib/agent-address.js)
builds every link, so a page never knows which arrangement it is running under.

Leave `NEXT_PUBLIC_AGENT_URL` empty and `/agent/...` works as it always has.
That suits local work and previews. To try the split locally, set
`http://agent.localhost:3000`, which needs no hosts-file edit. A bad value is
ignored rather than thrown, because the proxy sits in front of every request.

---

## 8. The journey of a result

```
  polling unit
      │  agent reads Form EC8A, types the figures, photographs the sheet
      ▼
  the return         app/agent · WhatsApp · a phoned-in entry · a bulk upload
      │  ⓪ is this unit assigned to this agent, now?     lib/assignments.js
      │  ① does the return add up on its own?           lib/results.js
      │  ② does the sheet add up against itself?        lib/sheet-vision.js
      │  ③ do the typed figures match the photograph?   lib/sheet-match.js
      │  ④ does the return look possible at all?        lib/anomalies.js
      ▼
  the record         Postgres: one row per booth, per position, per election
      │  sealed: incident text, agent contacts, sheet keys      lib/crypto.js
      │  photographs' bytes → the second database      lib/second-database.js
      │  also sent, always, signed:                             lib/databank.js
      ▼
  the lights         items opened, a light per unit, rolled up   lib/lights.js
      │  a second person checks it; a verifier may correct it
      ▼
  the rooms          ten desks · /room · the wall · the stage · the cards
      │
      ▼
  held against       INEC's own sheets (IReV) and the announcement
                                                       lib/verification.js
```

### ⓪ The unit is assigned, not typed

An agent files for the units assigned to them **now**, and no other. A
reassignment refuses the filing from the old holder. Assignments start from the
party's list, imported with a preview. The Super Admin can change any of them
with a reason, and a later copy of the list never quietly changes them back.
Nothing is overwritten: a change ends one row and starts another, so the table
answers "who held this unit at 4pm?" as readily as "who holds it now?".

### ① The return adds up

The browser and the server both import [lib/results.js](lib/results.js), so
there is exactly one definition of a valid return. The copy in the browser
catches a mistyped figure while the sheet is still in the agent's hand, and the
copy in the action is the one that counts. They cannot drift, because they are
the same function.

### ③ The two halves of one claim

The sheet reader once checked the photograph only against itself, and the bot
then filed whatever the agent typed. An agent could photograph 90 and type 190,
and every check passed. Now a disagreement blocks the filing, hard. That is
defensible only because a reading may block only when it has earned the
standing to ([lib/sheet-match.js](lib/sheet-match.js)):

- It read the sheet at all. No reading is not a mismatch, so the filing
  proceeds, marked as uncorroborated.
- It is self-consistent. A reading that contradicts itself contradicts nobody
  else.
- The field was actually read. A party the reader could not make out is
  compared to nothing, never to zero.

### One night is several counts

A voter is handed more than one ballot, and each is declared separately. So
every return carries its position, the results table holds one row per position
per booth, and every screen reads one position at a time. That is what makes
"62% counted" mean something ([lib/races.js](lib/races.js)). The six positions
are Presidential, Governorship, Senate, Representatives, House of Assembly and
Local government.

Each contest is planned from **its own** elections. A senate or governorship
seat is never modelled from the presidential vote. Seat histories since 1999
come from `npm run build:seats` into `lib/data/seat-history.js`.

### Projects, not resets

The presidential runs in February and the governorship in March, and the second
must start empty without the first ceasing to exist. Every row carries the id
of its election, and switching project changes what you are looking at
([lib/elections.js](lib/elections.js)). To take a rehearsal's test traffic off
a live project, use `npm run project:clear`, which counts and changes nothing
without `--commit`.

### What is encrypted

Not everything. A column you must search, sort or aggregate on cannot be
encrypted, and a product that encrypts vote totals cannot draw a map
([lib/crypto.js](lib/crypto.js)).

| Sealed | In the clear |
|---|---|
| Incident narratives (they name people and places) | Vote counts |
| Agent contact details | Coverage |
| Result-sheet object keys | Timestamps, unit codes |

It uses AES-256-GCM, not CBC: GCM authenticates as well as encrypts, so a
tampered row fails to decrypt instead of quietly returning different
plaintext. The format is `v1.<iv>.<tag>.<ciphertext>`. Re-key with
`scripts/rekey.mjs`. **`ENCRYPTION_KEY` can never change once data exists.**

---

## 9. Integrity, verification and evidence

This is the product, not a feature. Anybody can show an election result. What
a parallel count is *for* is catching the returns that cannot be true in the
hour they arrive, rather than at a tribunal eighteen months later.

### Screening each return — [lib/anomalies.js](lib/anomalies.js)

Every rule is arithmetic or established statistics, never opinion.

| Class | What it means | Example |
|---|---|---|
| **Impossible** | Breaks arithmetic. No innocent explanation | Accredited exceeds the register |
| **Implausible** | Possible on paper, vanishingly rare | 95%+ turnout at a booth |
| **Outlier** | Legal, unusual for where it is | Turnout 3σ from its own state |
| **Pattern** | The digits' shape is wrong across many returns | Last-digit chi-squared, p < 0.001 |

The pattern test reports across a batch and never accuses a single booth.
Genuine counts spread their last digit evenly, while invented figures cluster
on round numbers.

### Three records, held together — [lib/verification.js](lib/verification.js)

| Record | What it is |
|---|---|
| **Our agents** | What the person we sent wrote down at the booth |
| **INEC's sheets** | What the commission photographed and published on IReV, read into figures |
| **Announced** | What the commission then declared |

The verification screen asks one question of every place: **do they say the
same thing?** If they agree, the place is green. If any two disagree, it is
red. Everything else on the screen is evidence for that one answer.

Two rules keep the colour honest:

- **Like for like, or not at all.** A pair is judged only where both sides
  describe exactly the same polling units. "Not enough to compare yet" is a
  real answer with its own colour.
- **Late, missing or empty sheets are not irregularities.** Counted as
  irregularities, they once made a headline of 125,963 and painted every state
  one colour. They have their own strip, map layer and panel now.

Findings come in families named in a situation room's own words: *signs of
rigging* (more votes than voters, a whole register turning out, two counts
naming different winners), *signs of fraud* (the paper itself is wrong:
photographed elsewhere or on another day, replaced, carrying another unit's
code) and *figures that differ*. Each opens onto a sheet, and a person decides.

### What a picture says about itself — [lib/picture.js](lib/picture.js)

A camera writes a note inside every picture: when, with what, and sometimes
where. This reads those notes from JPEG, PNG and PDF, including photographs
embedded in a scanned PDF, with no third-party library. A sheet whose own file
says it was taken forty kilometres away, or the day before the poll, is worth
a look. The note can be rewritten, so it is a claim, not proof. Its absence is
not suspicious, because most messaging apps strip it. The admin screen is
`/admin/picture`.

### Evidence packs

The legal desk builds packs a tribunal will ask for (`evidence:pack`,
`/api/room/pack/[id]`). Every act in the room is written to the audit log with
who did it and when.

---

## 10. Reading the sheet

Almost nothing that matters on an EC8A is printed. The figures are written by
hand by a presiding officer at the end of a long day, which is the whole reason
the sheet is photographed.

**Nothing downstream knows which reader ran:**

| Reader | What it is | How it does |
|---|---|---|
| `claude` | [lib/sheet-claude.js](lib/sheet-claude.js): a model asked for figures against a fixed schema | Reads handwriting. This is the reason the file exists |
| `google` | Google Vision | Better than the built-in reader on printed forms, no better on handwriting |
| `local` | Tesseract, in-process, with no account and no photograph leaving the building | On a real INEC form it recovered not one vote figure. The only number it found was the year in the title |
| `off` | — | The WhatsApp bot goes back to asking its questions |

The keys decide the order: Anthropic, then Google, then the built-in reader.
`SHEET_READER` overrides it. The model reader returns figures, not text, so a
sheet printed in a different order reads the same.

**No reader files anything.** Optical recognition confuses 3 and 8, 1 and 7,
and 0 and 6 on a creased form under a torch. Nothing reaches the count until
the agent holding the sheet has read the numbers back and confirmed them. The
reading turns eleven chances to mistype into one chance to disagree. It also
keeps the photograph, the reading and the confirmed figures side by side, so
the difference can be audited.

The local reader is kept out of the bundle (`serverExternalPackages` in
[next.config.mjs](next.config.mjs)). Bundlers rewrite its worker and data
paths, so bundling it fails at the first photograph rather than at build.

---

## 11. The situation room

The largest part of the product, and where most recent work has gone. It has
ten desk screens under `/room/…`, the original all-in-one room at `/room`, a
video wall at `/wall/…` and a studio stage at `/room/stage`.

> **A note on the spec.** The ten desks were built on 11 October 2026 from a
> specification whose file was cut off part-way. Its sections 12 to 25 were
> inferred. Ask for the full specification before changing what those sections
> cover.

### 11.1 One room, mounted wherever it is needed

The original room ([app/room/screen.jsx](app/room/screen.jsx) over
[components/dash/SituationRoom.jsx](components/dash/SituationRoom.jsx), 3,407
lines) is the standard. A desk that needs the room's dashboards is given the
real ones, narrowed to its ground and its tabs:

- A **state observer's** home is the room for their state alone: Command,
  Results, Voters, Turnout, Situation, Timeline, Booth and Verification, on
  that state's map of local governments.
- The Director, zone leads, verifiers, field operations, legal and broadcast
  each have a **"Situation room"** tab (`/room/<desk>/monitor`) holding the
  tabs that concern them.
- **Analytics goes to no desk.** The technical desk gets no copy at all.

The original room keeps three heads: the Election Monitor, Analytics and
Planning (with Ask Poll360). Its views are local state, not routes, so
`HASH_LAYERS` is a routing table maintained by hand, kept honest by a test
([§19](#19-tests)).

### 11.2 How a desk is drawn

Every desk shares one layout ([components/room/](components/room/)): a bar
across the top with the desk, its tabs and a navy **wall clock** in West Africa
Time (with reminders and alarms), then four headline figures, then one large
dark map with a column beside it.

**Each tab is its own dashboard**, with its own four figures, its own question
asked of the map and its own panels.

**The map is an instrument** ([components/room/LiveMap.jsx](components/room/LiveMap.jsx)):

- A card follows the pointer with every figure behind a place.
- Pressing a state opens its local governments, then a board of a local
  government's wards, then a ward's polling units.
- A control recolours the map at once by the light, how much is in, turnout,
  what is open, or the desk's own question.
- It zooms, pans and goes full screen, and a place flashes when its colour
  changes.

Desks fit a phone: no sideways scroll at any width. A line runs across the top
from the moment of a press until the page changes, so a press is always
acknowledged. A desk holding the whole country picks its state from one
searchable button.

### 11.3 The lights

[lib/lights.js](lib/lights.js) decides; [lib/room/store.js](lib/room/store.js)
keeps.

**A light is a count of open items, never a switch.** Nobody sets a light. A
unit is red because something red is open on it. It stops being red when
somebody who did not raise that thing resolves it.

| Light | Means |
|---|---|
| **Red** | Something serious is open |
| **Yellow** | Something needing a look is open |
| **Green** | At least one result is in, every result in is checked by a second person, and nothing is open. Green means *cleared*, not *complete* |
| **Grey** | No result and nothing open: "No returns yet". **Not a light** |

Each item has an owning desk (verify, field, observe) and a way it closes: by a
person, with a reason, or by an event, such as a second check or an SOS being
dealt with. Area items attach to a ward or above, never to one unit, because a
pattern in a batch accuses none of its results.

Lights are kept as items open and close, never recomputed on read. A sweep
raises overdue returns, hands unowned red items to the Director and lights
results that have none. It runs on every filing and on every open room screen,
no more than once a minute. Results already on file are brought into the lights
a batch a minute the first time a room screen opens on a project. The Super
Admin sets what turns a light red or yellow (`lights:settings`).

### 11.4 Assignments

Agents to polling units and coordinators to wards, many to many
([lib/assignments.js](lib/assignments.js), [lib/room/assign.js](lib/room/assign.js),
`/api/assignments/…`). The party's list is imported with a preview, then
committed. Changes by hand need a reason. Gaps (units with nobody) and history
are both answerable. Room staff are placed on ground separately
(`staff:assign`): a zone lead for the observers in their zone, a lead verifier
for verifiers.

### 11.5 BVAS

BVAS accredited is **the** accreditation figure at every level, always shown
with the coverage it is built from. A missing figure is never a zero.

### 11.6 Corrections, disputes, race calls

- A verifier **corrects** a figure, and a different verifier **second-checks**
  it.
- A result marked **disputed** is closed for good, or reopened, only by the
  Director or the Super Admin.
- A **race call** moves a contest to "leaning" or "decided". The Director or
  Super Admin clears it, never whoever wrote it, and **nothing is called under
  25% counted**.

### 11.7 The technical desk

`/room/tech` measures itself while you watch
([components/room/TechLive.jsx](components/room/TechLive.jsx),
[lib/room/tech-checks.js](lib/room/tech-checks.js)):

- every four seconds, a heartbeat of the database round trip
- database size, plus rows and bytes per table
- results per minute over the last hour
- when each state was last heard from
- queue depths, server memory and cache
- integrations and configuration findings
- a tile per service check, keeping a strip of its recent states

Its map is of **flow, not lights**, and it carries no vote figure.
`GET /api/room/telemetry` returns the same measurements as JSON.

### 11.8 The wall and the stage

- **`/wall/[wallId]`** is a screen on the wall, opened by an address the Super
  Admin makes for it, ending in a key of its own. It accepts no input.
- **`/room/stage`** is the one screen that is not a dashboard: a full-bleed
  16:9 picture for OBS, an encoder or a projector. It shows **only figures
  cleared for air** and items an editor has taken to air. Where nothing is
  cleared, it says so rather than falling back to the raw count.

### 11.9 Whose room it is

A campaign's room has a **principal**: the party and candidate it works for
([lib/principal.js](lib/principal.js)). Naming the principal lets every surface
say "us". It is configuration, not a constant, because who stands for which
party is a live political fact that the code should not assert.

**Current state:** `ROOM_LOCKED_TO = "atiku"`. Every room is held on Atiku
Abubakar whatever a browser picked before, and the candidate switch is hidden.
The other candidates in `ROOM_CHOICES` are still watched as the opposition, and
the PDP is always watched. Setting `ROOM_LOCKED_TO = null` brings the switch
back.

Command compares Tinubu, Atiku and Obi side by side on the three figures a
presidential win needs. Strongholds are drawn for each of them
(`public/geo/strongholds/`, with `tinubu/` and `obi/` subfolders).

---

## 12. The other screens

### The public site — `app/(site)/`

The home page with the live demonstration board (a 2023 replay), sign-up, the
pending screen and the offline page. Sign-in (`app/(auth)/login`) stands alone,
with no masthead or footer.

### The agents' app — `app/agent`

A home screen and three doors, because an agent does three things on three
clocks:

- **Updates** — the day's procedure: materials here, voting started, voting
  closed, counting begun.
- **Results** — once, late, off a sheet.
- **Situations** — what goes wrong. A threat, a snatched box, a card reader
  that will not read.

Each door shows where the agent is with it, so the home screen also answers
"have I done everything?". The vocabulary is plain data in
[lib/agent-day.js](lib/agent-day.js), pinned to Data Bank's by a test. **The SOS
is on the home screen** as well as on Situations, because somebody in danger
should not have to choose a door first. Ward and booth are searchable dropdowns
by name, fetched one state at a time.

### `/admin` — the super administrator

Four questions, in the order they are asked on the night: how much is in, is
any of it wrong, who is asking to be let in, and who did what. The rail holds
users, organisations, requests, coordinators, audit, sources, integrations,
health, API, settings, **INEC results** (`/admin/irev`) and **the picture
analyser** (`/admin/picture`). [lib/readiness.js](lib/readiness.js) checks the
deployment against itself every time the dashboard opens: demonstration
accounts left on, a missing site address, a placeholder sealing key.

### `/gap` — our count against the commission's

Entering declared figures and reading the divergence are on one page, because
they are the same job done minutes apart. Declared figures can also arrive
**without anybody pressing anything**: given the address of a shared
spreadsheet a collation desk is already typing into,
[lib/declared-feed.js](lib/declared-feed.js) reads it every few minutes through
the same parser the upload uses. Addresses on private networks are refused.

### `/whatsapp` — the WhatsApp desk

A human reads every conversation, every half-finished return, every photograph
and every number not yet matched to a real person. Tying a number to an account
(`whatsapp:claim`) decides what is counted, so it belongs to the administrator
alone.

### `/governors`

Who governs each state. This is public record, so every signed-in role may read
it. An account that can open the room is sent to the room's own tab instead.

### `/live/[id]` and `/live/p/[project]`

The public page every published update links back to: the whole update, where
and when it was true, what it rests on, and a link to every platform it went
out on. Someone handed a cropped screenshot can find the original. It serves
items that are on air only.

### `/field` and `/console`

`/field` belonged to the retired staff booth account. `/console` is where an
account with no job lands, and it says exactly that.

### The API — `app/api/`

34 routes. The groups:

| Group | Routes |
|---|---|
| Results | `export/results` (CSV), `declared/turn`, `media/[id]` |
| The room | `room/events`, `room/sheet`, `room/telemetry`, `room/pack/[id]`, `lights`, `lights/[areaCode]/items`, `items/[id]/resolve` |
| Assignments | `assignments` and eight sub-routes (bulk, move, end, gaps, history, import with preview and commit) |
| Ask Poll360 | `ask`, `ask/export`, `ask/rows` |
| IReV | `irev/turn`, `irev/verify`, `irev/faults`, `irev/sheet` |
| Graphics | `graphic/preview`, `graphic/post/[id]` |
| Agents | `agent/draft`, `agent/units` |
| Other | `health`, `lookup`, `me`, `whatsapp/webhook` |

The table of routes and who may use each is declared in
[lib/endpoints.js](lib/endpoints.js) rather than walked off disk, because a
serverless build does not ship its source tree. `tests/system.test.js` fails if
the two disagree. `/api/health` times a real query and answers 503 when the
database cannot be reached.

---

## 13. The broadcast desk

The desk sits on top of the count. The return, the agent who filed it, the
photographed sheet and the desk that verified it are all in the same database as
the card about to go out. That is why clearance here can be real rather than
ceremonial. The sub-desks live in
[components/dash/broadcast/](components/dash/broadcast/).

**It publishes itself** ([lib/publish.js](lib/publish.js)). Once a person who
did not write a post clears it and takes it to air, it goes to every connected
platform at once: X, Facebook, Instagram, Threads, Telegram and YouTube for
live. Nothing runs on a timer. A platform counts as **sent** only when it
answers with the id of what it published. A 200 with no id is a failure. A
timeout is reported as "did not answer", because the post may or may not exist.
A platform with no credentials is recorded as not connected, never as sent.

**Every card is stamped** ([lib/stamp.js](lib/stamp.js)) with three things it
can never be separated from: the place, pinned to the map; the minute, in
Lagos time; and the basis, meaning how many returns it rests on and that it is
our count. The stamp is frozen when the card is written. What goes out is
exactly what was cleared, and it says the minute it was true.

**Candidates have faces** ([lib/faces.js](lib/faces.js)). Presidential cards
carry the candidate's photograph from the first card of the night, and the
writer sees the finished card while writing it. Below the presidency, cards
never guess a face; they use the party mark.

**Corrections.** An update that went out wrong is corrected, not just taken
off air. The correction goes to an editor like any other update. When it airs,
the original is marked or withdrawn on the live page, so the record shows what
was said and what replaced it.

**Going live** ([lib/live-video.js](lib/live-video.js)). A web app cannot send
video, and the desk is never told it is broadcasting when it is not. What one
press does: create the live broadcast on each platform, hand the encoder an
address and key per platform, point it at the stage, and announce the programme
through the same clearance as every other post.

All cards use the Poll360 card look and the brand's colours only.

---

## 14. Ask Poll360 and Poll360 AI

There are two assistants, and they are built in opposite ways on purpose.

### Ask Poll360 — [lib/ask/](lib/ask/)

A question desk for the Analytics and Planning heads: questions in words,
answered from the record.

```
  question ─► model.js (Claude, ASK_MODEL)  ─┐
          └─► parse.js (fallback, no model) ─┴► a Plan ─► engine.js ─► facts
                                                              │
               write.js / model.js ◄── verify.js checks every figure ◄┘
```

- **Only the engine makes a figure.** The model understands the question,
  finds places and writes the answer. It never computes.
  [lib/ask/verify.js](lib/ask/verify.js) checks every figure it writes against
  what the engine returned before anybody reads it.
- **The account's ground is applied inside the engine,** not in the prompt. A
  question about Kano from an account holding Adamawa gets Adamawa, and a
  sentence saying why.
- **It degrades, never fails.** If the model is unconfigured, slow, refusing
  or failing, the question is answered by the parser and writer instead.
- **It shows its working:** the measures that carry the answer, how the places
  spread, and the findings the figures support. It draws a map at the level
  the question is about, or a 2019→2023 chart for change, and nothing for its
  own sake.
- **It answers seat and simulation questions** from each seat's own elections
  (`seat-record.js`, `seat-win.js`, `simulate.js`).
- **Downloads** (PDF, CSV, XML) print only an answer sealed for the same
  account, recompute every figure inside its ground, and never write a
  spreadsheet cell as a formula.
- **Limits:** forty questions per account per ten minutes, across every
  instance, with bodies capped before parsing.

### Poll360 AI — [lib/assistant.js](lib/assistant.js) · [lib/commands.js](lib/commands.js)

The room's voice assistant, which answers and drives the screen. **It is not a
language model.** Every answer is computed from the same modules the screens
draw from, and if it cannot find a figure, it says so. Driving is stricter than
answering, because a wrong drive throws the screen somewhere else mid-broadcast.
It acts only when confident and returns an intention, never an effect. The
microphone needs https, hence `npm run dev:secure`.

---

## 15. INEC's result portal (IReV)

[lib/irev/](lib/irev/) gathers any election INEC publishes into Data Bank's
**"INEC Result Datas"** account (schema `bank_inec_result_datas`). For each
election it collects every polling unit, the sheet published for it, and what
was read from that sheet.

- **Started from a screen.** `/admin/irev` has the buttons. `npm run irev`
  (`list`, `gather`, `follow`, `watch`, `read`, `status`) is the same engine
  for a machine left running. Both save nothing without `--commit`.
- **Done in short steps, so anything can drive it.** A nationwide read is
  8,809 wards and most of an hour. A read-through is a mark on the election
  ("begun at this moment"). Each `turn` does what fits in a few seconds, and
  whoever calls next (the open screen, the terminal, a health check) carries on
  from there.
- **Watching is one small question asked often:** has the portal's own count
  moved?
- **The 2023 presidential is gathered whole:** 176,846 polling units and
  167,443 sheets.
- **The real upload time** comes from each sheet's file name. The portal's
  "updated" time for 2023 is the day the files were moved in 2024.
- **Faults in the publishing** are defined once and counted by place: no sheet,
  two or more days late, replaced, listed with no file. `/api/irev/faults`
  serves them, with a spreadsheet of the units behind each.
- **Sheets are read** with `ANTHROPIC_API_KEY` (every sheet, paid per sheet) or
  `OCRSPACE_API_KEY` (clear sheets only, daily limit). They are fetched through
  `/api/irev/sheet`, so the site still loads no image from another host.

On an election night with nobody at a screen, run
`npm run irev -- watch --read --commit` on a machine.

---

## 16. The data model

Postgres on Neon. There are two layers, because the schema grew in two ways.

**Prisma** ([prisma/schema.prisma](prisma/schema.prisma), 9 migrations) defines
21 models:

| Model | What it holds |
|---|---|
| `Election` | A project. Everything else carries its id |
| `User` · `Session` · `AccessRequest` | Staff accounts, their sessions, requests to be let in |
| `Coordinator` · `CoordinatorSession` | Agents, and their sessions ([§5](#5-who-uses-it)) |
| `Result` | One row per booth, per position, per election |
| `Incident` | What went wrong, narrative sealed |
| `Media` | Photographs; object keys sealed; bytes possibly in the second database |
| `SheetRead` | What a reader made of a photograph, with its provenance |
| `Declared` | The commission's figures, one per place per race |
| `PollingUnit` | The registry, as discovered |
| `BroadcastItem` · `BroadcastDispatch` | Cards, straps and posts, and what each platform answered |
| `Contestant` | Who stands for each party, with their face |
| `Audit` | Who did what, from which address |
| `WaContact` · `WaMessage` · `WaSession` · `WaPosition` | The WhatsApp desk |
| `LedgerEntry` | **Unused.** Poll360 handles no money. Payments were removed on 11 October 2026 and must not come back. The `ledger` table is left in place, not dropped |

**Statements run by the app's own migration runner** ([lib/db.js](lib/db.js)
plus [lib/room/schema.js](lib/room/schema.js)) add the room's tables and
working tables:

`assignments` · `assignment_imports` · `room_items` · `room_events` ·
`room_notes` · `room_settings` · `unit_lights` · `unit_updates` ·
`corrections` · `contact_attempts` · `tech_incidents` · `blocked_addresses` ·
`evidence_packs` · `walls` · `declared_sources` · `submissions` ·
`dumpsite_outbox` · `rate_counters`

The room's statements are **additions only**: new tables, and new nullable
columns on old ones. Nothing changes what an existing row means.

**Production does not alter its own schema on boot.** `AUTO_MIGRATE` is on in
development and off in production unless `POLL360_AUTO_MIGRATE=1`. Apply schema
changes to the live database by hand, before the push ([§23](#23-deploying)).

**Where SQL lives.** Most of it is in [lib/db.js](lib/db.js) (3,990 lines,
every core accessor). [lib/sql.js](lib/sql.js) keeps SQLite's
`prepare(text).get(...)` shape over Postgres, which made the old engine change
a one-file rewrite. Newer stores keep their own SQL next to their logic:
`lib/room/store.js`, `lib/room/assign.js`, `lib/room/unit.js`,
`lib/assignments.js`, `lib/irev/vault.js`, `lib/second-database.js` and
`lib/shared-counter.js`.

---

## 17. The library

243 files in [lib/](lib/), grouped by purpose.

**The count**
`results.js` the arithmetic of a ballot box · `tally.js` adding vote arrays
safely · `coverage.js` · `races.js` · `units.js` · `booth.js` ·
`elections.js` · `election-scope.js` · `live-board.js` · `live-state.js` ·
`standing.js` · `scale.js`.

**Integrity and evidence**
`anomalies.js` · `verification.js` three records held together ·
`divergence.js` · `gap-report.js` · `picture.js` what a file says about itself
· `sheet-claude.js` · `sheet-vision.js` · `sheet-match.js` ·
`certification.js` · `crypto.js` · `image-bytes.js` · `shrink.js`.

**The situation room — `lib/room/`**
`access.js` who is asking, over what ground · `act.js` every act, with its rule
· `api.js` · `assign.js` · `assign-act.js` · `desk.js` · `hooks.js` the sweep ·
`inec.js` · `monitor.js` a desk's copy of the room · `page.js` · `places.js` ·
`schema.js` · `store.js` items and lights · `tech-checks.js` · `unit.js`.
Beside it: `lights.js` · `assignments.js` · `ground.js` · `principal.js` ·
`room-views.js` · `viewing.js`.

**Ask Poll360 — `lib/ask/`**
`engine.js` (2,495 lines, the only place a figure is made) · `model.js` ·
`parse.js` · `write.js` · `verify.js` · `ground.js` · `insight.js` ·
`outlook.js` · `research.js` · `visual.js` · `contests.js` · `seat-record.js`
· `seat-win.js` · `simulate.js` · `strength.js` · `files/` (PDF and tables) ·
and helpers.

**IReV — `lib/irev/`**
`client.js` · `reader.js` · `read.js` · `gather.js` · `vault.js` (1,260 lines,
Data Bank's account) · `faults.js` · `compare.js` · `verify.js` · `desk.js` ·
`shape.js` · `bank.js` · `ask.js`.

**Storage and wiring**
`db.js` · `sql.js` · `prisma.js` · `database-url.js` · `second-database.js` ·
`session.js` · `session-cache.js` · `session-cookie.js` ·
`coordinator-session.js` · `password.js` (scrypt) · `ratelimit.js` ·
`shared-counter.js` · `client-ip.js` · `security-headers.js` · `guard.js` ·
`roles.js` · `endpoints.js` · `system.js` · `readiness.js` · `environment.js` ·
`cache.js`.

**Intake and the hub**
`databank.js` · `databank-signature.js` · `databank-agents.js` · `circuit.js` ·
`hub-returns.js` · `intake.js` · `declared-feed.js` · `declared.js` ·
`whatsapp-bot.js` · `whatsapp-steps.js` · `phone.js`.

**The agents**
`agent-address.js` · `agents-app.js` · `agent-identity.js` · `agent-code.js` ·
`agent-code-vault.js` · `run-oauth.js` · `agent-day.js` · `agent-door.js` ·
`agent360.js` · `agent-election.js` · `coordinators.js` · `watch.js`.

**Broadcast**
`broadcast.js` · `publish.js` · `stamp.js` · `faces.js` · `live-video.js` ·
`post-build.js` · `post-figures.js` · `post-payload.js` · `graphic.jsx` ·
`cards.jsx`.

**The room's older surfaces**
`alarm.js` · `alerts.js` · `pulse.js` · `timeline.js` · `operations.js` ·
`reporting.js` · `reporting-board.js` · `unit-card.js` · `drill.js` · `find.js`
· `last-view.js` · `whiteboard.js` · `voice.js` · `assistant.js` ·
`commands.js`.

**The record and the analysis**
`history.js` every presidential election since 1999 · `record.js` ·
`election2023.js` · `offcycle.js` · `replay.js` · `behaviour.js` ·
`forecast.js` · `factors.js` · `spread.js` · `executive.js` · `campaign.js` ·
`strongholds.js` · `stronghold-map.js` · `seats.js` · `constituencies.js` ·
`governors.js` · `lga-control.js` · `territory.js` · `people.js` · `adamawa.js`.

**Geography and parties**
`zones.js` · `lga-names.js` · `geo.js` · `bbox.js` · `map-tuning.js` ·
`place.js` · `party-register.js` · `party-fill.js` · `party-pattern.js` ·
`members.js` · `data/` (register files, strongholds per candidate, seat
history, modelled units) · `generated/` (the Prisma client, generated, not
hand-edited).

**Presentation**
`content.js` · `site.js` · `csv.js` · `console-charts.js` · `when.js` ·
`boot-script.js` · `utils.js` · `fonts/`.

---

## 18. Components

192 files in [components/](components/).

| Directory | What is in it |
|---|---|
| `room/` | The desks: `RoomShell`, `DeskBar`, `Tabs`, `Overview`, `LiveMap`, `BigMap`, `Panels`, `UnitPanel`, `SheetViewer`, `Light`, `BvasBlock`, `TechLive`, `GoLive`, `Stage`, `CardPreview`, `NavPulse`, `StatePicker`, `PersonPicker`, `WallRefresh` and `admin/` |
| `dash/` | The original room and every older desk. The largest are `SituationRoom` (3,407 lines), `AskPoll360` (1,221), `WallClock`, the planning map and strongholds |
| `dash/broadcast/` | The broadcast sub-desks: live results, queue, publishing list, playout, social, ticker, breaking news, correction, desk clock and more |
| `live/` | The public live update page |
| `agent/` | The agents' app: code sign-in, unit picker, photo field, situation form, SOS panel, `day/` |
| `board/` | The instrument surface: live board with playback, nation map, standings, coverage meter, ticker |
| `home/` · `site/` · `auth/` · `access/` | The public site, sign-in and the territory picker |
| `ui/` | One button with six variants, sections, reveals, counters, the brand mark, `PoweredBy` |
| `pwa/` | Worker registration, update offer, install prompt, offline |

There is no CSS-in-JS, no component library and no chart library. Maps and
charts are SVG and CSS. The design system is [app/globals.css](app/globals.css):
colour ramps in OKLCH, with a semantic token layer that lets a section invert
with one class.

**The dashboard look** is a white rail, a pure white page, a navy panel and
sentence case on every dashboard, in the brand's own colours only. Never the
black-sidebar style.

---

## 19. Tests

```bash
npm test          # node --test tests/*.test.js — 1,443 tests, 340 suites, 94 files, ~70s
```

The tests use Node's own runner, so there is no test dependency to install,
keep current or audit. That matters for software that has to build on somebody
else's machine on the morning of an election.

Most tests cover the arithmetic. A handful are a different kind, and each
exists because a specific bug shipped and made no noise:

- **`call-sites.test.js`** reads the source to check that every method called
  on the product's own stores exists. `alerts.reduce is not a function` once
  took the situations console down. A call to `coordinators.seen(...)` would
  have thrown on the first agent sign-in on polling morning.
- **`room-hashes.test.js`** keeps the room's hand-kept routing table honest. A
  duplicated `"#overview"` key had silently sent the sidebar's Overview link
  to the analytics dashboard.
- **`snapshot-width.test.js`** pins the vote-array arithmetic. An overrun made
  every total `NaN`, and a bar of width `NaN%` falls back to full width. **The
  failure did not look like an error. It looked like every party had won.**
- **`databank-contract.test.js`** checks that the keys sent to the hub are the
  keys it reads. A name once went under `name` where Data Bank reads
  `fullName`, and the item was sealed into the evidence chain with a null
  where the person should be.
- **`agent-databank-vocabulary.test.js`** keeps situation categories and stages
  pinned to Data Bank's, so a new button never arrives as "Other" at no stage.
- **`system.test.js`** fails if a capability has no plain-words label, or if
  `lib/endpoints.js` and `app/api` disagree.
- **`room-intake-wiring.test.js`**, **`room-lights.test.js`**,
  **`room-ground.test.js`** and **`room-assignments.test.js`** cover the
  room's spine: what opens an item, what colour it makes, who sees which
  ground, and that a reassigned unit refuses its old agent.
- **`run-oauth.test.js`** and **`run-oauth-exchange.test.js`** cover the RUN
  door end to end, with a scripted RUN.

The pattern across all of them: a hand-maintained list is only worth having if
it cannot go stale without the build going red.

---

## 20. Scripts

```bash
# Build data
npm run build:map              # the national map payload
npm run build:constituencies   # 109 senatorial districts, 360 federal constituencies
npm run build:strongholds      # roll strongholds down to every polling unit
npm run build:parties          # every party in every LGA and ward (after build:strongholds)
npm run build:seats            # senate and governorship elections since 1999; --write to save
npm run build:icons            # installed-app icons
npm run units:import           # INEC's wards and units, one file per state

# The database
npm run db:indexes             # build indexes without locks, BEFORE a deploy; --check first
npm run room:sql               # the room's tables as SQL; -- --apply to apply
npm run bytes:move             # photographs to the second database; --commit
npm run project:clear          # take rehearsal traffic off a project; --commit

# Data Bank and INEC
npm run databank:replay        # resend what a bad night stopped from landing
npm run agents:move            # agents onto Data Bank's list, codes issued; --commit
npm run irev                   # IReV from a terminal: list|gather|follow|watch|read|status

# Accounts and demos
npm run account:create         # the first account
npm run seed:election          # a night of the 2023 presidential
npm run seed:adamawa           # one state, four campaigns; dry run without --commit
npm run seed:demo              # coordinator watch and situation stream
npm run demo:retire            # disable the demonstration accounts
npm run verify:board           # check every board names the party that actually won
```

Several scripts **refuse to write rather than write something wrong**:

- The constituency builder refuses unless every local government lands in
  exactly one senatorial district.
- The unit importer refuses if the totals drift from 774 / 8,809 / 176,846.
- The party model refuses if it disagrees with the strongholds model about a
  place.

Every script that changes data is a dry run without `--commit`.

**Check before trusting a "clean" database.** `seed:demo --clear` was broken
for a while, so fake rows built up on a live database. Look before assuming.

**One file per state.** 176,846 polling units come to about 87 MB as published.
Instead the form fetches one state (about 100 KB) at a time. The map works the
same way: `/geo/lga/`, `/geo/units/` and `/geo/strongholds/` hold 37 files
each.

**Operable features get a button first.** Anything a person runs (gathering
IReV, clearing a project, issuing desks) is started from a Poll360 screen.
Scripts are for unattended runs.

---

## 21. Configuration

Everything is in [.env.example](.env.example), with the reasoning beside it.
The short version:

**Required**

| | |
|---|---|
| `DATABASE_URL` | The Neon **pooled** connection string (`-pooler` in the host) |
| `ENCRYPTION_KEY` | 32 random bytes, base64. **Never changes once data exists** |
| `NEXT_PUBLIC_SITE_URL` | The canonical origin, for metadata, sitemap, manifest and card links |

**Databases** — `DATABANK_DATABASE_URL` · `SECOND_DATABASE_URL` · `POLL360_AUTO_MIGRATE` ([§4](#the-three-databases))

**Data Bank** — `DATABANK_URL` · `DATABANK_API_KEY` · `DATABANK_SIGNING_SECRET` (set on **both** sides; the hub does not verify yet) · `DATABANK_AGENTS_KEY` (scopes `agents:register`, `agents:approve`, `agents:confirm`; without it no agent can sign in)

**Agents** — `NEXT_PUBLIC_AGENT_URL` · `AGENT360_URL` · `AGENT_DOOR_SECRET` · `RUN_CLIENT_ID` · `RUN_CLIENT_SECRET` · `RUN_REDIRECT_URI` (and optional RUN overrides)

**Reading sheets and questions** — `ANTHROPIC_API_KEY` · `SHEET_READER` (`claude` | `google` | `local` | `off`) · `SHEET_READER_MODEL` and `ASK_MODEL` (both default `claude-opus-5`) · `GOOGLE_VISION_API_KEY` · `OCRSPACE_API_KEY` · `IREV_API_URL` (pins the portal if it moves)

**Publishing** — `X_*` · `FACEBOOK_*` · `INSTAGRAM_*` · `THREADS_*` · `TELEGRAM_*` · `YOUTUBE_*` · `BROADCAST_RELAY_URL` · `BROADCAST_RELAY_SECRET`. A platform with no keys is shown as not connected.

**WhatsApp** — `WHATSAPP_VERIFY_TOKEN` · `WHATSAPP_APP_SECRET` (every delivery's signature is checked) · `WHATSAPP_TOKEN` · `WHATSAPP_PHONE_ID`

**Scale and safety** — `UPSTASH_REDIS_REST_URL` · `UPSTASH_REDIS_REST_TOKEN` (counts every instance must agree on) · `TRUSTED_PROXY_HOPS` (default 1) · `SESSION_CACHE_SECONDS` (5 in production)

**Optional** — `NEXT_PUBLIC_GOOGLE_MAPS_KEY` (a browser key; restrict it by referrer) · `COMMAND_FEED` · `SHEET_STORAGE_URL` · `SMS_API_KEY` · `ADMIN_*` (first account)

The room's own map is drawn from files this repository ships. It works on a
venue's wifi with the uplink down, so no map key is ever required.

---

## 22. Running locally

```bash
npm install
npm run dev              # http://localhost:3000 — local uses Data Bank's database
npm run dev:secure       # https, so the microphone works from a phone on the network
npm test
npm run lint
npm run build
```

Node 22.5 or later is required.

> **This is Next.js 16, not the one you know.** `middleware.js` is now
> `proxy.js`, and other APIs have moved. Read the guide in
> `node_modules/next/dist/docs/` before writing framework code. Do not work
> from memory ([AGENTS.md](AGENTS.md)). `next dev` rewrites `AGENTS.md`;
> commit it as it is.

**Another session may be editing the same files.** Before a large edit, check
for running peers and file modification times. Never overwrite a whole file
another session is working in.

---

## 23. Deploying

Hosting is on Vercel, region `lhr1` ([vercel.json](vercel.json)). Pushing
`main` updates **poll-360.vercel.app**. Other branches get throwaway previews.

**The order that matters:**

1. **Apply schema to the live database first.** Production runs on
   `DATABASE_URL`, not on the database local development uses, and it does not
   migrate itself. Run `npm run db:indexes -- --check`, then `npm run db:indexes`
   (concurrent, no lock). Then run `npm run room:sql > room.sql`, read the file,
   and apply it with `npm run room:sql -- --apply`. Both are additions only and
   safe to repeat.
2. **Push to `main`.**
3. **Open Administration → System health.** Two cards are the whole check:
   *Fit to run a real election* and *What is protecting this deployment*.
4. **Before the night,** take rehearsal traffic off the project with
   `npm run project:clear`. Then, in the Super Admin's **Situation room
   console**, issue the desks, place each person on their ground, import the
   party's list and set the deadlines the lights use.

**Build details worth knowing:**

- The server action body limit is raised to 4 MB. A photograph of a creased
  form taken in the dark is comfortably over the default 1 MB, and at the
  default the framework refuses it before any code runs, with nothing in the
  log. The actions still check size and leading bytes themselves.
- Each build gets an identity (the commit on Vercel), and the service worker
  caches under it. A hand-written version string once meant a deploy could
  never reach a device that had visited before.

Full notes, including the agents' domain and social publishing setup, are in
[DEPLOY.md](DEPLOY.md).

---

## 24. The other documents

| File | What it is | State |
|---|---|---|
| **PROJECT.md** | This file: the whole project | Current |
| [DEPLOY.md](DEPLOY.md) | Environment, deployment, IReV, the room's tables, social publishing | Current, except its "The database" section, which says the schema creates itself. That is true in development only ([§16](#16-the-data-model)) |
| [SECURITY.md](SECURITY.md) | What protects this product, and what it deliberately does not do | Current |
| [SCALE.md](SCALE.md) | What this can carry, and where the ceiling is | Current to September; the room's tables are not covered |
| [HOW-IT-WORKS.md](HOW-IT-WORKS.md) | The idea, for a reader who wants the background | Accurate on principles |
| [PRESENTATION.md](PRESENTATION.md) · [ABOUT-POLL360.md](ABOUT-POLL360.md) | The pitch and the product story | Accurate on principles; predate the ten desks |
| [README.md](README.md) | The front door | **Stale.** Says the application tier is "not yet written" |
| [STRUCTURE.md](STRUCTURE.md) | File-by-file shape with `[built]` / `[next]` markers | **Stale.** Much marked `[next]` is built |
| [AGENTS.md](AGENTS.md) / [CLAUDE.md](CLAUDE.md) | Instructions for coding agents, rewritten by `next dev` | Current |

---

## 25. House style

**Comments carry arguments, not descriptions.** A file header says why the
module is shaped the way it is, what was tried before, and what will be
proposed again and should not be. Many of them name the bug that caused the
file to exist. This is the most distinctive thing about the codebase, and it is
worth preserving.

**Plain language in anything a person reads on screen.** Identifiers stay in
code, and screens render sentences. `results:verify` is a good key and a
terrible sentence. The people reading the roles screen are deciding whether to
hand somebody a desk an hour before polls close.

**One definition, shared.** The validator on every keystroke is the same
function as the one in the action. The arithmetic behind a screen lives in a
module a test can reach without rendering anything.

**Consolidate, don't proliferate.** Two screens doing one job is a defect.
Merge and redirect rather than add a third.

**A hand-kept list must fail the build when it drifts.** See [§19](#19-tests).

**Failures should be loud.** GCM over CBC, refusing to write rather than
writing something wrong, blocking a filing the photograph contradicts, a
platform that did not answer reported as exactly that.

**Never claim what is not there.** `lib/site.js` carries no invented customers,
uptime figures or case studies. A product whose whole pitch is "we do not
publish numbers we cannot stand behind" cannot open with numbers it cannot
stand behind.

**Commit messages say what changed for the people using it**, in a sentence,
like "The desks fit a phone, a press is acknowledged at once, and the lights
keep themselves".

---

## 26. Things to watch

**The live site and local work use different databases.** Production is on
`DATABASE_URL`, and local development is on `DATABANK_DATABASE_URL`. A table
that exists locally may not exist live. Apply schema before pushing `main`.

**The room is locked to one candidate.** `ROOM_LOCKED_TO = "atiku"` in
[lib/principal.js](lib/principal.js). It is easy to forget, and every room
reads it.

**The room's spec was cut off.** Sections 12 to 25 of the desks' specification
were inferred ([§11](#11-the-situation-room)).

**Two polling unit totals are still in the codebase.** INEC's current list,
enforced by the importer and gathered from IReV, is **176,846**. About two
dozen files, including `lib/site.js`, the home page and the strongholds data,
still say **176,623**, the 2023-era register figure. Both appear in
user-facing text, and nothing reconciles them.

**Session logic is duplicated on purpose.** `lib/session.js` and
`lib/coordinator-session.js` are twins and name each other. A fix made on one
side has to be made on the other. Only the parts with no table in them are
shared (`lib/session-cookie.js`).

**Revoking a session takes a few seconds.** The session answer is cached for
`SESSION_CACHE_SECONDS`. Signing out is immediate; disabling an account waits
out that window. Read [SCALE.md](SCALE.md) §5 before tightening it.

**The ground filter and its index must be spelled the same way.** `within()` in
`lib/territory.js` writes `substr(unit_code, 1, 5) IN (…)`, and
`results_by_lga` indexes that exact expression. Rewrite one without the other
and every room silently goes back to reading the whole table.

**`lib/db.js` is 3,990 lines** and `SituationRoom.jsx` is 3,407. Both are the
single points their halves of the product pass through, and both are hard to
hold in your head.

**The agent list is not local.** Agents cannot sign in when Data Bank is
unreachable, unless they use RUN. That is a hard dependency on polling morning.

**Data Bank does not verify signatures yet.** Poll360 signs every delivery, but
the secret must be set on both sides before it protects anything.

**Nothing runs IReV on the host by itself.** It moves forward while a dashboard
is open, or while `npm run irev -- watch` runs on a machine.

**Two agent surfaces exist.** `/field` is the retired staff booth account.
`app/agent` is where every agent actually works. They are different
populations, not two doors onto one screen.

**Poll360 handles no money.** Wallets, payments and the ledger were removed.
Do not add them back.

---

## 27. Recent history

| Date | Commit | What changed |
|---|---|---|
| 5 Nov 2026 | `5043b18` | The situation room runs for Atiku only, until further notice |
| 2 Nov 2026 | `e76385e` | Agents sign in with RUN, every screen shows it is loading at once, candidates have faces |
| 13 Oct 2026 | `17b26a3` | Desks fit a phone, presses are acknowledged, the lights' sweep runs on every filing |
| 12 Oct 2026 | `a411b2a` | The room's own dashboards mounted on every desk; the map goes down to polling units; a live technical desk |
| 11 Oct 2026 | `1c19e6b` | Every tab its own dashboard; the map becomes an instrument |
| 11 Oct 2026 | `aa2ecef` | Every desk drawn like the situation room; the technical desk measures |
| 11 Oct 2026 | `b799ff0` | Ten desks, traffic lights, BVAS, assignments; agent payments removed |
| Oct 2026 | `5c639e4` | INEC's result portal gathered into Data Bank; the verification screen; the picture analyser |
| Oct 2026 | `59c7e67` | Ask Poll360 shows its working and draws; broadcast corrections |
| Oct 2026 | `8bd293b` | Ask Poll360: questions in words, answered from the record |

For everything earlier, run `git log --oneline` (98 commits).

---

*Poll360 is not an electoral commission and publishes no official result.
Boundaries: [geoBoundaries](https://www.geoboundaries.org) (gbOpen), CC BY 4.0.
Register: INEC.*
