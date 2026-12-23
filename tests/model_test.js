// Run with: node tests/model_test.js   (tests/test_model_js.py runs it when node is installed)
// Loads Model.js the way Quickshell does (a plain script, `.pragma library` removed) in a vm.
"use strict"
const fs = require("fs"), vm = require("vm"), assert = require("assert")
const { mulberry32, canon, hash } = require("./support.js")

const src = fs.readFileSync(__dirname + "/../Model.js", "utf8")
const ctx = {}
vm.createContext(ctx)
vm.runInContext(src.replace(".pragma library", ""), ctx)
const M = ctx
const same = (a, b, msg) => assert.strictEqual(canon(a), canon(b), msg === undefined ? "values differ" : msg)

let passed = 0, failed = 0
function test(name, fn) {
    try { fn(); passed++ } catch (e) {
        failed++
        console.log("FAIL " + name + "\n  " + String(e && e.message || e).split("\n").slice(0, 6).join("\n  "))
    }
}
const CMath = vm.runInContext("Math", ctx)     // the vm context has its own Math
const seed = (n) => { CMath.random = mulberry32(n) }
const T = 1700000000000

// A doc with tasks, built through the reducers: [name, importance, difficulty, unsorted?]
function build(list, n) {
    seed(n || 1)
    let doc = M.newDoc(T)
    const ids = {}
    list.forEach((e, i) => {
        const r = M.reduce(doc, "addTask", { name: e[0], importance: e[1], difficulty: e[2] }, T + i)
        assert.ok(!r.error, e[0] + ": " + r.error)
        doc = r.doc
        ids[e[0]] = r.id
    })
    return { doc, ids }
}
const topName = (doc) => { const f = M.focusState(doc); return f.top ? f.top.name : null }
const bigDoc = (nTasks, waiting) => {
    const doc = M.newDoc(T)
    const pid = doc.activeProjectId
    for (let i = 0; i < nTasks; i++) {
        const t = { id: "id" + i, projectId: pid, name: "t" + i, importance: "low", difficulty: "low", createdAt: i, deferredBehindId: null }
        if (i < waiting) t.unsorted = true
        doc.tasks.push(t)
    }
    return doc
}

// ------------------------------------------------------------------ golden (expected order)
{
    const golden = JSON.parse(fs.readFileSync(__dirname + "/golden.json", "utf8"))
    let steps = 0
    golden.scenarios.forEach((sc) => {
        test("golden: " + sc.name, () => {
            seed(sc.seed)
            let doc = M.newDoc(sc.start)
            let undo = null
            sc.steps.forEach((st, i) => {
                const where = `step ${i} (${st.op})`
                const r = st.op === "undoDelete" ? M.reduce(doc, "undoDelete", undo, st.now)
                                                 : M.reduce(doc, st.op, st.args, st.now)
                if (st.op === "deleteTask" && r.undo) undo = r.undo
                doc = r.doc
                const f = M.focusState(doc)
                const snap = {
                    tasks: doc.tasks, activeProjectId: doc.activeProjectId, top: f.top ? f.top.id : null,
                    projects: doc.projects,
                }
                if (st.expect) same(snap, st.expect, where)
                else assert.strictEqual(hash(snap), st.expectHash, where + " (hash)")
                if (st.op === "addTask") assert.strictEqual(r.id || null, st.result.id, where + " id")
                if (st.op === "addWaitingTasks") same({ added: r.added, capped: r.capped }, st.result, where + " result")
                if (st.op === "renameTask") assert.strictEqual(!r.error, st.result.ok, where + " ok")
                steps++
            })
        })
    })
    test("golden: coverage (every op, enough steps)", () => {
        const ops = {}
        golden.scenarios.forEach((s) => s.steps.forEach((x) => { ops[x.op] = (ops[x.op] || 0) + 1 }))
        ;["addTask", "completeTask", "deferTask", "editTask", "deleteTask", "undoDelete", "addWaitingTasks",
          "renameTask", "rateWaitingTask", "unrateTask"].forEach((o) => assert.ok(ops[o] >= 20, o))
        assert.ok(steps >= 2500, "steps replayed: " + steps)
    })
    console.log(`golden: ${golden.scenarios.length} scenarios, ${steps} steps replayed`)
}

