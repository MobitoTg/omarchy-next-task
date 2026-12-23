// Next Task store. The only writer of tasks.json: every read, backup and write goes through
// helper/next-task-store (one helper process at a time, so saves are serialized), and the
// reducers in Model.js are the only thing that changes the document.
//
// Widgets reach this through shell.serviceFor("mbito.next-task") and read `doc`, `loadState`,
// `notice`, `saveState`; they change things only with apply().
import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import "Model.js" as Model

Item {
  id: root
  property var shell: null

  // "" uses $XDG_DATA_HOME/mbito.next-task (default ~/.local/share/mbito.next-task); a test sets one.
  property string dataDir: ""
  property string pythonCommand: "python3"

  // loading | ready | unreadable | newer | error. Only `ready` accepts changes.
  property string loadState: "loading"
  property string errorCode: ""
  property bool canStartFresh: false
  property var doc: null
  readonly property int rev: doc ? doc.rev : 0
  // "" | lossy | saveFailed
  property string notice: ""
  // idle | saving | failed
  property string saveState: "idle"
  readonly property bool ready: loadState === "ready"
  readonly property var focusInfo: doc && ready ? Model.focusState(doc) : null

  // The i18n key of the sentence for a state that isn't ready ("" otherwise). Words live in i18n/.
  readonly property string errorKey: loadState === "unreadable" ? "error.unreadable"
    : loadState === "newer" ? "error.newer"
    : loadState === "error" ? "error." + ({ "too-big": "tooBig", "no-helper": "noPython", "timeout": "timeout",
        "symlink": "notPlain", "not-regular": "notPlain", "not-owner": "notPlain", "bad-dir": "badFolder" }[errorCode] || "other")
    : ""
  // Where the file is, for a person: the same rule as the helper's data_dir(), with the home folder as ~.
  readonly property string filePathShown: {
    var home = String(Quickshell.env("HOME") || "")
    var base = String(Quickshell.env("XDG_DATA_HOME") || "")
    if (base.charAt(0) !== "/") base = home + "/.local/share"
    var path = (dataDir !== "" ? dataDir : base + "/mbito.next-task") + "/tasks.json"
    return home !== "" && path.indexOf(home + "/") === 0 ? "~" + path.slice(home.length) : path
  }

  readonly property string helperPath: Qt.resolvedUrl("helper/next-task-store").toString().replace(/^file:\/\//, "")
  readonly property int outputCap: 3 * 1048576 + 8192      // the helper stops at 3 MiB + 4 KiB
  property bool _persisted: false      // a file exists on disk that we loaded or wrote
  property bool _dirty: false
  property int _savedRev: -1
  property var _queue: []
  property var _job: null
  property string _out: ""
  property int _outBytes: 0
  property bool _overflow: false
  property bool _timedOut: false

  signal changed()

  // ---------------------------------------------------------------- public API

  // op: one of Model.reduce's ops. Returns the reducer's result ({doc, error?, id?, undo?, ...}).
  function apply(op, args) {
    if (!ready) return { doc: doc, error: "not-ready" }
    var r = Model.reduce(doc, op, args, Date.now())
    if (r.doc !== doc) {
      doc = r.doc
      _dirty = true
      _pumpSave()
      changed()
    }
    return r
  }

  // Re-read from disk. Refused while changes are unsaved: they would be lost.
  function reload() {
    if (_dirty || saveState === "saving" || loadState === "loading") return false
    _load()
    return true
  }

  // The file was unreadable and a copy was kept: replace it with an empty list.
  function startFresh() {
    if (loadState !== "unreadable" || !canStartFresh) return false
    loadState = "loading"
    _enqueue({ cmd: "backup" }, function(b) {
      if (!b.ok) return _fail(b.error)
      doc = Model.newDoc(Date.now())
      _enqueue({ cmd: "write", args: ["--replace-bad"], stdin: JSON.stringify(doc) }, function(w) {
        if (!w.ok) return _fail(w.error)
        _persisted = true; _savedRev = doc.rev; canStartFresh = false; notice = ""
        loadState = "ready"; changed()
      })
    })
    return true
  }

  function retrySave() { if (ready && _dirty) _pumpSave() }
  function dismissNotice() { if (notice === "lossy") notice = "" }

  // ---------------------------------------------------------------- loading

  function _fail(code) {
    doc = null; errorCode = code || "internal"; canStartFresh = false; loadState = "error"; changed()
  }

  function _load() {
    loadState = "loading"; errorCode = ""; canStartFresh = false; notice = ""
    _enqueue({ cmd: "read" }, function(r) {
      if (!r.ok) return _fail(r.error)
      if (r.missing) {
        doc = Model.newDoc(Date.now()); _persisted = false; _dirty = false; _savedRev = -1
        loadState = "ready"; return changed()
      }
      var v = Model.validateDoc(r.text, Date.now())
      if (v.status === "newer") {
        doc = null; errorCode = ""; loadState = "newer"; return changed()
      }
      if (v.status === "unreadable" || v.status === "lossy") {
        // Keep the original before anything can replace it.
        _enqueue({ cmd: "backup" }, function(b) {
          if (!b.ok) return _fail(b.error)
          if (v.status === "unreadable") {
            doc = null; canStartFresh = true; loadState = "unreadable"
          } else {
            doc = v.doc; _persisted = true; _dirty = true; _savedRev = -1; notice = "lossy"
            loadState = "ready"; _pumpSave()
          }
          changed()
        })
        return
      }
      doc = v.doc; _persisted = true; _dirty = false; _savedRev = doc.rev
      loadState = "ready"; changed()
    })
  }

  // ---------------------------------------------------------------- saving

  function _pumpSave() {
    if (saveState === "saving" || !_dirty || !ready) return
    saveState = "saving"
    var snapshot = doc
    _enqueue({ cmd: "write", stdin: JSON.stringify(snapshot) }, function(w) {
      if (w.ok) {
        _persisted = true; _savedRev = snapshot.rev
        _dirty = doc !== snapshot
        saveState = "idle"; errorCode = ""
        if (notice === "saveFailed") notice = ""
        if (_dirty) _pumpSave()
      } else {
        saveState = "failed"; errorCode = w.error
        if (notice === "") notice = "saveFailed"
        retryTimer.restart()
      }
      changed()
    })
  }

  Timer {
    id: retryTimer
    interval: 5000
    onTriggered: if (root.saveState === "failed") { root.saveState = "idle"; root._pumpSave() }
  }

  // ---------------------------------------------------------------- helper runner

  function _enqueue(job, cb) {
    job.cb = cb
    _queue.push(job)
    _next()
  }

  function _next() {
    if (_job || _queue.length === 0) return
    _job = _queue.shift()
    _out = ""; _outBytes = 0; _overflow = false; _timedOut = false
    var argv = [pythonCommand, helperPath, _job.cmd]
    if (dataDir !== "") argv.push("--dir", dataDir)
    if (_job.args) argv = argv.concat(_job.args)
    proc.command = argv
    proc.stdinEnabled = _job.stdin !== undefined
    proc.running = true
    deadline.restart()
  }

  // False once the helper has printed more than it ever should; it is ended there.
  function _count(data) {
    _outBytes += data.length
    if (_outBytes <= outputCap) return true
    _overflow = true; proc.signal(9)
    return false
  }

  function _finish(code) {
    deadline.stop()
    var job = _job; _job = null
    var env
    if (_timedOut) env = { ok: false, error: "timeout" }
    else if (_overflow) env = { ok: false, error: "too-big" }
    else {
      try { env = JSON.parse(_out) } catch (e) { env = null }
      if (!env || typeof env.ok !== "boolean") env = { ok: false, error: code === -1 ? "no-helper" : "bad-output" }
    }
    try { job.cb(env) } catch (e) { console.warn("next-task: handler failed: " + e) }
    _next()
  }

  Process {
    id: proc
    stdout: SplitParser {
      splitMarker: ""                    // as it arrives: waiting for a newline would hold any amount
      onRead: function(data) { if (root._count(data)) root._out += data }
    }
    // Read and thrown away, under the same cap: a stream nobody reads piles up in the shell's memory.
    stderr: SplitParser { splitMarker: ""; onRead: function(data) { root._count(data) } }
    onStarted: {
      if (root._job) root._job.started = true
      if (root._job && root._job.stdin !== undefined) { proc.write(root._job.stdin); proc.stdinEnabled = false }
    }
    // A binary that can't be started never emits exited: only running goes back to false.
    onRunningChanged: if (!running && root._job && !root._job.started) root._finish(-1)
    onExited: function(code, status) { root._finish(status === 0 ? code : -1) }
  }

  // The helper has its own 3 s alarm; this is the backstop for a helper that never answers.
  Timer {
    id: deadline
    interval: 4000
    onTriggered: { root._timedOut = true; proc.signal(9) }
  }

  Component.onCompleted: _load()

  ShellIpc {
    target: "mbito.next-task.store"
    function reload(): string { return root.reload() ? "ok" : "busy" }
    function status(): string {
      return JSON.stringify({ loadState: root.loadState, saveState: root.saveState, rev: root.rev,
                              notice: root.notice, errorCode: root.errorCode })
    }
  }
}
