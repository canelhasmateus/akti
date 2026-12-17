---
name: akti
description: Use to build Akti toward its target, one milestone per run. Triggers on "continue akti", "next milestone", "build milestone N", or a change to Akti's map, search, review, capture, storage or deploy. Its Target section is the reference for how the finished app behaves.
---

# Akti

Akti is growing from a random new-tab page into a private map of everything
in the reading log: items placed by meaning, tied by time, links and
hand-made connections, with search, comments and spaced review. The work
spans many sessions, so this skill fixes the milestone order, what each
milestone delivers, and which actions wait for a yes.

```text
use prelude                                   # ~/.agents/skills/pseudocode/PRELUDE.md

skill akti(milestone = next, sample_size = 500, aws_read = akti-deploy, aws_write = akti-deploy)
    -> summary ! {read, run, write, commit, send, ask, delegate}
ensures summary gives the result of typecheck, unit_tests and production_build
ensures every line of m.delivers is in summary as shown, not shown or unchecked
ensures limni_after = limni_before, and summary shows both
ensures every send in summary names the yes that approved it

input roadmap      = docs/roadmap.md          # milestones as a checklist, then Decided, Rejected, Open
input log          = ../gnosis/limni/vault/articles.tsv         # read only
input tree         = git status --short, git log -5
input limni_before = git -C ../gnosis/limni status --short

if roadmap is missing: effect write roadmap from milestones, none done
require tree is clean else ask(user, "uncommitted changes in akti: build on them, or stop?")
m = milestone if milestone is not next else first x in milestones where roadmap(x) is not done
require m exists else stop("every milestone is done; see Later in docs/roadmap.md")
require every n in m.needs is done else stop("blocked by " + undone(m.needs))
for q in m.asks:                              # facts only the user has
    require q is settled else ask(user, q)

verdict = changes(none)
while verdict is changes:                     # prelude: 3 rounds without progress, then ask
    build(m, verdict.notes)
    results = check(m)
    emit results
    verdict = ask(user, "accept " + m.name + "? yes, stop, or what to change")    # no default: waits

match verdict:
    case accept:
        effect write roadmap: m done, today; this run's decisions under Decided or Rejected
        if ask(user, "commit " + m.name + " as '" + message(m) + "'?") is yes:
            effect commit                     # one commit per milestone
        else:
            report(milestone = m.name, state = "accepted, not committed")
    case stop:
        report(milestone = m.name, state = "not accepted, left in the working tree")
    case changes(notes):                      # the loop ended after 3 rounds without progress
        report(milestone = m.name, open = notes)
limni_after = git -C ../gnosis/limni status --short
emit summary(m, verdict, results, reports, limni_before, limni_after)

define verdict = accept | stop | changes(notes)
define message(m)         "m<number> <name>: <what changed, one line>"
define approval           write and run inside akti: invoking the skill approves them.
                          install, commit and send: one ask each, as written here.
                          Nothing outside akti is written, except the caches tools keep
                          under ~/.cache and, through send_step, AWS.

define build(m, notes)
    plan = steps(m) + notes                   # files to touch, tests to add
    require no step in plan uses an option in rejected
        else ask(user, "<step> was rejected on <date>: reopen it?")
    emit plan
    deps = new_dependencies(plan)             # packages and tools not installed yet, each with its version
    if deps is not empty:
        approved = ask(user, "install these? " + deps)      # one question; a yes covers each listed dep, no other
        require approved = deps else stop("needs " + (deps - approved))
        for dep in deps: effect run install dep             # pnpm add, or the tool's own installer
    parts = split(plan)                       # steps grouped so that no two parts touch the same file
    if len(parts) > 1:
        join(for p in parts: subagent(builder, dispatch = build_part, params = {part: p}))
    else:
        build_part(parts[0])

skill build_part(part) -> diff ! {read, write, run}        # run: tests and builds; no install, no commit
profile builder = {role: implementation, isolation: shared, mode: wait, effects: {read, write, run}}

define check(m) -> results
    for c in [typecheck, unit_tests, production_build]:
        while c fails: fix the cause, not the test
        results += (c, pass or fail)
    for d in m.delivers:
        match d is covered by a passing test or by a screen in m.screens:
            case true:     results += (d, "shown")
            case false:    report(delivers = d, state = "not shown")
            case unknown:  report(delivers = d, state = "unchecked")
    for s in m.screens:
        emit screenshot(s)                    # headless Chrome on the local build
    return results
define typecheck          pnpm check
define unit_tests         pnpm test
define production_build   pnpm build

define send_step(action, target)              # the only way this skill sends; git push is never an action
    require aws_write is not none else stop("needs an AWS profile that can write")
    ask(user, action + " to " + target + " with profile " + aws_write + "?")      # one yes per send
    r = effect send action
    match r:
        case done:          report(send = action, yes = the answer to the ask above)
        case failed(why):   report(send = action, reason = why)
        case unknown:       report(send = action, reason = "outcome unknown; check before retrying")
define outcome = done | failed(why)
define read_aws(call)     a list, get or head call with profile aws_read; every other AWS call is a send_step

define milestones         # a delivers name without a sentence is the define of that name under Target
    1 toolchain     needs none
        delivers    Svelte 5, Vite 8, pnpm through corepack, vitest; the current page builds and renders
        screens     current page
    2 import        needs 1
        delivers    items, status, history and time connections as Parquet, built by DuckDB from log
    3 fetch         needs 2
        delivers    ingest over sample_items, without vectors
    4 embed         needs 3
        delivers    vectors, semantic connections, positions and regions over sample_items, with the
                    model the user picks: the plan's first step emits neighbour lists for 3 candidate
                    models on 300 items and asks which
    5 map           needs 4
        delivers    map
        screens     map far, map near
    6 find          needs 5
        delivers    search, focus
        screens     results, focus
    7 events        needs 6
        delivers    local, comment, connect, dismiss, set_status; infrastructure template written, not applied
        screens     item with a comment
    8 review        needs 7
        delivers    review, triage, new_tab
        screens     new tab, review card
    9 extension     needs 7, 8
        delivers    capture; new_tab served by the extension
        screens     chooser
        asks        which kinds the chooser offers
    10 full run     needs 4, 9
        delivers    ingest over every item: each is fetched, failed with a reason, or pending with a retry time
    11 deploy       needs 10
        delivers    store, access; state read through read_aws; each apply and upload through send_step
        asks        an AWS profile that can write; a Google OAuth client id
    later           limni notes as items; a Lambda that ingests one capture; retiring the hotkey scripts in ormos

define ingest(items)                          # resumable: a step skips what .cache/ already holds;
                                              # .cache/ and .data/ are in .gitignore
    for i in items:
        page = fetch(i.url)                   # once per url
        if page is dead: page = wayback(i.url)
        match kind_of(i.url):
            case youtube_video:  text = transcript(i)       # yt-dlp, paced; on 429 mark i pending and go on
            case pdf:            text = pdftotext(page)
            case html:           text = main_text(page); links = outbound(page)
            case other:          text = words of the url    # channels, feeds, pages still dead
        i.text      = text the extension captured, else text
        i.meta      = title, description, image
        i.published = first found of [page markup, url pattern, YouTube upload date, PDF metadata,
                                      earliest Wayback snapshot marked "at most"]
        i.vector    = mean(embed(c) for c in chunks(i.text))            # from milestone 4 on
    connections += link, semantic
    place(new items)                          # beside their nearest neighbours; a placed item never moves;
                                              # place(every item) only when the user asks for a re-layout
    effect write snapshot to .data/           # the files of store; the upload is milestone 11
define kind_of = youtube_video | pdf | html | other
define dead               no usable page came back: a network failure or a status of 400 or more
define sample_items       sample_size items picked with a fixed seed, half of them with a real timestamp
```