// ------------------------------------------------------------------ cleanName
test("cleanName: whitespace only is empty", () => { assert.strictEqual(M.cleanName("  \t \n "), ""); assert.strictEqual(M.cleanName(""), "") })
test("cleanName: not a string", () => { [null, undefined, 5, {}, []].forEach((v) => assert.strictEqual(M.cleanName(v), "")) })
test("cleanName: trims", () => assert.strictEqual(M.cleanName("  hi there \u00a0"), "hi there"))
test("cleanName: 120 kept, 121 cut", () => {
    assert.strictEqual(M.cleanName("a".repeat(120)).length, 120)
    assert.strictEqual(M.cleanName("a".repeat(121)), "a".repeat(120))
    assert.strictEqual(M.cleanName("a".repeat(5000)).length, 120)
})
test("cleanName: emoji at the cut is dropped whole, never split", () => {
    const e = "\u{1F600}"
    assert.strictEqual(M.cleanName("a".repeat(119) + e), "a".repeat(119))
    assert.strictEqual(M.cleanName("a".repeat(118) + e), "a".repeat(118) + e)
    assert.strictEqual(M.cleanName("a".repeat(118) + e).length, 120)
    const cut = M.cleanName(e.repeat(100))
    assert.strictEqual(cut.length, 120)
    assert.ok(!/[\uD800-\uDBFF]$/.test(cut) && !/^[\uDC00-\uDFFF]/.test(cut))
})
test("cleanName: trailing space after the cut is trimmed", () => assert.strictEqual(M.cleanName("a".repeat(119) + " b"), "a".repeat(119)))
test("cleanName: newlines and tabs become one space each", () => assert.strictEqual(M.cleanName("a\nb\tc\r\nd"), "a b c  d"))
test("cleanName: bidi controls removed", () => {
    assert.strictEqual(M.cleanName("a\u202Eb\u200Fc\u2066d\u2069e\u061Cf\u200Eg\u202Ah"), "abcdefgh")
    assert.strictEqual(M.cleanName("\u202Eevil"), "evil")
})
test("cleanName: C0/C1 controls removed, NEL is a space", () => {
    assert.strictEqual(M.cleanName("a\u0007b\u0000c\u001Bd\u007Fe\u009Ff"), "abcdef")
    assert.strictEqual(M.cleanName("a\u0085b"), "a b")
})
test("cleanName: ordinary unicode survives", () => assert.strictEqual(M.cleanName("caf\u00e9 \u05e9\u05dc\u05d5\u05dd \u0645\u0631\u062d\u0628\u0627 \u65e5\u672c"), "caf\u00e9 \u05e9\u05dc\u05d5\u05dd \u0645\u0631\u062d\u0628\u0627 \u65e5\u672c"))

// ------------------------------------------------------------------ labels
test("truncateLabel", () => {
    assert.strictEqual(M.truncateLabel("short", 32), "short")
    assert.strictEqual(M.truncateLabel("a".repeat(32), 32), "a".repeat(32))
    assert.strictEqual(M.truncateLabel("a".repeat(33), 32), "a".repeat(32) + "\u2026")
    const e = "\u{1F600}"
    assert.strictEqual(M.truncateLabel(e.repeat(5), 3), e.repeat(3) + "\u2026")   // code points, not units
    assert.strictEqual(M.truncateLabel(null, 5), "")
})
test("clampMaxChars: 16..60, default 32", () => {
    same([5, 16, 17, 60, 61, 1000, "40", "x", undefined, null, NaN, 32.4, Infinity].map(M.clampMaxChars),
         [16, 16, 17, 60, 60, 60, 40, 32, 32, 16, 32, 32, 32])
})
test("fold: breaks between words, or inside one that is too long, and loses nothing", () => {
    assert.strictEqual(M.fold("short", 48), "short")
    assert.strictEqual(M.fold("a".repeat(48), 48), "a".repeat(48))
    assert.strictEqual(M.fold("aaaa bbb cc", 8), "aaaa bbb\ncc")
    assert.strictEqual(M.fold("aaaa bbbb cc", 8), "aaaa\nbbbb cc")
    const e = "\u{1F600}"
    assert.strictEqual(M.fold(e.repeat(120), 48), [48, 48, 24].map(k => e.repeat(k)).join("\n"))
    assert.strictEqual(M.fold(null, 48), "")
})

test("isolate: wraps a name in its own direction and cleanName strips the marks again", () => {
    assert.strictEqual(M.isolate("x"), "\u2068x\u2069")
    assert.strictEqual(M.cleanName(M.isolate("x")), "x")
})

test("inert: no markup characters survive", () => {
    const s = M.inert("<b>x</b> & <img src=x>")
    assert.ok(!/[<>&]/.test(s) && s.length === 22)
    assert.strictEqual(M.inert(5), "")
})

// ------------------------------------------------------------------ priority
test("selectTopTask: empty", () => same(M.selectTopTask([]), { top: null, clearedDeferrals: [] }))
test("selectTopTask: dangling deferral expires and is reported", () => {
    const mk = (id, imp, ref) => ({ id, importance: imp, difficulty: "low", createdAt: 0, deferredBehindId: ref })
    const r = M.selectTopTask([mk("a", "high", "gone"), mk("b", "low", null)])
    assert.strictEqual(r.top.id, "a"); same(r.clearedDeferrals, ["a"])
})
test("selectTopTask: cycle guard clears every deferral", () => {
    const mk = (id, imp, ref) => ({ id, importance: imp, difficulty: "low", createdAt: 0, deferredBehindId: ref })
    const r = M.selectTopTask([mk("a", "high", "b"), mk("b", "low", "a")])
    assert.strictEqual(r.top.id, "a"); same(r.clearedDeferrals.sort(), ["a", "b"])
})
test("nextAfter: the anchor stays visible while picking (the vanish trap)", () => {
    const mk = (id, imp, ref) => ({ id, importance: imp, difficulty: "low", createdAt: 0, deferredBehindId: ref })
    // b anchors a. Deferring b must not resurrect a as b's anchor; c is the only live candidate.
    const tasks = [mk("a", "high", "b"), mk("b", "medium", null), mk("c", "low", null)]
    assert.strictEqual(M.nextAfter(tasks, "b").id, "c")
    assert.strictEqual(M.nextAfter([mk("a", "high", null)], "a"), null)
})
test("canDefer", () => { assert.ok(!M.canDefer([])); assert.ok(!M.canDefer([1])); assert.ok(M.canDefer([1, 2])) })

