.pragma library
// Every decision lives here; the QML only renders and calls it.
// No QML types, no ES-module syntax: it must load in Quickshell's V4 and in node (tests).
// tests/golden.json holds the expected order for every rule here.

var SCHEMA_VERSION = 1
var NAME_MAX = 120
var WAITING_CAP = 100        // per project
var MAX_TASKS = 1000         // all projects together
var DEFAULT_PROJECT_NAME = "Tasks"

var importanceRank = { high: 3, medium: 2, low: 1 }
var difficultyRank = { low: 1, medium: 2, high: 3 }

// ---------------------------------------------------------------- small helpers

function assign(target) {
    for (var i = 1; i < arguments.length; i++) {
        var src = arguments[i]
        for (var k in src) if (Object.prototype.hasOwnProperty.call(src, k)) target[k] = src[k]
    }
    return target
}

// Maps keyed by ids from a file: no prototype, so an id like "__proto__" is just a key.
function dict() { return Object.create(null) }

function isRating(v) { return v === "high" || v === "medium" || v === "low" }
function isFiniteNumber(v) { return typeof v === "number" && isFinite(v) }
function isServable(task) { return task.unsorted !== true }

function generateId() {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
        var r = (Math.random() * 16) | 0
        var v = c === "x" ? r : (r & 0x3) | 0x8
        return v.toString(16)
    })
}

// ---------------------------------------------------------------- text