## Target

How the finished app behaves. Milestones deliver these defines by name.

```text
define item          one per distinct url in log or captured. A row without a scheme gets https://.
                     A row that is no url is reported and skipped.
define status        the latest kind of the item
define read          Done | Good | Premium | History | Wrote | Bad
define placeholder   a timestamp shared by more than 20 rows          # 13,197 of 17,328 rows on 2026-12-01
define connection = time | link | semantic | manual | came_from
    time             both saved within `window = 30 min`, neither a placeholder
    link             a's page has a hyperlink to b's url
    semantic         b is among a's `k = 8` nearest vectors
    manual           made by the user; no direction; optional note
    came_from        b was captured coming from a, once both are items
define event = capture | comment | edit_comment | connect | dismiss | set_status | grade | snooze

define store         private S3 bucket canelhas-akti, no database:
                     Parquet tables (items, history, connections, positions, regions), vectors,
                     a text pack read by range, an events file the API appends with If-Match.
                     DuckDB runs on this machine only. The page reads tables + events, so a
                     write shows at once; ingest folds events into the tables.
define access        Google sign-in, only mateus.canelhas@gmail.com. The API verifies it and sets
                     a session; pages, files and the API answer only to that session.
define local         before deploy: the same API handler as a local server, .data/ in place of
                     the bucket, no login

define new_tab       served by the extension; paints from its last copy, then refreshes
    shows            reviews due today, queue picks from different regions, a few random items; no tools
    click item       opens its url
    click -> icon    opens map focused on the item
define map           /map; zoom and pan; positions stable between visits
    far              regions with labels
    near             cards: title, domain, image, status
    lines            only for the focused item
define focus(item)   the item in the centre; its connections grouped by type, at most 8 per type;
                     a control adds the second hop; shows comments;
                     actions: comment, connect, dismiss, set_status
define search(q)     one box. Keyword hits on title, domain and comments first, then semantic
                     hits; filter by status; choosing a hit focuses it on the map.
define comment       Markdown, timestamped, many per item, editable
define connect(a, b) adds a manual connection
define dismiss(c)    hides a computed connection that is wrong
define set_status(item, kind)   adds a history row for the item; kind is one the chooser offers
define review        scheduled by ts-fsrs
    card             title -> the user recalls -> reveal comments and excerpt
    grade            forgot | vague | clear | retire
    enters           read items except Bad; Premium and Good first; `new_per_day = 3`, `daily = 5`
    saves            one grade event; the schedule is recomputed from the item's grades
define triage        queue picks sampled across regions: read (Done) | snooze 30 days | drop (Bad)
define capture       Chrome extension, loaded unpacked: hotkey -> kind chooser -> sends url, title,
                     page text and the page it came from
```