// ------------------------------------------------------------------ reducers
test("newDoc: one project, active, schema 1, no hadTasks", () => {
    seed(1); const d = M.newDoc(T)
    assert.strictEqual(d.schemaVersion, 1); assert.strictEqual(d.rev, 0)
    assert.strictEqual(d.projects.length, 1); assert.strictEqual(d.projects[0].name, "Tasks")
    assert.strictEqual(d.activeProjectId, d.projects[0].id); assert.ok(!("hadTasks" in d.projects[0]))
})
test("addTask: bumps rev, sets hadTasks, ids are uuid v4 shaped", () => {
    const { doc, ids } = build([["a", "high", "low"]])
    assert.strictEqual(doc.rev, 1); assert.ok(doc.projects[0].hadTasks)
    assert.ok(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ids.a))
})
test("addTask: errors return the same doc object", () => {
    const { doc } = build([["a", "high", "low"]])
    ;[[{ name: "  ", importance: "high", difficulty: "low" }, "empty-name"],
      [{ name: "x", importance: "urgent", difficulty: "low" }, "bad-rating"],
      [{ name: "x", importance: "high" }, "bad-rating"]].forEach(([args, code]) => {
        const r = M.reduce(doc, "addTask", args, T)
        assert.strictEqual(r.doc, doc); assert.strictEqual(r.error, code)
    })
})
test("addTask: no active project", () => {
    const d = M.newDoc(T); d.activeProjectId = "nope"
    assert.strictEqual(M.reduce(d, "addTask", { name: "x", importance: "low", difficulty: "low" }, T).error, "no-project")
})
test("addTask: 1000 task limit", () => {
    const d = bigDoc(1000, 0)
    const r = M.reduce(d, "addTask", { name: "x", importance: "low", difficulty: "low" }, T)
    assert.strictEqual(r.error, "limit"); assert.strictEqual(r.doc, d)
    assert.strictEqual(M.reduce(bigDoc(999, 0), "addTask", { name: "x", importance: "low", difficulty: "low" }, T).doc.tasks.length, 1000)
})
test("addTask: an id collision is regenerated", () => {
    seed(5); const d0 = M.newDoc(T)
    seed(6); const probe = M.generateId()        // what the next draw would be
    d0.tasks.push({ id: probe, projectId: d0.activeProjectId, name: "x", importance: "low", difficulty: "low", createdAt: 0, deferredBehindId: null })
    seed(6)
    const r = M.reduce(d0, "addTask", { name: "y", importance: "low", difficulty: "low" }, T)
    assert.ok(r.id && r.id !== probe)
})
test("addTask: name is cleaned", () => {
    const { doc } = build([["  a\u202E\nb  ", "high", "low"]])
    assert.strictEqual(doc.tasks[0].name, "a b")
})
test("completeTask: removes, clears deferrals that pointed at it, keeps hadTasks", () => {
    const { doc, ids } = build([["a", "high", "low"], ["b", "medium", "low"], ["c", "low", "low"]])
    const d1 = M.reduce(doc, "deferTask", { id: ids.a }, T).doc       // a behind b
    assert.strictEqual(topName(d1), "b")
    const d2 = M.reduce(d1, "completeTask", { id: ids.b }, T).doc
    assert.strictEqual(topName(d2), "a"); assert.strictEqual(d2.tasks.find((t) => t.id === ids.a).deferredBehindId, null)
    const d3 = M.reduce(M.reduce(d2, "completeTask", { id: ids.a }, T).doc, "completeTask", { id: ids.c }, T).doc
    assert.strictEqual(M.focusState(d3).state, "zeroEmptied")
})
test("unknown id: same doc, no-such-task (every id-taking op)", () => {
    const { doc } = build([["a", "high", "low"], ["b", "low", "low"]])
    ;["completeTask", "deferTask", "deleteTask", "renameTask", "unrateTask"].forEach((op) => {
        const r = M.reduce(doc, op, { id: "nope", name: "x" }, T)
        assert.strictEqual(r.doc, doc, op); assert.strictEqual(r.error, "no-such-task", op)
    })
    ;["editTask", "rateWaitingTask"].forEach((op) => {
        const r = M.reduce(doc, op, { id: "nope", name: "x", importance: "low", difficulty: "low" }, T)
        assert.strictEqual(r.doc, doc, op); assert.strictEqual(r.error, "no-such-task", op)
    })
})
test("deferTask: needs two servable; waiting tasks do not count", () => {
    const { doc, ids } = build([["a", "high", "low"]])
    assert.strictEqual(M.reduce(doc, "deferTask", { id: ids.a }, T).error, "cannot-defer")
    const w = M.reduce(doc, "addWaitingTasks", { names: ["w1", "w2"] }, T).doc
    const r = M.reduce(w, "deferTask", { id: ids.a }, T)
    assert.strictEqual(r.error, "cannot-defer"); assert.strictEqual(r.doc, w)
})
test("deferTask: refuses a waiting task", () => {
    const { doc, ids } = build([["a", "high", "low"], ["b", "low", "low"]])
    const w = M.reduce(doc, "addWaitingTasks", { names: ["w"] }, T).doc
    const wid = w.tasks.find((t) => t.unsorted).id
    assert.strictEqual(M.reduce(w, "deferTask", { id: wid }, T).error, "cannot-defer")
})
test("deferTask: A behind B, then B behind A is the cycle guard", () => {
    const { doc, ids } = build([["a", "high", "low"], ["b", "medium", "low"]])
    let d = M.reduce(doc, "deferTask", { id: ids.a }, T).doc
    assert.strictEqual(topName(d), "b")
    d = M.reduce(d, "deferTask", { id: ids.b }, T).doc
    assert.strictEqual(topName(d), "a")        // everything deferred: cleared, matrix order
    assert.ok(d.tasks.every((t) => t.deferredBehindId === null))
})
test("editTask: re-rates and renames", () => {
    const { doc, ids } = build([["a", "medium", "medium"], ["b", "low", "low"]])
    const r = M.reduce(doc, "editTask", { id: ids.b, name: " B2 ", importance: "high", difficulty: "low" }, T)
    assert.strictEqual(topName(r.doc), "B2")
    assert.strictEqual(M.reduce(doc, "editTask", { id: ids.b, name: " ", importance: "high", difficulty: "low" }, T).error, "empty-name")
    assert.strictEqual(M.reduce(doc, "editTask", { id: ids.b, name: "x", importance: "?", difficulty: "low" }, T).error, "bad-rating")
})
test("requireTop: acts only on the task being shown (8.5)", () => {
    const { doc, ids } = build([["a", "high", "low"], ["b", "low", "low"]])
    ;[["completeTask", {}], ["deferTask", {}], ["deleteTask", {}],
      ["editTask", { name: "x", importance: "low", difficulty: "low" }]].forEach(([op, extra]) => {
        const stale = M.reduce(doc, op, Object.assign({ id: ids.b, requireTop: true }, extra), T)
        assert.strictEqual(stale.error, "not-current", op); assert.strictEqual(stale.doc, doc, op)
        assert.ok(!M.reduce(doc, op, Object.assign({ id: ids.a, requireTop: true }, extra), T).error, op + " on the top")
    })
    assert.ok(!M.reduce(doc, "completeTask", { id: ids.b }, T).error)     // without the flag any id works
})
test("deleteTask + undoDelete restore the list, deferrals included", () => {
    const { doc, ids } = build([["a", "high", "low"], ["b", "medium", "low"], ["c", "low", "low"]])
    const d1 = M.reduce(doc, "deferTask", { id: ids.a }, T).doc
    const del = M.reduce(d1, "deleteTask", { id: ids.b }, T)
    assert.strictEqual(del.doc.tasks.length, 2); assert.strictEqual(del.doc.tasks.find((t) => t.id === ids.a).deferredBehindId, null)
    const back = M.reduce(del.doc, "undoDelete", del.undo, T).doc
    same(back.tasks, d1.tasks)
    assert.strictEqual(back.rev, del.doc.rev + 1)
})
test("undoDelete after any other change does nothing", () => {
    const { doc, ids } = build([["a", "high", "low"], ["b", "low", "low"]])
    const del = M.reduce(doc, "deleteTask", { id: ids.a }, T)
    ;[["addTask", { name: "n", importance: "low", difficulty: "low" }], ["renameTask", { id: ids.b, name: "z" }],
      ["completeTask", { id: ids.b }]].forEach(([op, args]) => {
        const later = M.reduce(del.doc, op, args, T).doc
        const r = M.reduce(later, "undoDelete", del.undo, T)
        assert.strictEqual(r.error, "stale", op); assert.strictEqual(r.doc, later, op)
    })
    const once = M.reduce(del.doc, "undoDelete", del.undo, T).doc
    assert.strictEqual(M.reduce(once, "undoDelete", del.undo, T).error, "stale")      // not twice
    assert.strictEqual(M.reduce(del.doc, "undoDelete", null, T).error, "stale")
    assert.strictEqual(M.reduce(del.doc, "undoDelete", { rev: del.doc.rev }, T).error, "stale")
})
test("undo of a delete from an older rev cannot revert a newer doc (rev reuse guard)", () => {
    const { doc, ids } = build([["a", "high", "low"]])
    const del = M.reduce(doc, "deleteTask", { id: ids.a }, T)
    const reloaded = JSON.parse(JSON.stringify(del.doc)); reloaded.rev = 0       // e.g. a reloaded, older file
    assert.strictEqual(M.reduce(reloaded, "undoDelete", del.undo, T).error, "stale")
})
test("deleteTask of a waiting task leaves a new project's zero state alone (X-02)", () => {
    seed(1); const d0 = M.newDoc(T)
    const w = M.reduce(d0, "addWaitingTasks", { names: ["w"] }, T).doc
    const d = M.reduce(w, "deleteTask", { id: w.tasks[0].id }, T).doc
    assert.strictEqual(M.focusState(d).state, "zeroNew")
})
test("addWaitingTasks: order, blanks skipped, createdAt steps by 1", () => {
    seed(1)
    const r = M.reduce(M.newDoc(T), "addWaitingTasks", { names: [" one ", "", "  ", "two", "three"] }, T + 10)
    same(r.doc.tasks.map((t) => [t.name, t.createdAt, t.unsorted]), [["one", T + 10, true], ["two", T + 11, true], ["three", T + 12, true]])
    assert.strictEqual(r.added, 3); assert.strictEqual(r.capped, false)
    assert.strictEqual(M.reduce(M.newDoc(T), "addWaitingTasks", { names: ["", " "] }, T).error, "empty-name")
    assert.strictEqual(M.reduce(M.newDoc(T), "addWaitingTasks", {}, T).error, "empty-name")
})
test("addWaitingTasks: 100 per project cap", () => {
    seed(1)
    const names = (n, p) => Array.from({ length: n }, (_, i) => p + i)
    let r = M.reduce(M.newDoc(T), "addWaitingTasks", { names: names(100, "a") }, T)
    assert.strictEqual(r.added, 100); assert.strictEqual(r.capped, false)
    const full = M.reduce(r.doc, "addWaitingTasks", { names: ["x"] }, T)
    assert.strictEqual(full.error, "cap"); assert.strictEqual(full.added, 0); assert.strictEqual(full.capped, true); assert.strictEqual(full.doc, r.doc)
    r = M.reduce(M.newDoc(T), "addWaitingTasks", { names: names(101, "b") }, T)
    assert.strictEqual(r.added, 100); assert.strictEqual(r.capped, true)
    // rating one frees a slot
    const rated = M.reduce(r.doc, "rateWaitingTask", { id: r.doc.tasks[0].id, importance: "low", difficulty: "low" }, T).doc
    assert.strictEqual(M.reduce(rated, "addWaitingTasks", { names: ["y", "z"] }, T).added, 1)
})
test("addWaitingTasks: the 1000 task total also applies", () => {
    const d = bigDoc(995, 0)
    const r = M.reduce(d, "addWaitingTasks", { names: Array.from({ length: 10 }, (_, i) => "w" + i) }, T)
    assert.strictEqual(r.added, 5); assert.strictEqual(r.capped, true); assert.strictEqual(r.doc.tasks.length, 1000)
    assert.strictEqual(M.reduce(r.doc, "addWaitingTasks", { names: ["x"] }, T).error, "limit")
})
test("rate / unrate / rename a waiting task", () => {
    seed(1)
    let d = M.reduce(M.newDoc(T), "addWaitingTasks", { names: ["w1", "w2"] }, T).doc
    const [w1, w2] = d.tasks.map((t) => t.id)
    assert.strictEqual(M.focusState(d).state, "zeroWaiting")
    d = M.reduce(d, "rateWaitingTask", { id: w1, importance: "high", difficulty: "low" }, T).doc
    assert.strictEqual(M.focusState(d).state, "activeWaiting"); assert.ok(!("unsorted" in d.tasks[0])); assert.ok(d.projects[0].hadTasks)
    assert.strictEqual(M.reduce(d, "rateWaitingTask", { id: w1, importance: "low", difficulty: "low" }, T).error, "no-such-task")   // already rated
    assert.strictEqual(M.reduce(d, "rateWaitingTask", { id: w2, importance: "x", difficulty: "low" }, T).error, "bad-rating")
    d = M.reduce(d, "unrateTask", { id: w1 }, T).doc
    assert.strictEqual(M.focusState(d).state, "zeroWaiting")
    same([d.tasks[0].importance, d.tasks[0].difficulty, d.tasks[0].unsorted], ["medium", "medium", true])
    d = M.reduce(d, "renameTask", { id: w2, name: "  new  " }, T).doc
    assert.strictEqual(d.tasks[1].name, "new")
    assert.strictEqual(M.reduce(d, "renameTask", { id: w2, name: "  " }, T).error, "empty-name")
})
test("completing the last servable while tasks wait is S-04, not F-11", () => {
    const { doc, ids } = build([["a", "high", "low"]])
    const w = M.reduce(doc, "addWaitingTasks", { names: ["w"] }, T).doc
    assert.strictEqual(M.focusState(w).state, "activeWaiting")
    const d = M.reduce(w, "completeTask", { id: ids.a }, T).doc
    assert.strictEqual(M.focusState(d).state, "zeroWaiting"); assert.strictEqual(M.focusState(d).waiting, 1)
})
test("focusState: all five states and flags", () => {
    seed(1); const fresh = M.newDoc(T)
    assert.strictEqual(M.focusState(fresh).state, "zeroNew")
    const { doc, ids } = build([["a", "high", "low"]])
    assert.strictEqual(M.focusState(doc).state, "active"); assert.strictEqual(M.focusState(doc).canDefer, false)
    const two = M.reduce(doc, "addTask", { name: "b", importance: "low", difficulty: "low" }, T).doc
    assert.strictEqual(M.focusState(two).canDefer, true)
    const none = M.newDoc(T); none.activeProjectId = "gone"
    assert.strictEqual(M.focusState(none).top, null)
})
test("reduce: unknown and inherited ops are refused", () => {
    const d = M.newDoc(T)
    ;["nope", "constructor", "toString", "__proto__", "hasOwnProperty"].forEach((op) => {
        const r = M.reduce(d, op, {}, T); assert.strictEqual(r.error, "bad-op", op); assert.strictEqual(r.doc, d)
    })
})
test("reducers never mutate their input", () => {
    const { doc, ids } = build([["a", "high", "low"], ["b", "low", "low"]])
    const before = canon(doc)
    ;[["completeTask", { id: ids.a }], ["deferTask", { id: ids.a }], ["editTask", { id: ids.a, name: "q", importance: "low", difficulty: "low" }],
      ["deleteTask", { id: ids.a }], ["addWaitingTasks", { names: ["w"] }], ["renameTask", { id: ids.a, name: "z" }],
      ["addTask", { name: "n", importance: "low", difficulty: "low" }]].forEach(([op, a]) => { M.reduce(doc, op, a, T) })
    assert.strictEqual(canon(doc), before)
})