// Newlines and tabs become a space (a task is one line); other C0/C1 controls and bidi
// controls are removed; trim; cut to NAME_MAX UTF-16 units without splitting a surrogate pair.
function cleanName(s) {
    if (typeof s !== "string") return ""
    s = s.replace(/[\t\n\v\f\r\u0085\u2028\u2029]/g, " ")
    s = s.replace(/[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    s = s.trim()
    if (s.length > NAME_MAX) {
        var end = NAME_MAX
        var last = s.charCodeAt(end - 1)
        if (last >= 0xD800 && last <= 0xDBFF) end -= 1
        s = s.slice(0, end).trim()
    }
    return s
}

// A paste: one name per line, blanks dropped. Each name is cut to NAME_MAX.
function splitLines(text) {
    if (typeof text !== "string") return []
    return text.split(/\r\n|[\n\v\f\r\u0085\u2028\u2029]/).map(cleanName)
        .filter(function (n) { return n.length > 0 })
}
function hasLines(text) { return /[\n\v\f\r\u0085\u2028\u2029]/.test(text) }

function clampMaxChars(n) {
    n = Math.round(Number(n))
    if (!isFinite(n)) return 32
    return Math.max(16, Math.min(60, n))
}

// n code points, then an ellipsis when something was cut.
function truncateLabel(s, n) {
    if (typeof s !== "string") return ""
    var pts = Array.from(s)
    if (pts.length <= n) return s
    return pts.slice(0, n).join("") + "\u2026"
}

// For a name set inside other text: its own direction, so an Arabic one keeps its "\u2026" at its end.
function isolate(s) { return "\u2068" + s + "\u2069" }

// Lines of at most n code points, broken between words where possible: the bar's tooltip never wraps.
function fold(s, n) {
    if (typeof s !== "string") return ""
    var rest = Array.from(s), lines = []
    while (rest.length > n) {
        var space = rest.lastIndexOf(" ", n)
        var cut = space > 0 ? space : n
        lines.push(rest.slice(0, cut).join(""))
        rest = rest.slice(space > 0 ? cut + 1 : cut)
    }
    return lines.concat(rest.join("")).join("\n")
}

// For the few sinks that read rich text (e.g. placeholderText): < > & become small look-alikes.
function inert(s) {
    if (typeof s !== "string") return ""
    return s.replace(/</g, "\uFE64").replace(/>/g, "\uFE65").replace(/&/g, "\uFE60")
}

// ---------------------------------------------------------------- priority (port of priority.ts)

function compareTasks(a, b) {
    var importanceDiff = importanceRank[b.importance] - importanceRank[a.importance]
    if (importanceDiff !== 0) return importanceDiff
    var difficultyDiff = difficultyRank[a.difficulty] - difficultyRank[b.difficulty]
    if (difficultyDiff !== 0) return difficultyDiff
    var createdAtDiff = a.createdAt - b.createdAt
    if (createdAtDiff !== 0) return createdAtDiff
    if (a.id < b.id) return -1
    if (a.id > b.id) return 1
    return 0
}

function best(list, compare) {
    return list.reduce(function (b, t) { return compare(t, b) < 0 ? t : b })
}

// Resolves expired deferrals and returns the task to show, plus the deferrals the caller must
// clear in the same write. Deferrals are resolved lazily, on read.
function selectTopTask(tasks, compare) {
    compare = compare || compareTasks
    if (tasks.length === 0) return { top: null, clearedDeferrals: [] }

    var present = dict()
    tasks.forEach(function (t) { present[t.id] = true })

    // An anchor that no longer exists has expired: dangling is "expired", never an error.
    var expiredIds = tasks
        .filter(function (t) { return t.deferredBehindId !== null && !present[t.deferredBehindId] })
        .map(function (t) { return t.id })
    var expired = dict()
    expiredIds.forEach(function (id) { expired[id] = true })

    var candidates = tasks.filter(function (t) { return t.deferredBehindId === null || expired[t.id] })
    var cleared = expiredIds

    // Cycle guard: if everything is still deferred, clear all and resume matrix order.
    if (candidates.length === 0) {
        cleared = tasks.filter(function (t) { return t.deferredBehindId !== null })
            .map(function (t) { return t.id })
        candidates = tasks
    }
    return { top: best(candidates, compare), clearedDeferrals: cleared }
}

// The task a "Not now" on topId should set it aside behind: the best-ranked task that isn't
// topId and isn't itself live-deferred.
//
// This is *not* simply selectTopTask over `tasks` with topId filtered out. topId is excluded only
// as a *candidate* - it must stay in the array when checking whether other tasks'
// deferredBehindId references are still valid. Otherwise, deferring the task that another task
// is currently deferred *behind* would make that anchor's id vanish from view for this one
// computation, wrongly reading as "anchor deleted" and resurrecting a deferral that hasn't
// actually expired - topId still exists, it's simply excluded from the running for this pick.
function nextAfter(tasks, topId, compare) {
    compare = compare || compareTasks
    var cleared = dict()
    selectTopTask(tasks).clearedDeferrals.forEach(function (id) { cleared[id] = true })

    var candidates = tasks.filter(function (t) {
        return t.id !== topId && (t.deferredBehindId === null || cleared[t.id])
    })
    if (candidates.length > 0) return best(candidates, compare)

    // Cycle guard scoped to "everyone but topId".
    var remaining = tasks.filter(function (t) { return t.id !== topId })
    if (remaining.length === 0) return null
    return best(remaining, compare)
}

function canDefer(tasks) { return tasks.length >= 2 }

function tasksInProject(tasks, projectId) {
    if (projectId === null || projectId === undefined) return []
    return tasks.filter(function (t) { return t.projectId === projectId })
}
function servableTasks(tasks) { return tasks.filter(isServable) }
function waitingTasks(tasks) {
    return tasks.filter(function (t) { return !isServable(t) })
        .sort(function (a, b) { return a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) })
}
function selectServed(projectTasks) { return selectTopTask(servableTasks(projectTasks), compareTasks) }

// ---------------------------------------------------------------- adding several, then rating them

// The note under a growing list: words only, never the number.
function waitingNote(count) { return count >= 30 ? "lots" : count >= 13 ? "plenty" : "" }

// The same text committed twice within 300 ms is one commit (a bounced or held key).
function isRepeat(last, text, now) { return !!last && last.text === text && Math.abs(now - last.at) < 300 }

// A rating run: { ids, at, importance, importances }. It goes through what was waiting when it began,
// oldest first. It is never stored: each task is saved as it is rated, so leaving loses nothing, and
// coming back starts a new run at the first task still waiting.
function startRun(doc) {
    var project = doc ? activeProject(doc) : null
    var waiting = project ? waitingTasks(tasksInProject(doc.tasks, project.id)) : []
    if (waiting.length === 0) return null
    return { ids: waiting.map(function (t) { return t.id }), at: 0, importance: "", importances: [] }
}

// Importance first, then difficulty. The second answer returns `rate`, for rateWaitingTask, and a
// null run after the last task.
function answerRun(run, rating) {
    if (run.importance === "") return { run: assign({}, run, { importance: rating }) }
    var rate = { id: run.ids[run.at], importance: run.importance, difficulty: rating }
    var next = run.at + 1 < run.ids.length
        ? { ids: run.ids, at: run.at + 1, importance: "", importances: run.importances.concat([run.importance]) }
        : null
    return { run: next, rate: rate }
}

// One answer back. From a task's first question that is the task before it, asked its difficulty
// again; `unrate` puts it back to waiting. Null when there is nothing to undo.
function undoRun(run) {
    if (run.importance !== "") return { run: assign({}, run, { importance: "" }) }
    if (run.at === 0) return null
    var at = run.at - 1
    return { run: { ids: run.ids, at: at, importance: run.importances[at], importances: run.importances.slice(0, at) },
             unrate: { id: run.ids[at] } }
}

// ---------------------------------------------------------------- document

function newDoc(now) {
    var p = { id: generateId(), name: DEFAULT_PROJECT_NAME, createdAt: now }
    return { schemaVersion: SCHEMA_VERSION, rev: 0, projects: [p], activeProjectId: p.id, tasks: [] }
}

function activeProject(doc) {
    for (var i = 0; i < doc.projects.length; i++) if (doc.projects[i].id === doc.activeProjectId) return doc.projects[i]
    return null
}

// What the widget shows. servable == 0 splits three ways; waiting wins over "emptied" (S-04).
function focusState(doc) {
    var project = activeProject(doc)
    var mine = project ? tasksInProject(doc.tasks, project.id) : []
    var servable = servableTasks(mine)
    var waiting = mine.length - servable.length
    var top = selectServed(mine).top
    var state
    if (servable.length > 0) state = waiting > 0 ? "activeWaiting" : "active"
    else if (waiting > 0) state = "zeroWaiting"
    else state = project && project.hadTasks ? "zeroEmptied" : "zeroNew"
    return { state: state, top: top, canDefer: canDefer(servable), waiting: waiting, servable: servable.length }
}

// ---------------------------------------------------------------- reducers (pure)
// (doc, args, now) -> { doc, error?, ... }. A change returns a new doc with rev + 1.
// An error or a no-op returns the same doc object. Error codes:
//   empty-name no-such-task no-project cap limit stale cannot-defer not-current bad-rating

function fail(doc, error) { return { doc: doc, error: error } }

function bump(doc, changes) {
    var out = assign({}, doc, changes)
    out.rev = doc.rev + 1
    return out
}

// Only servable tasks can anchor or be deferred: a task back in waiting is, for deferral, as gone
// as a deleted one. Runs per project (the cycle guard must not look across projects).
function withClearedDeferrals(tasks) {
    var groups = dict()
    var order = []
    tasks.forEach(function (t) {
        if (!groups[t.projectId]) { groups[t.projectId] = []; order.push(t.projectId) }
        groups[t.projectId].push(t)
    })
    var cleared = dict()
    var any = false
    order.forEach(function (pid) {
        selectTopTask(servableTasks(groups[pid])).clearedDeferrals.forEach(function (id) { cleared[id] = true; any = true })
    })
    if (!any) return tasks
    return tasks.map(function (t) { return cleared[t.id] ? assign({}, t, { deferredBehindId: null }) : t })
}

function markHadTasks(projects, projectId) {
    if (projectId === undefined || projectId === null) return projects
    return projects.map(function (p) {
        return p.id === projectId && !p.hadTasks ? assign({}, p, { hadTasks: true }) : p
    })
}

function findTask(doc, id) {
    for (var i = 0; i < doc.tasks.length; i++) if (doc.tasks[i].id === id) return doc.tasks[i]
    return null
}

// Optional guard (marketplace 8.5): a click on a stale widget must not act on a task that is no
// longer the one being shown. The caller passes args.requireTop = true.
function notCurrent(doc, args, task) {
    if (!args.requireTop) return false
    var top = selectServed(tasksInProject(doc.tasks, task.projectId)).top
    return top === null || top.id !== task.id
}

function ratingsOk(args) { return isRating(args.importance) && isRating(args.difficulty) }

function addTask(doc, args, now) {
    var name = cleanName(args.name)
    if (name === "") return fail(doc, "empty-name")
    if (!ratingsOk(args)) return fail(doc, "bad-rating")
    var project = activeProject(doc)
    if (!project) return fail(doc, "no-project")
    if (doc.tasks.length >= MAX_TASKS) return fail(doc, "limit")
    var id = generateId()
    while (findTask(doc, id)) id = generateId()      // the (absurd) collision
    var task = { id: id, projectId: project.id, name: name, importance: args.importance,
                 difficulty: args.difficulty, createdAt: now, deferredBehindId: null }
    var out = bump(doc, { tasks: doc.tasks.concat([task]), projects: markHadTasks(doc.projects, project.id) })
    return { doc: out, id: id }
}

function completeTask(doc, args) {
    var task = findTask(doc, args.id)
    if (!task) return fail(doc, "no-such-task")
    if (notCurrent(doc, args, task)) return fail(doc, "not-current")
    var remaining = doc.tasks.filter(function (t) { return t.id !== task.id })
    return { doc: bump(doc, { tasks: withClearedDeferrals(remaining), projects: markHadTasks(doc.projects, task.projectId) }) }
}

function deferTask(doc, args) {
    var task = findTask(doc, args.id)
    if (!task) return fail(doc, "no-such-task")
    if (notCurrent(doc, args, task)) return fail(doc, "not-current")
    var scope = servableTasks(tasksInProject(doc.tasks, task.projectId))
    if (!canDefer(scope) || !isServable(task)) return fail(doc, "cannot-defer")
    var anchor = nextAfter(scope, task.id)
    if (anchor === null) return fail(doc, "cannot-defer")
    var tasks = doc.tasks.map(function (t) { return t.id === task.id ? assign({}, t, { deferredBehindId: anchor.id }) : t })
    return { doc: bump(doc, { tasks: withClearedDeferrals(tasks) }) }
}

function editTask(doc, args) {
    var task = findTask(doc, args.id)
    if (!task) return fail(doc, "no-such-task")
    var name = cleanName(args.name)
    if (name === "") return fail(doc, "empty-name")
    if (!ratingsOk(args)) return fail(doc, "bad-rating")
    if (notCurrent(doc, args, task)) return fail(doc, "not-current")
    var tasks = doc.tasks.map(function (t) {
        return t.id === task.id ? assign({}, t, { name: name, importance: args.importance, difficulty: args.difficulty }) : t
    })
    return { doc: bump(doc, { tasks: tasks }) }
}

// Returns { doc, undo }. undo = { rev, tasksBefore }: only valid while nothing else has changed.
function deleteTask(doc, args) {
    var task = findTask(doc, args.id)
    if (!task) return fail(doc, "no-such-task")
    if (notCurrent(doc, args, task)) return fail(doc, "not-current")
    var remaining = doc.tasks.filter(function (t) { return t.id !== task.id })
    var out = bump(doc, {
        tasks: withClearedDeferrals(remaining),
        projects: task.unsorted ? doc.projects : markHadTasks(doc.projects, task.projectId)
    })
    return { doc: out, undo: { rev: out.rev, tasksBefore: doc.tasks } }
}

// Restores the deleted task, and only while doc.rev is still the rev the delete produced, so it
// can never revert a later change. It restores the tasks only (hadTasks stays).
function undoDelete(doc, undo) {
    if (!undo || !Array.isArray(undo.tasksBefore) || doc.rev !== undo.rev) return fail(doc, "stale")
    return { doc: bump(doc, { tasks: undo.tasksBefore }) }
}

function addWaitingTasks(doc, args, now) {
    var project = activeProject(doc)
    if (!project) return { doc: doc, error: "no-project", added: 0, capped: false }
    var names = Array.isArray(args.names) ? args.names : []
    var clean = names.map(cleanName).filter(function (n) { return n.length > 0 })
    if (clean.length === 0) return { doc: doc, error: "empty-name", added: 0, capped: false }
    var room = Math.max(0, WAITING_CAP - waitingTasks(tasksInProject(doc.tasks, project.id)).length)
    room = Math.min(room, Math.max(0, MAX_TASKS - doc.tasks.length))
    var taking = clean.slice(0, room)
    if (taking.length === 0) {
        var which = doc.tasks.length >= MAX_TASKS ? "limit" : "cap"
        return { doc: doc, error: which, added: 0, capped: true }
    }
    var existing = dict()
    doc.tasks.forEach(function (t) { existing[t.id] = true })
    // createdAt steps by 1 ms per line so a pasted batch keeps its order (oldest first).
    var added = taking.map(function (name, i) {
        var id = generateId()
        while (existing[id]) id = generateId()
        existing[id] = true
        return { id: id, projectId: project.id, name: name, importance: "medium", difficulty: "medium",
                 createdAt: now + i, deferredBehindId: null, unsorted: true }
    })
    return { doc: bump(doc, { tasks: doc.tasks.concat(added) }), added: added.length, capped: taking.length < clean.length }
}

function renameTask(doc, args) {
    var task = findTask(doc, args.id)
    if (!task) return fail(doc, "no-such-task")
    var name = cleanName(args.name)
    if (name === "") return fail(doc, "empty-name")
    var tasks = doc.tasks.map(function (t) { return t.id === task.id ? assign({}, t, { name: name }) : t })
    return { doc: bump(doc, { tasks: tasks }) }
}

function rateWaitingTask(doc, args) {
    var task = findTask(doc, args.id)
    if (!task) return fail(doc, "no-such-task")
    if (!ratingsOk(args)) return fail(doc, "bad-rating")
    if (task.unsorted !== true) return fail(doc, "no-such-task")      // only a waiting task can be rated
    var tasks = doc.tasks.map(function (t) {
        if (t.id !== task.id) return t
        var r = assign({}, t, { importance: args.importance, difficulty: args.difficulty })
        delete r.unsorted
        return r
    })
    return { doc: bump(doc, { tasks: tasks, projects: markHadTasks(doc.projects, task.projectId) }) }
}

// Undo of a rating (S-53): back to waiting, so it is not served.
function unrateTask(doc, args) {
    var task = findTask(doc, args.id)
    if (!task) return fail(doc, "no-such-task")
    var tasks = doc.tasks.map(function (t) {
        return t.id === task.id
            ? assign({}, t, { unsorted: true, importance: "medium", difficulty: "medium", deferredBehindId: null })
            : t
    })
    return { doc: bump(doc, { tasks: withClearedDeferrals(tasks) }) }
}

var REDUCERS = {
    addTask: addTask, completeTask: completeTask, deferTask: deferTask, editTask: editTask,
    deleteTask: deleteTask, addWaitingTasks: addWaitingTasks, renameTask: renameTask,
    rateWaitingTask: rateWaitingTask, unrateTask: unrateTask
}

// Generic entry for the Service: reduce(doc, "addTask", {...}, now). undoDelete takes args = the
// undo token.
function reduce(doc, op, args, now) {
    if (op === "undoDelete") return undoDelete(doc, args)
    var fn = Object.prototype.hasOwnProperty.call(REDUCERS, op) ? REDUCERS[op] : null
    if (!fn) return fail(doc, "bad-op")
    return fn(doc, args || {}, now)
}

// ---------------------------------------------------------------- reading a stored document

// Version steps: MIGRATIONS[n] turns a version-n document into version n + 1. Empty while the
// schema is still at 1; the machinery is tested with injected steps.
var MIGRATIONS = {}

function migrate(doc, steps, target) {
    steps = steps || MIGRATIONS
    target = target || SCHEMA_VERSION
    var d = doc
    while (d.schemaVersion < target) {
        var step = steps[d.schemaVersion]
        if (typeof step !== "function") return null
        var next = step(d)
        if (!next || !(next.schemaVersion > d.schemaVersion)) return null
        d = next
    }
    return d
}

function validProject(p) {
    return p && typeof p === "object" && typeof p.id === "string" && p.id.length > 0
        && typeof p.name === "string" && p.name.trim().length > 0 && isFiniteNumber(p.createdAt)
        && (p.hadTasks === undefined || typeof p.hadTasks === "boolean")
}

function validTask(t) {
    return t && typeof t === "object" && typeof t.id === "string" && t.id.length > 0
        && typeof t.projectId === "string" && t.projectId.length > 0
        && typeof t.name === "string" && cleanName(t.name).length > 0
        && isRating(t.importance) && isRating(t.difficulty) && isFiniteNumber(t.createdAt)
        && (t.deferredBehindId === null || typeof t.deferredBehindId === "string")
}

// text or an already parsed value -> { status, doc?, dropped, version? }
// status: "ok" | "lossy" (invalid parts dropped, count in `dropped`) | "unreadable" | "newer".
// A "newer" document is never interpreted. Only the plugin's own fields are kept.
function validateDoc(input, now) {
    var raw = input
    if (typeof input === "string") {
        try { raw = JSON.parse(input) } catch (e) { return { status: "unreadable", dropped: 0 } }
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { status: "unreadable", dropped: 0 }
    var v = raw.schemaVersion
    if (typeof v !== "number" || v % 1 !== 0 || v < 1) return { status: "unreadable", dropped: 0 }
    if (v > SCHEMA_VERSION) return { status: "newer", version: v, dropped: 0 }
    if (v < SCHEMA_VERSION) {
        raw = migrate(raw)
        if (!raw) return { status: "unreadable", dropped: 0 }
    }
    if (!Array.isArray(raw.projects) || !Array.isArray(raw.tasks)) return { status: "unreadable", dropped: 0 }

    var dropped = 0
    var seenP = dict()
    var projects = []
    raw.projects.forEach(function (p) {
        if (!validProject(p) || seenP[p.id]) { dropped++; return }
        seenP[p.id] = true
        var q = { id: p.id, name: p.name, createdAt: p.createdAt }
        if (p.hadTasks === true) q.hadTasks = true
        projects.push(q)
    })
    var seenT = dict()
    var tasks = []
    raw.tasks.forEach(function (t) {
        if (!validTask(t) || !seenP[t.projectId] || seenT[t.id]) { dropped++; return }
        if (tasks.length >= MAX_TASKS) { dropped++; return }
        seenT[t.id] = true
        var q = { id: t.id, projectId: t.projectId, name: cleanName(t.name), importance: t.importance,
                  difficulty: t.difficulty, createdAt: t.createdAt, deferredBehindId: t.deferredBehindId }
        if (t.unsorted === true) q.unsorted = true
        tasks.push(q)
    })

    var doc = { schemaVersion: SCHEMA_VERSION,
                rev: typeof raw.rev === "number" && raw.rev % 1 === 0 && raw.rev >= 0 ? raw.rev : 0,
                projects: projects, activeProjectId: null, tasks: tasks }
    if (projects.length === 0) {
        // Nothing usable (or an empty list): a fresh default project, so adding tasks still works.
        var p = { id: generateId(), name: DEFAULT_PROJECT_NAME, createdAt: now || 0 }
        doc.projects = [p]
        projects = doc.projects
    }
    var active = raw.activeProjectId
    doc.activeProjectId = typeof active === "string" && seenP[active] ? active : projects[0].id
    doc.tasks = withClearedDeferrals(doc.tasks)     // dangling deferrals are expired, not errors
    return { status: dropped > 0 ? "lossy" : "ok", doc: doc, dropped: dropped }
}
