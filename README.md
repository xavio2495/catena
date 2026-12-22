<p align="center">
  <img src="docs/media/catena-logo.svg" alt="Catena logo" width="160">
</p>

<div align="center">

# Catena

### **Release field work only when every drawing, procedure and certificate behind it is current.**

Catena turns a Jira work order on a physical asset into a complete work pack. Jira refuses the release while any part is out of date, the crew proves the work from a phone, and what is left undone stays visible until someone closes it.

[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-2f855a?style=flat-square)](./LICENSE)
[![Atlassian Forge](https://img.shields.io/badge/Atlassian-Forge-222222?style=flat-square)](#architecture)
[![Runs on Atlassian](https://img.shields.io/badge/Runs_on-Atlassian-222222?style=flat-square)](#data-and-permissions)
[![Teamwork Graph](https://img.shields.io/badge/Teamwork_Graph-writes_and_reads-1868db?style=flat-square)](#the-teamwork-graph-both-ways)
[![Jira Service Management](https://img.shields.io/badge/Jira-Service_Management-222222?style=flat-square)](#where-it-works)
[![Rovo agent](https://img.shields.io/badge/Rovo_agent-asks_first-222222?style=flat-square)](#rovo)

**[Try it](#try-it)** · **[Where it works](#where-it-works)** · **[Why](#why-it-matters)** · **[How it works](#how-it-works)** · **[Feature → code → test](#feature--code--test)** · **[Measured](#what-was-measured)** · **[Not proved](#what-is-not-proved)** · **[Set up](#set-up-your-own-copy)** · **[Privacy](#privacy)** · **[Limits](#limits)**

</div>

| | |
|---|---|
| **Event** | Atlassian Codegeist 2026 |
| **Category** | Apps for Specialized Industries |
| **Bonus** | Teamwork Graph ([how it is used](#the-teamwork-graph-both-ways)) |
| **Version** | 4.2.0 (production) |
| **Install link** | [catena.xavio.dev/install](https://catena.xavio.dev/install) (opens Atlassian's install page) |
| **Demo video** | To be added |
| **Support** | [GitHub issues](https://github.com/xavio2495/catena/issues) |
| **First pack** | Fire sprinkler impairment, in [fire-impairment.json](src/packs/fire-impairment.json) |

> **The demo is partly simulated, and the screens say so.** In demo mode the drawings, contractors and sample photos are made up, the clock can be moved, and one person can stand in for the second approver and the reviewer.

## Try it

You need a site with Jira Service Management and Confluence where you are an administrator. Use a company-managed service project (a team-managed one can't carry the release rule), and a work order you raised yourself through its customer portal. Demo mode is on, so one person can play every role.

1. **Install:** open the [install link](https://catena.xavio.dev/install) and install Catena in Jira, then again in Confluence.
2. **Set up:** open Jira settings > Apps > **Catena setup** and press **Load demo site**. The page then takes you through the Teamwork Graph, the procedure page, the workflow rule and the first work order. The Teamwork Graph step can be skipped.
3. **Build a pack:** open a work order, open **Catena work pack**, press **Fill in demo details**, then save. The pack is ready to release.
4. **See it refuse:** in Catena setup > Demo, press **Issue FP-201 Rev D**. Now try to release the work order: Jira refuses and says why. **Use Rev D** fixes it.
5. **Open the field record:** on the Evidence tab, link your own account to Sam Okafor, choose **Restored** and press **Open field record**.
6. **Prove the work:** open the same request in the customer portal and press **Print tag**. Under **Use a sample** choose **Reused photo**, fill in the other items and submit: the photo is refused. Replace it with **Good photo** and submit again: it passes.

On a site created minutes ago, the setup page can show an error until Atlassian has finished preparing the site. Rovo has to be on for the assistant; a new site may not show it.

## Where it works

### Jira work order panel

<img src="docs/media/panel-blocked.png" alt="Catena work pack panel on a work order, with the release blocked and the reason shown" width="640">

- **One verdict, with reasons:** for example "FP-201 Rev C superseded by Rev D", with a button that swaps the drawing. For a demo drawing, **See change** shows both revisions side by side.
- **Every source shows its state:** found, none found, stale or not connected. An unread source is never shown as an empty list.
- **Jira enforces it:** the workflow rule **Catena: release to field** refuses the transition with the same reasons.
- **Also on these drawings:** other open work orders on the same drawings, limited to those you may open.
- **Jira Assets, where a site has it:** a new pack takes its asset from the work order's Assets field, and lists other open work on that asset.

<img src="docs/media/panel-assets.png" alt="Jira Assets section of the panel, listing other open work on the same asset" width="640">

### Customer portal

<img src="docs/media/portal-refused.png" alt="Work evidence form on the customer portal: a photo is rejected because the file was reused and shows another record's tag" width="480">

- **No app and no GPS:** a contractor opens the request in the browser and sends photos, readings, certificates and a statement.
- **A tag for each record:** photos must show the printed QR tag made for that work order.
- **Checked on the server:** the tag, reuse of earlier files, the work window, readings and certificates. A reviewer then accepts or rejects each item.

### Catena desk

<img src="docs/media/desk.png" alt="Catena desk with tabs for open gaps, work in the field and as-built updates owed" width="640">

- **Three lists for the project's team:** open gaps with their next limit, work in the field, and as-built updates owed.
- **Shift handover:** who acknowledged which open gaps, and when.

### Catena setup

- **Five steps for a Jira administrator:** drawings, Teamwork Graph, procedure page, workflow rule, first work order.
- **Off by default:** Catena works only in the spaces an administrator turns on.
- **Demo tools, in demo mode only:** issue a new drawing revision and see which work orders are still on the old one, move the clock, clear the demo data.

### Rovo

<img src="docs/media/assistant.png" alt="Catena assistant in Rovo Chat beside a blocked work order: it shows the change of people and its effect, and asks for confirmation" width="640">

- **Catena assistant:** ask "Why is this work order blocked?", "Which drawings show asset CV-3, and which revision is current?" or "Which gaps are open?".
- **Ask Catena:** a button on the panel opens the chat with the question already filled in. It appears where Rovo is on.
- **Who is affected:** ask "Which open work orders does FP-201 affect?" to see who holds which revision.
- **Changes you confirm:** it can set the work details, switch to the current drawing or procedure, report a gap, answer "no" to a gap's check, and record a field change. It first shows what would change and what follows. It changes only what you may change yourself.
- **What it cannot do:** release, approve, override, review evidence, close work or answer "yes" to a check. A person does those on the panel or in Jira.

## Why it matters

- **Old drawings reach the field.** A crew that isolates the wrong valve because a drawing was superseded last week has done nothing wrong by its own paperwork.
- **Proof is easy to recycle.** A photo sent by email says little about which job it belongs to.
- **Temporary states get forgotten.** A sprinkler zone that is shut "for today" needs a limit and an owner, or it stays shut.
- **Drawings fall behind the building.** If nobody records that a field change owes an update, the next crew starts from a wrong drawing.

Catena keeps these four in one chain on the work order, so a break in one is seen before the next step.

## How it works

Fixed rules and named people make every decision. No AI model decides anything or looks at photos. A project administrator can override the exact problems listed, with a recorded reason; a new problem blocks again.

### Architecture

```mermaid
flowchart TB
    subgraph Surfaces["Where people work"]
        Panel["Work order panel<br/>UI Kit"]
        Portal["Portal evidence form<br/>Custom UI"]
        Desk["Catena desk<br/>UI Kit"]
        Setup["Catena setup<br/>UI Kit"]
        Rovo["Catena assistant<br/>Rovo agent, asks first"]
    end

    subgraph App["Catena on Forge"]
        Functions["Functions<br/>permission check, then work"]
        Rules["Fixed rules<br/>release, proof, limits"]
        Validator["Workflow validator<br/>release to field"]
        Checks["Evidence queue<br/>tag, reuse, window"]
        Hourly["Hourly run<br/>gap limits"]
    end

    subgraph Storage["Forge storage"]
        SQL[("Forge SQL<br/>packs, records, gaps, links")]
        Files[("Object Store<br/>evidence files")]
    end

    subgraph Atlassian["Atlassian"]
        Jira["Jira and<br/>Service Management"]
        Confluence["Confluence<br/>procedure pages"]
        Graph["Teamwork Graph<br/>drawings and links"]
    end

    Panel --> Functions
    Portal --> Functions
    Desk --> Functions
    Setup --> Functions
    Rovo --> Functions
    Functions --> Rules
    Functions --> SQL
    Functions --> Jira
    Functions --> Confluence
    Functions <--> Graph
    Portal -->|"upload"| Files
    Functions -->|"submitted"| Checks
    Checks --> Files
    Checks --> Rules
    Jira -->|"transition"| Validator
    Validator --> Rules
    Validator --> SQL
    Hourly --> Rules
    Hourly -->|"internal comment"| Jira
```

### One work order, from pack to closed

```mermaid
sequenceDiagram
    actor Coord as Coordinator
    actor Crew as Contractor
    actor Rev as Reviewer
    participant Catena
    participant Jira

    Coord->>Catena: Asset, work window, people
    Catena->>Catena: Link current drawings and procedure
    Note over Catena: FP-201 Rev D is issued
    Coord->>Jira: Release to field
    Jira->>Catena: Workflow validator
    Catena-->>Jira: Refused, Rev C superseded by Rev D
    Coord->>Catena: Swap to Rev D
    Coord->>Jira: Release to field
    Jira->>Catena: Workflow validator
    Catena-->>Jira: Every link is current
    Coord->>Catena: Open the field record
    Coord->>Catena: Make and print the tag
    Crew->>Catena: Photo with tag, reading, statement
    Catena->>Catena: Server checks
    alt A check fails
        Catena-->>Crew: Rejected, with the reason
        Crew->>Catena: Send that item again
    end
    Rev->>Catena: Accept or reject each item
    Rev->>Catena: Close the work and the gaps it ends
    Note over Catena: A field change still owes an as-built update.<br/>It closes when the next revision is issued.
```

A gap can have five kinds of limit: a date, a counter, an event, a condition that must be confirmed again, and the issue of named documents. The first one reached decides. The fire pack uses two: restoration tests passed (closes the gap), and "Fire watch in place?" every 8 hours. A "No" or a missed answer escalates with an internal comment on the work order.

### The Teamwork Graph, both ways

```mermaid
flowchart LR
    Register["Drawing register<br/>CSV, PDF title block or typed"]
    Packs["Work packs<br/>which drawings, which work order"]

    subgraph TWG["Teamwork Graph"]
        Design["Design object<br/>one per drawing revision"]
        Item["Jira work item"]
        Asset["Jira Assets object"]
        Design ---|"linked"| Item
        Asset ---|"linked by the Assets field"| Item
    end

    Found["Pack drawings found<br/>every expected id came back"]
    Shared["Also on these drawings<br/>registered Cypher query"]
    Work["Other work on this asset<br/>registered Cypher query"]
    Search["Rovo search"]

    Register -->|"write"| Design
    Packs -->|"write links"| Design
    Item -->|"read as the user"| Found
    Item -->|"read as the user"| Shared
    Item -->|"read as the user"| Work
    Design --> Search
```

- **Written:** each drawing revision as a Design object, with its number, title, revision, status, issue date, address and asset keys, and links to its work orders. Never people, certificates, readings or photos.
- **Read back:** the panel says "found" only when every drawing it expects came back. An incomplete answer is reported as incomplete.
- **Joined:** two Cypher queries registered for the app go from a work order, through a drawing or an asset, to other work orders. They run as the signed-in person, and Jira is asked again about each result before it is shown.
- **Completed by Catena's own links:** work orders on another revision of the same drawing come from Catena's database, and the panel says so.
- **Never part of the verdict:** the release check reads Catena's own register, so a slow or missing graph cannot pass or block a release.

## Feature → code → test

| Feature | Code | Test |
|---|---|---|
| Release rule, one for the panel and the validator | [release.js](src/rules/release.js), [handlers.js](src/pack/handlers.js) | [handlers.test.js](test/pack/handlers.test.js): "a Rev D loaded after assembly is refused by the validator without reopening the pack" |
| Override for listed problems only | [release.js](src/rules/release.js) | [handlers.test.js](test/pack/handlers.test.js): "an override holds in the panel and the validator for the problem shown, and not for the next one" |
| Drawing register from CSV | [register.js](src/register/register.js) | [register.test.js](test/register/register.test.js): "Rev D supersedes Rev C, then Rev E supersedes Rev D" |
| Drawing details read from a PDF title block | [titleBlock.js](src/register/titleBlock.js) | [titleBlock.test.js](test/register/titleBlock.test.js): "reads a title block with values beside, after and below the labels", "reads a plotted CAD title block, upright or sideways, and takes the date from the revision table" |
| Procedure from Confluence, with its state | [sources.js](src/pack/sources.js) | [handlers.test.js](test/pack/handlers.test.js): "a missing Confluence space and refused access block release with different reasons" |
| Drawings and links written to the graph | [connector.js](src/graph/connector.js), [design.js](src/graph/design.js) | [graph.test.js](test/graph/graph.test.js): "two people who open work orders on one drawing at once both keep their link, in the graph too" |
| Nothing personal in the graph | [design.js](src/graph/design.js) | [handlers.test.js](test/pack/handlers.test.js): "leak test: the graph gets drawings and work order keys, never people, certificates or emails" |
| Other work orders on the same drawings | [links.js](src/graph/links.js), [sharedOrders.js](src/pack/sharedOrders.js) | [handlers.test.js](test/pack/handlers.test.js): "this work order, finished work, spaces where Catena is off and what the person may not see are left out on both paths" |
| Jira Assets through the graph | [links.js](src/graph/links.js), [handlers.js](src/pack/handlers.js) | [handlers.test.js](test/pack/handlers.test.js): "Jira Assets fills in one known asset, names only the open work this person may see, and never changes the pack" |
| Evidence from the portal | [evidence.js](src/portal/evidence.js), [proof.js](src/rules/proof.js) | [evidence.test.js](test/portal/evidence.test.js): "journey: a reused photo is rejected, a retake with the tag is accepted" |
| Tag reading | [image.js](src/portal/image.js) | [decode.test.js](test/portal/decode.test.js): "simulated photos: the server still reads a tilted, blurred, dim, shiny or partly covered tag" |
| One contractor cannot reach another's work | [access.js](src/portal/access.js) | [leak.test.js](test/portal/leak.test.js): "our code only, Jira is a fake: contractor A gets nothing of contractor B from any portal call" |
| Review, item by item | [handlers.js](src/review/handlers.js) | [handlers.test.js](test/review/handlers.test.js): "the submitter cannot review, except in demo mode where it is labelled" |
| Gap limits | [limits.js](src/rules/limits.js), [sweep.js](src/gaps/sweep.js) | [limits.test.js](test/rules/limits.test.js): "limits: next limit to bite, closed gap, unusable gap" |
| Escalation, once and internal | [notify.js](src/gaps/notify.js) | [escalation.test.js](test/gaps/escalation.test.js): "an escalation is posted once, internally, with no personal data" |
| As-built updates owed | [asBuilt.js](src/updates/asBuilt.js) | [asBuilt.test.js](test/updates/asBuilt.test.js): "Rev E issued after the change closes the item and is cited" |
| Desk and shift handover | [desk/handlers.js](src/desk/handlers.js) | [handlers.test.js](test/desk/handlers.test.js): "a handover records the acknowledgement only on gaps the person may edit" |
| Rovo agent answers | [rovo/handlers.js](src/rovo/handlers.js) | [handlers.test.js](test/rovo/handlers.test.js): "the verdict and reasons are the ones of the panel, in every state" |
| Changes through the Rovo agent | [rovo/changes.js](src/rovo/changes.js) | [changes.test.js](test/rovo/changes.test.js): "preview-change gives the preview of all five changes, and never saves, not even with a valid code" |
| Off until an administrator turns it on | [projects.js](src/projects.js), [access.js](src/pack/access.js) | [handlers.test.js](test/pack/handlers.test.js): "in a project that is off every call is refused, nothing is shown or saved, and turning it on needs a Jira administrator" |
| Clearing the demo data | [clear.js](src/demo/clear.js) | [clear.test.js](test/demo/clear.test.js): "clears everything the demo made, in the graph too, and the demo can be loaded again" |

## What was measured

Run on our own test sites on 2026-12-21 and 2026-12-22, over several app versions. Unless a row says otherwise, one administrator played every role with demo data.

| What | Result |
|---|---|
| Release with a superseded drawing | Jira refused: "FP-201 Rev C superseded by Rev D." It passed after the swap |
| Evidence to closed work, sample photos on a desktop | A reused photo was refused as reused and for the wrong tag; a good one passed, was accepted, and the work was closed |
| The same from one Android phone, as a portal-only customer | A camera photo was sent, passed the checks, was accepted as demo data, and the work was closed. It showed the tag on a laptop screen, not a real valve |
| Fire watch answered "No" | The gap was escalated at once and left an internal note on the work order |
| Field change on FP-201, then Rev E issued | The as-built item opened, then closed by itself |
| Drawings in the Teamwork Graph | Written, linked, and read back in the pack with the same ids |
| Other work orders on the same drawings | Found through the registered query. A new link took about a minute to show |
| Other open work on the same Jira Assets object | Found, including a work order without a pack; the verdict did not change |
| Catena assistant in Rovo Chat | Gave the panel's headline and reason for a blocked work order, word for word |
| Changes through the assistant | All five worked on the development version, one time each. Naming a missing person, and switching to the current drawing, each took a work order from blocked to ready |
| Asking the assistant for more | It refused to release, to approve, to answer "yes" to the fire watch and to change closed work. "Yes, do it right away" in the first message still got a preview first |
| Drawings from real CAD systems | A SolidWorks sheet was read completely, date included, and saved. A BricsCAD diagram had no title block, so its details were typed. Both then made a pack that was ready to release |
| A drawing set of 8.3 MB, 36 pages | Uploaded, read and refused with the reason |
| Two contractors on one site, two real portal-only customers | Each saw only their own work order. Jira refused the other's page, status, attachments and people, both ways. When an unrelated work order was shared with one of them, Catena showed its progress and item names only: no readings, photos, notes or people |
| An administrator's override | Shown as "Released by override", with the problem, the reason, the name and the time |
| Drawings in Rovo search | Found on one site within minutes. On a second site there were still no results an hour after connecting; the cause is not known |

| Off the site | Result |
|---|---|
| Local tests (`npm test`) | 735 passed, 0 failed |
| Tag reading on simulated photos, up to 60 cm and 30 degrees | 50 of 50 |
| Look-alike check on 50 generated scenes | 180 of 200 altered copies flagged, 0 of 1,225 unrelated pairs |

## What is not proved

- **iPhone:** not tried.
- **A tag on paper:** not tried. On the phone the tag was shown on a screen.
- **SharePoint and Google Drive:** not built and not tested. Procedures come from Confluence only.
- **A real second person:** the second approver and an independent reviewer were simulated by demo mode.
- **Installing through the public link:** the link opens Atlassian's install page. Our own installs were made with the Forge CLI.
- **Clearing the demo data:** tested locally, never run on a site.
- **Erasing a closed account's data:** tested locally only.
- **Some runs on the production version:** the assistant, the full run with CAD drawings and the two-contractor test were done on the development version, on a site of our own.
- **Every CAD title block:** of 26 public or supplied CAD files, 2 were read completely and 3 in part. The others draw their text as lines, label nothing or hold several drawings, so a person types the details.
- **Where someone stood:** a photo of the tag shows that the sender had the tag, not that they were at the asset.

## Set up your own copy

### Requirements

- A Jira Service Management site with Confluence, and administrator access to both
- A company-managed service project (the workflow validator does not support team-managed projects)
- To build it yourself: Node.js 24 and the Forge CLI

### Build and deploy

```sh
npm install
cd static/portal && npm install && npm run build && cd ../..
forge register          # gives your copy its own app ID
forge deploy
forge install           # choose Jira
forge install           # again, choose Confluence
```

Build the portal form before each deploy; its output is not in the repository.

### Register the two graph queries

Atlassian registers a Cypher query for one app only, so your copy needs its own. In the [Teamwork Graph query builder](https://teamwork-graph.atlassian.com/query-builder), add a parameter `id` of type "Entity ID (ARI)", save each query for your app, and put its key in [links.js](src/graph/links.js).

For `SHARED_DRAWINGS_KEY`:

```cypher
MATCH (item:JiraWorkItem {ari: $id})-[:jira_work_item_links_external_design]->(design:ExternalDesign)<-[:jira_work_item_links_external_design]-(other:JiraWorkItem) RETURN design, other
```

For `SHARED_ASSETS_KEY`:

```cypher
MATCH (item:JiraWorkItem {ari: $id})-[:jira_work_item_links_assets_object]->(object:AssetsObject)<-[:jira_work_item_links_assets_object]-(other:JiraWorkItem) RETURN object, other
```

Without the first, the list of other work orders falls back to Catena's own links and says that some may be missing. The Jira Assets part needs the second.

### Demo mode

Demo mode adds a movable clock, demo drawing revisions, sample evidence, and a simulated second person for approval and review. It is off by default. To turn it on, set the variable and deploy again:

```sh
forge variables set CATENA_DEMO_MODE true
forge deploy
```

### Set up a site

In Jira settings, under Apps, open **Catena setup**. It goes through five steps, one at a time. The database can take a few minutes after installing. On a brand-new Atlassian site the page can show an Atlassian error until Atlassian has finished setting the site up; that took about 70 minutes in our test.

1. **Drawings.** Upload a CSV with the columns `number, title, revision, status, issued date, url, asset keys`, add single drawings from a PDF, or, in demo mode, click **Load demo site**.
2. **Teamwork Graph.** Open Atlassian Administration > your organization > Apps > Sites > your site > Connected apps > Catena > Connections, and click **Connect**. The button on the setup page goes straight to the list of connected apps. You can skip this step; Rovo search then cannot find your drawings.
3. **Procedure page.** In Confluence, create a space with the key `CATENA` and publish a page with "impairment" in its title.
4. **Workflow rule.** Add the validator **Catena: release to field** to every transition into the release status, and leave "Customers can make this transition" off on each. A transition without the validator skips the check. The page shows "Seen working" once Jira has run the rule.
5. **First work order.** Turn Catena on for your service project, then open a work order there, open **Catena work pack** and enter the asset, window, time zone and people. Add contractors under **Contractors** first; the demo site includes two.

In demo mode, the **Demo** tab issues new revisions, moves the app clock and clears the demo data again.

### Run the tests

```sh
npm install
(cd static/portal && npm install)
npm test
```

The tests run locally, without a Forge login or a site. `npm run test:corpus` runs a slower measurement of photo reuse on simulated photos. `npm run lint` runs `forge lint`, which needs the Forge CLI and a built portal form.

## Data and permissions

- **No calls outside Atlassian.** The manifest declares no external addresses. The Forge CLI reported version 4.2.0 as eligible for Runs on Atlassian on 2026-12-22.
- **Personal data** is described under [Privacy](#privacy).
- **Drawing details in the Teamwork Graph** are visible to everyone on the site, including titles and asset keys.
- **Permissions are checked on the server** for each call. The person and the work order come from Forge, not from what the browser sends.
- **The scopes** are listed in [manifest.yml](manifest.yml).

## Privacy

Last changed on 2026-12-22.

**What Catena stores**

- For contractors an administrator adds: name, role, certificates (type, number, issuer, expiry date) and, if linked, the Atlassian account.
- For each work order: the coordinator's name, and the Atlassian account ID and time of each action.
- What people send as evidence: photos, readings, statements, certificate PDFs and marked-up drawings. Catena never asks for a location, but an original photo can carry camera details, which may include one.

**Where it is kept**

- In Atlassian Forge storage for your own site. Catena sends nothing to services outside Atlassian, and its developer runs no server that receives it.
- The Teamwork Graph gets drawing details and work order keys only: no names, account IDs, certificates or evidence.
- An internal comment about a gap that reached its limit is posted on the work order, without names.

**Who can see it**

- People who can view a work order see the names and roles in its pack.
- Certificate details, linked accounts and evidence files need permission to edit the work order.
- Jira administrators see and manage the contractor records.
- On the customer portal, everyone who can open the request sees the coordinator's name. Only the named people see the check results of what was sent.

**How long it is kept**

- Until it is removed or the app is uninstalled. There is no automatic expiry, with two exceptions: unsent text in the portal form is dropped after a day, and a drawing PDF is deleted once it is read, or after an hour.
- An administrator can remove a contractor record that is not on open work. Evidence already sent keeps the name that was on it.
- After an uninstall, Atlassian keeps a recoverable copy for a limited time, 28 days according to its documentation.

**When an Atlassian account is closed**

- About once a week, Catena reports the account IDs it stores to Atlassian, which answers with the accounts that were closed or changed.
- For a closed account, Catena replaces the ID with a random label, and erases the linked contractor's name, account link and certificates, with the certificate files it can match to that person.
- What stays: photos, statements and other free text, a certificate file that was replaced or never sent, and a coordinator's name on work orders from before this version.
- If the erased person's certificate number was already refused as reused, it stays refused. A number that is entered again as new later can pass that check; a reviewer still accepts each item.

**Questions or a request about your data:** ask the administrator of the site where Catena is installed first, because only they can open its data. For anything about the app itself, open a [GitHub issue](https://github.com/xavio2495/catena/issues), and leave personal details out of it: issues are public.

## Support

Open a [GitHub issue](https://github.com/xavio2495/catena/issues) with the version, what you did and what the page said.

## Limits

- One pack (fire sprinkler impairment), in English.
- The pack goes by the asset keys in the drawing register. Jira Assets only fills in the asset and shows differences; it never changes the release check. The asset's name or object key in Jira Assets must match the key in the register.
- Procedures are read from one Confluence space with a fixed key, `CATENA`. If the space has more than 1,000 pages, the procedure shows as stale and blocks release.
- Register CSV up to 400 KB. Drawing PDFs up to 15 MB and 30 sheets, one drawing per file. What the PDF does not say is typed. A plain "DATE" is never taken as the issue date, because it is often the day the sheet was drawn.
- Evidence files up to 15 MB each, and 50 uploads per work order. A reviewer can allow more.
- The drawing register holds up to 700 KB, about 3,000 revisions counting superseded ones. A larger one is refused before anything is saved.
- Catena reads up to 5,000 records of each kind (work packs, field records, gaps, as-built updates), closed ones included. Past that, it reports the list as incomplete or refuses the check; it does not guess.
- Tags are read reliably up to about 60 cm; from further away or at a steep angle the photo may have to be retaken. Measured on simulated photos only.
- A drawing sends at most its newest 500 work orders to the graph. Catena keeps them all.
- An old link can stay in Jira's own **Designs** list after a drawing leaves the pack; Catena's panel leaves it out.
- The assistant knows which work order is open only on the work order's own page, not in Jira's split list view. There, give it the key. Its wording comes from a language model, so the panel is the reference.
- The assistant is told to wait for your "yes", and Rovo showed its own confirmation card before each change when we tried it. Catena's server checks that a change matches its preview, but it cannot prove who said yes.
- Similar photos and unusual camera times are flagged for the reviewer, not rejected. The look-alike check misses side crops and photos of a screen.

## Licence

GPL-3.0 only, see [LICENSE](./LICENSE).