// ------------------------------------------------------------------ validateDoc / migrate
const goodTask = (o) => Object.assign({ id: "t1", projectId: "p1", name: "task", importance: "high", difficulty: "low", createdAt: 5, deferredBehindId: null }, o || {})
const goodDoc = (o) => Object.assign({ schemaVersion: 1, rev: 3, projects: [{ id: "p1", name: "Tasks", createdAt: 1 }], activeProjectId: "p1", tasks: [goodTask()] }, o || {})
const v = (x) => M.validateDoc(x, T)

test("validateDoc: a good document round-trips unchanged", () => {
    const r = v(JSON.stringify(goodDoc()))
    assert.strictEqual(r.status, "ok"); assert.strictEqual(r.dropped, 0); same(r.doc, goodDoc())
    const { doc } = build([["a", "high", "low"], ["b", "low", "high"]])
    const w = M.reduce(doc, "addWaitingTasks", { names: ["w"] }, T).doc
    same(v(JSON.stringify(w)).doc, w); assert.strictEqual(v(JSON.stringify(w)).status, "ok")
})
test("validateDoc: unreadable inputs", () => {
    ;["", "{", "not json", "null", "[]", "5", '"s"', "true", "{}", JSON.stringify({ schemaVersion: "1", projects: [], tasks: [] }),
      JSON.stringify(goodDoc({ schemaVersion: 0 })), JSON.stringify(goodDoc({ schemaVersion: -1 })),
      JSON.stringify(goodDoc({ schemaVersion: 1.5 })), JSON.stringify(goodDoc({ schemaVersion: null })),
      JSON.stringify(goodDoc({ projects: {} })), JSON.stringify(goodDoc({ tasks: "x" })),
      JSON.stringify(goodDoc({ tasks: undefined }))].forEach((t) => assert.strictEqual(v(t).status, "unreadable", String(t).slice(0, 40)))
    assert.strictEqual(v(undefined).status, "unreadable")
})
test("validateDoc: a newer schemaVersion is never interpreted", () => {
    const r = v(JSON.stringify({ schemaVersion: 2, anything: "goes", tasks: 5 }))
    assert.strictEqual(r.status, "newer"); assert.strictEqual(r.version, 2); assert.ok(!r.doc)
    assert.strictEqual(v(JSON.stringify(goodDoc({ schemaVersion: 999 }))).status, "newer")
})
test("validateDoc: each bad task field drops that task only", () => {
    const bad = [{ id: "" }, { id: 5 }, { id: undefined }, { projectId: "nope" }, { projectId: 3 }, { name: "" }, { name: "   " },
                 { name: 4 }, { name: "\u202E\u0007" }, { importance: "urgent" }, { importance: undefined }, { difficulty: null },
                 { createdAt: "5" }, { createdAt: null }, { deferredBehindId: undefined }, { deferredBehindId: 7 }]
    bad.forEach((o, i) => {
        const d = goodDoc({ tasks: [goodTask({ id: "keep" }), goodTask(Object.assign({ id: "bad" }, o))] })
        const r = v(d)
        assert.strictEqual(r.status, "lossy", JSON.stringify(o)); assert.strictEqual(r.dropped, 1)
        same(r.doc.tasks.map((t) => t.id), ["keep"])
    })
    const nonObjects = v(goodDoc({ tasks: [null, 5, "x", [], goodTask()] }))
    assert.strictEqual(nonObjects.dropped, 4); assert.strictEqual(nonObjects.doc.tasks.length, 1)
})
test("validateDoc: duplicate task ids and project ids", () => {
    const r = v(goodDoc({ tasks: [goodTask(), goodTask({ name: "copy" })] }))
    assert.strictEqual(r.status, "lossy"); assert.strictEqual(r.doc.tasks.length, 1); assert.strictEqual(r.doc.tasks[0].name, "task")
    const p = v(goodDoc({ projects: [{ id: "p1", name: "A", createdAt: 1 }, { id: "p1", name: "B", createdAt: 2 }] }))
    assert.strictEqual(p.status, "lossy"); assert.strictEqual(p.doc.projects.length, 1)
})
test("validateDoc: bad project fields", () => {
    ;[{ id: "" }, { id: 1 }, { name: "" }, { name: "  " }, { name: 1 }, { createdAt: "x" }, { hadTasks: "yes" }].forEach((o) => {
        const r = v(goodDoc({ projects: [Object.assign({ id: "p1", name: "A", createdAt: 1 }, o), { id: "p2", name: "B", createdAt: 2 }], tasks: [], activeProjectId: "p2" }))
        assert.strictEqual(r.status, "lossy", JSON.stringify(o)); same(r.doc.projects.map((p) => p.id), ["p2"])
    })
})
test("validateDoc: no usable project gets a fresh default (and tasks of dropped projects go)", () => {
    seed(3)
    const r = v(goodDoc({ projects: [{ id: "", name: "x", createdAt: 1 }] }))
    assert.strictEqual(r.status, "lossy"); assert.strictEqual(r.doc.projects.length, 1); assert.strictEqual(r.doc.projects[0].name, "Tasks")
    assert.strictEqual(r.doc.tasks.length, 0); assert.strictEqual(r.doc.activeProjectId, r.doc.projects[0].id)
    const empty = v(goodDoc({ projects: [], tasks: [] }))
    assert.strictEqual(empty.status, "ok"); assert.strictEqual(empty.doc.projects.length, 1)
})
test("validateDoc: activeProjectId and rev are repaired, not fatal", () => {
    assert.strictEqual(v(goodDoc({ activeProjectId: "zzz" })).doc.activeProjectId, "p1")
    assert.strictEqual(v(goodDoc({ activeProjectId: 4 })).doc.activeProjectId, "p1")
    ;[undefined, -1, 1.5, "3", null].forEach((rev) => assert.strictEqual(v(goodDoc({ rev })).doc.rev, 0))
    assert.strictEqual(v(goodDoc({ rev: 41 })).doc.rev, 41); assert.strictEqual(v(goodDoc({ rev: 41 })).status, "ok")
})
test("validateDoc: only the plugin's own fields are kept; names are cleaned", () => {
    const r = v(goodDoc({ extra: 1, tasks: [goodTask({ name: "  a\u202Eb\n", impRank: 3, ratingFrom: "user", unsorted: true, x: { y: 1 } })] }))
    assert.strictEqual(r.status, "ok")
    same(r.doc.tasks[0], { id: "t1", projectId: "p1", name: "ab", importance: "high", difficulty: "low", createdAt: 5, deferredBehindId: null, unsorted: true })
    assert.ok(!("extra" in r.doc))
    assert.ok(!("unsorted" in v(goodDoc({ tasks: [goodTask({ unsorted: false })] })).doc.tasks[0]))      // only true is kept
})
test("validateDoc: more than 1000 tasks keeps 1000 and reports the rest", () => {
    const tasks = Array.from({ length: 1005 }, (_, i) => goodTask({ id: "t" + i }))
    const r = v(goodDoc({ tasks }))
    assert.strictEqual(r.status, "lossy"); assert.strictEqual(r.doc.tasks.length, 1000); assert.strictEqual(r.dropped, 5)
    assert.strictEqual(v(goodDoc({ tasks: tasks.slice(0, 1000) })).status, "ok")
})
test("validateDoc: dangling deferrals are cleared quietly (expired, not corrupt)", () => {
    const r = v(goodDoc({ tasks: [goodTask({ id: "a", deferredBehindId: "gone" }), goodTask({ id: "b", importance: "low" })] }))
    assert.strictEqual(r.status, "ok"); assert.strictEqual(r.doc.tasks[0].deferredBehindId, null)
})
test("validateDoc: accepts an already parsed object, and does not alias or mutate it", () => {
    const d = goodDoc(); const before = JSON.stringify(d)
    const r = v(d); assert.strictEqual(r.status, "ok"); r.doc.tasks[0].name = "changed"
    assert.strictEqual(JSON.stringify(d), before)
})
test("validateDoc: __proto__ and inherited keys in the stored file are inert", () => {
    const r = v('{"schemaVersion":1,"__proto__":{"polluted":1},"projects":[{"id":"__proto__","name":"x","createdAt":1}],"tasks":[{"id":"constructor","projectId":"__proto__","name":"n","importance":"low","difficulty":"low","createdAt":1,"deferredBehindId":"toString"}],"activeProjectId":"__proto__"}')
    assert.strictEqual(({}).polluted, undefined)
    assert.ok(r.status === "ok" || r.status === "lossy")
    assert.strictEqual(r.doc.tasks[0].deferredBehindId, null)
})
test("migrate: chain, missing step, non-advancing step, already current", () => {
    const steps = { 1: (d) => Object.assign({}, d, { schemaVersion: 2, a: 1 }), 2: (d) => Object.assign({}, d, { schemaVersion: 3, b: 2 }) }
    const out = M.migrate({ schemaVersion: 1 }, steps, 3)
    same(out, { schemaVersion: 3, a: 1, b: 2 })
    assert.strictEqual(M.migrate({ schemaVersion: 1 }, { 1: steps[1] }, 3), null)
    assert.strictEqual(M.migrate({ schemaVersion: 1 }, { 1: (d) => d }, 2), null)
    assert.strictEqual(M.migrate({ schemaVersion: 1 }, { 1: () => null }, 2), null)
    const cur = { schemaVersion: 1 }; assert.strictEqual(M.migrate(cur), cur)
    assert.strictEqual(M.SCHEMA_VERSION, 1)
})
test("splitLines: every line ending, trimmed, blanks dropped, each cut to 120", () => {
    same(M.splitLines("a\r\n  b \n\n \t \nc\rd\u2028e\u2029f\u0085g\n"), ["a", "b", "c", "d", "e", "f", "g"])
    same(M.splitLines("one"), ["one"]); same(M.splitLines("\n \n"), []); same(M.splitLines(null), [])
    same(M.splitLines("a".repeat(500) + "\nsame\nsame"), ["a".repeat(120), "same", "same"])
    same(M.splitLines("<b>x</b>\n<img src=x>"), ["<b>x</b>", "<img src=x>"])
    assert.ok(M.hasLines("a\nb")); assert.ok(!M.hasLines("a b\tc"))
})
test("a paste past the cap keeps the first 100, in order; one more is refused", () => {
    const names = M.splitLines(Array.from({ length: 130 }, (_, i) => "t" + i).join("\n"))
    const r = M.reduce(M.newDoc(T), "addWaitingTasks", { names }, T)
    assert.ok(r.capped)
    const got = M.waitingTasks(r.doc.tasks).map((t) => t.name)
    same(got, names.slice(0, 100))
    const again = M.reduce(r.doc, "addWaitingTasks", { names: ["x"] }, T)
    assert.strictEqual(again.error, "cap"); assert.strictEqual(again.doc, r.doc)
})
test("waitingNote: 13 and 30", () => same([0, 12, 13, 29, 30, 100].map(M.waitingNote), ["", "", "plenty", "plenty", "lots", "lots"]))
test("isRepeat: the same text within 300 ms", () => {
    const last = { text: "a", at: 1000 }
    assert.ok(M.isRepeat(last, "a", 1299)); assert.ok(!M.isRepeat(last, "a", 1300))
    assert.ok(!M.isRepeat(last, "b", 1001)); assert.ok(!M.isRepeat(null, "a", 1000))
})

// Drives a rating run the way RateView does.
const rater = (doc) => {
    const s = { doc, run: M.startRun(doc) }
    const apply = (op, args) => { const r = M.reduce(s.doc, op, args, T + 9); assert.ok(!r.error, r.error); s.doc = r.doc }
    s.pick = (v) => { const r = M.answerRun(s.run, v); if (r.rate) apply("rateWaitingTask", r.rate); s.run = r.run }
    s.undo = () => { const r = M.undoRun(s.run); if (!r) return false; if (r.unrate) apply("unrateTask", r.unrate); s.run = r.run; return true }
    s.waiting = () => M.waitingTasks(s.doc.tasks).map((t) => t.name)
    s.at = () => s.doc.tasks.find((t) => t.id === s.run.ids[s.run.at]).name
    return s
}
const three = () => M.reduce(M.newDoc(T), "addWaitingTasks", { names: ["a", "b", "c"] }, T).doc

test("rating run: oldest first, each task saved with its second answer", () => {
    const s = rater(three())
    assert.strictEqual(s.at(), "a"); s.pick("high"); same(s.waiting(), ["a", "b", "c"])
    s.pick("low"); same(s.waiting(), ["b", "c"]); assert.strictEqual(s.at(), "b")
    ;["low", "low", "medium", "high"].forEach(s.pick)
    assert.strictEqual(s.run, null); same(s.waiting(), [])
    const a = s.doc.tasks.find((t) => t.name === "a")
    same([a.importance, a.difficulty], ["high", "low"])
    assert.strictEqual(M.startRun(s.doc), null)
})
test("rating run: undo goes back answer by answer, over the edge of a task, to the first question", () => {
    const s = rater(three())
    assert.strictEqual(s.undo(), false)
    ;["high", "low", "medium", "low"].forEach(s.pick)
    assert.strictEqual(s.at(), "c"); same(s.waiting(), ["c"])
    s.undo(); assert.strictEqual(s.at(), "b"); assert.strictEqual(s.run.importance, "medium"); same(s.waiting(), ["b", "c"])
    s.undo(); assert.strictEqual(s.at(), "b"); assert.strictEqual(s.run.importance, "")
    s.undo(); assert.strictEqual(s.at(), "a"); assert.strictEqual(s.run.importance, "high"); same(s.waiting(), ["a", "b", "c"])
    s.pick("high"); assert.strictEqual(s.at(), "b"); assert.strictEqual(s.run.importance, "")
    s.undo(); s.undo(); assert.strictEqual(s.undo(), false)
})
test("rating run: leaving half way and coming back starts at the first task still waiting", () => {
    const s = rater(three())
    ;["high", "low", "medium"].forEach(s.pick)              // b has only its importance
    const back = rater(M.validateDoc(JSON.parse(JSON.stringify(s.doc)), T).doc)
    assert.strictEqual(back.at(), "b"); assert.strictEqual(back.run.importance, ""); assert.strictEqual(back.run.ids.length, 2)
})
test("constants match the design's limits", () => {
    assert.strictEqual(M.NAME_MAX, 120); assert.strictEqual(M.WAITING_CAP, 100); assert.strictEqual(M.MAX_TASKS, 1000)
})
test("Model.js stays inside the syntax Quickshell's engine is known to take", () => {
    const code = src.replace(/\/\/.*$/gm, "")
    ;[[/=>/, "arrow function"], [/`/, "template literal"], [/\.\.\./, "spread"], [/\b(let|const|class)\s/, "let/const/class"],
      [/\b(import|export)\b/, "module syntax"], [/\bQt\.|\bimport QtQuick/, "QML types"]].forEach(([re, what]) =>
        assert.ok(!re.test(code), "Model.js uses " + what))
    assert.ok(src.startsWith(".pragma library"))
})

console.log(failed === 0 ? `model_test: ok (${passed} passed)` : `model_test: FAILED (${failed} failed, ${passed} passed)`)
process.exit(failed === 0 ? 0 : 1)
