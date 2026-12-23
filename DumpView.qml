import QtQuick
import QtQuick.Controls
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

// Several tasks at once: a line each, rated afterwards. Every row is saved as it is added; only the
// line being typed, and a row being edited, are held in memory.
Item {
  id: root

  property var svc: null
  property var strings: null
  property int zoneHeight: 0
  property int zoneGap: 0

  property bool active: false
  readonly property int nameMax: 120
  property string problem: ""      // an i18n key
  property int cursor: -1          // the row picked with the arrows
  property string editId: ""
  property var undo: null          // the reducer's token, as in FocusView
  property var _last: null         // the last line added, for Model.isRepeat
  property string _before: ""      // what the input held before the current change

  readonly property var rows: active && svc && svc.doc && Model.activeProject(svc.doc)
    ? Model.waitingTasks(Model.tasksInProject(svc.doc.tasks, svc.doc.activeProjectId)) : []
  readonly property var names: { var m = {}; rows.forEach(function(t) { m[t.id] = t.name }); return m }
  readonly property bool deleted: undo !== null && !!svc && svc.ready && svc.rev === undo.rev
  readonly property bool busy: active && (editId !== "" || input.text.trim() !== "")
  readonly property Item field: editId !== "" && list.editor ? list.editor : input

  signal rateRequested()

  // `text` becomes the first row.
  function begin(text) {
    discard()
    active = true
    settle.restart()
    if (text.trim() !== "") { setInput(text); commitLine() }
    showEnd()
  }
  function discard() {
    active = false
    problem = ""; cursor = -1; editId = ""; _last = null
    dropUndo()
    clearInput()
  }
  function dropUndo() { undoTimer.stop(); undo = null }
  function setInput(text) { input.text = text; _before = text }
  function clearInput() { setInput(" "); setInput("") }     // a change of text drops the field's own undo history
  function showEnd() { Qt.callLater(function() { list.positionViewAtEnd() }) }

  function blame(error) {
    problem = error === "cap" ? "dump.full" : error === "limit" ? "capture.full"
      : !svc ? "error.noService" : svc.errorKey || "focus.opening"
  }

  // True when nothing is left to add.
  function add(lines, raw) {
    var now = Date.now()
    if (Model.isRepeat(_last, raw, now)) { _last = { text: raw, at: now }; clearInput(); return true }
    var r = svc ? svc.apply("addWaitingTasks", { names: lines }) : { error: "not-ready" }
    if (r.error) { blame(r.error); return false }
    _last = { text: raw, at: now }
    problem = r.capped ? "dump.capped" : ""
    cursor = -1
    clearInput()
    showEnd()
    return true
  }
  function commitLine() { return input.text.trim() === "" || add([input.text], input.text) }

  // Typing, or a paste. More than one line is added at once; a single line only fills the input.
  function edited() {
    problem = ""; cursor = -1
    var text = input.text
    if (text.length >= input.maximumLength) { setInput(_before); problem = "dump.tooMuch"; return }
    if (Model.hasLines(text)) {
      var before = _before
      var lines = Model.splitLines(text)
      if (lines.length > 1) { if (!add(lines, text)) setInput(before) }
      else setInput(lines.length === 1 ? lines[0] : before)
    } else if (text.length > nameMax) {
      var at = input.cursorPosition
      setInput(Model.cleanName(text))
      input.cursorPosition = Math.min(at, input.length)
    } else _before = text
  }

  function startEdit(id) {
    if (editId !== "" && !commitEdit()) return
    if (names[id] === undefined) return    // emptying the last one can take a row away
    problem = ""
    cursor = rows.findIndex(function(t) { return t.id === id })
    editId = id
  }
  function stopEdit() { editId = ""; cursor = -1; problem = "" }
  // True when no edit is left open. An emptied row is deleted.
  function commitEdit() {
    if (editId === "") return true
    var id = editId, name = list.editor ? list.editor.text : names[id]
    if (name.trim() === "") { deleteRow(id); return true }
    if (name !== names[id] && names[id] !== undefined) {
      var r = svc.apply("renameTask", { id: id, name: name })
      if (r.error === "empty-name") { deleteRow(id); return true }
      if (r.error && r.error !== "no-such-task") { blame(r.error); return false }
    }
    stopEdit()
    return true
  }
  function deleteRow(id) {
    stopEdit()
    var r = svc.apply("deleteTask", { id: id })
    if (r.error || !r.undo) return
    undo = r.undo
    undoTimer.restart()
  }

  function next() {
    if (!commitEdit() || !commitLine()) return
    if (rows.length === 0) problem = "dump.empty"
    else if (svc && svc.ready) rateRequested()
    else blame("not-ready")
  }

  function run(action) {
    var row = editId !== "" ? editId : cursor >= 0 && cursor < rows.length ? rows[cursor].id : ""
    if (action === "back") discard()
    else if (action === "cancel") stopEdit()
    else if (action === "undo") { if (deleted) { var u = undo; dropUndo(); svc.apply("undoDelete", u) } }
    else if (row === "") return
    else if (action === "edit") startEdit(row)
    else if (action === "delete") deleteRow(row)
  }

  // Everything but typing, from the input and from a row's editor alike.
  function handleKey(e) {
    var key = Util.readingKey(e)
    var editing = editId !== ""
    if (key === Qt.Key_Tab || key === Qt.Key_Backtab) return true
    if (key === Qt.Key_Return || key === Qt.Key_Enter) {
      if (e.isAutoRepeat) return true
      if (e.modifiers & Qt.ControlModifier) next()
      else if (editing) commitEdit()
      else commitLine()
      return true
    }
    if (key === Qt.Key_Escape) { if (!e.isAutoRepeat) run(editing ? "cancel" : "back"); return true }
    if (editing) return false
    if (key === Qt.Key_Up || key === Qt.Key_Down) {
      if (rows.length === 0) return true
      // Down past the last row is back at the input, which sits below it.
      if (key === Qt.Key_Up) cursor = cursor < 0 ? rows.length - 1 : Math.max(0, cursor - 1)
      else if (cursor >= 0) cursor = cursor + 1 < rows.length ? cursor + 1 : -1
      return true
    }
    if (e.isAutoRepeat) return false
    if (key === Qt.Key_Z && e.modifiers === Qt.ControlModifier && deleted) { run("undo"); return true }
    if (cursor < 0) return false
    if (key === Qt.Key_F2) { run("edit"); return true }
    if (key === Qt.Key_Delete) { run("delete"); return true }
    return false
  }

  Timer { id: undoTimer; interval: 5000; onTriggered: root.undo = null }
  // As in CaptureView: a double click must not also press what the first one put under the pointer.
  Timer { id: settle; interval: 250 }

  readonly property int slotHeight: Style.space(38)
  readonly property int slotGap: Style.spacing.md
  // With no rows this is the first step of capture. Rows push everything below them down.
  readonly property int rowsTop: zoneHeight + zoneGap - 2 * (slotHeight + slotGap)
  readonly property int listSpace: rows.length > 0 ? list.height + slotGap : 0
  implicitHeight: zoneHeight + zoneGap + listSpace + slotHeight + slotGap + actionRow.height

  function t(key) { return strings ? strings.t(key) : "" }

  // Clicking away from a row being edited keeps the change.
  MouseArea { anchors.fill: parent; onPressed: root.commitEdit() }

  Column {
    width: parent.width
    spacing: Style.spacing.md

    PlainText {
      width: parent.width
      text: root.t("dump.title")
      horizontalAlignment: Text.AlignHCenter
      elide: Text.ElideRight
      opacity: 0.7
    }
    PlainText {
      width: parent.width
      text: root.t("capture.name")
      font.pixelSize: Style.font.heading
      font.weight: Font.DemiBold
      horizontalAlignment: Text.AlignHCenter
      elide: Text.ElideRight
    }
  }

  ListView {
    id: list
    readonly property Item editor: currentItem ? currentItem.editor : null
    visible: count > 0
    y: root.rowsTop
    width: parent.width
    height: Math.min(contentHeight, Style.space(160))
    clip: true
    boundsBehavior: Flickable.StopAtBounds
    interactive: contentHeight > height
    ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

    // By id, so that a change keeps the scroll position and the row being edited.
    model: ScriptModel { values: root.rows.map(function(t) { return t.id }) }
    currentIndex: root.cursor
    highlightFollowsCurrentItem: false
    onCurrentIndexChanged: if (currentIndex >= 0) positionViewAtIndex(currentIndex, ListView.Contain)

    delegate: CursorSurface {
      id: row
      required property string modelData
      required property int index
      readonly property bool editing: root.editId === modelData
      readonly property alias editor: editorLoader.item
      width: ListView.view.width
      height: Math.max(Style.space(32), label.implicitHeight + Style.spacing.md * 2)
      foreground: Commons.Color.popups.text
      hasCursor: !editing && (root.cursor === index || rowMouse.containsMouse)

      PlainText {
        id: label
        visible: !row.editing
        anchors.verticalCenter: parent.verticalCenter
        x: Style.spacing.rowPaddingX
        width: parent.width - 2 * x
        text: root.names[row.modelData] || ""
        font.pixelSize: Style.font.subtitle
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
        maximumLineCount: 2
        elide: Text.ElideRight
      }
      MouseArea {
        id: rowMouse
        anchors.fill: parent
        enabled: !row.editing
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        onClicked: if (!settle.running) root.startEdit(row.modelData)
      }
      Loader {
        id: editorLoader
        anchors.fill: parent
        active: row.editing
        sourceComponent: TextField {
          foreground: Commons.Color.popups.text
          font.pixelSize: Style.font.subtitle
          horizontalAlignment: TextInput.AlignHCenter
          maximumLength: root.nameMax
          Component.onCompleted: { text = root.names[root.editId] || ""; selectAll() }
          Keys.onPressed: function(e) { if (root.handleKey(e)) e.accepted = true }
          Accessible.name: root.t("dump.editRow")
        }
      }
      Accessible.role: Accessible.Button
      Accessible.name: label.text
    }
  }

  TextField {
    id: input
    y: root.rowsTop + root.listSpace
    width: parent.width
    height: root.slotHeight
    foreground: Commons.Color.popups.text
    font.pixelSize: Style.font.subtitle
    horizontalAlignment: TextInput.AlignHCenter
    placeholderText: root.strings ? root.strings.t("dump.placeholder") : ""
    maximumLength: 65536           // room for a long paste; edited() cuts each line
    onTextEdited: root.edited()
    onPressed: root.commitEdit()
    Keys.onPressed: function(e) { if (root.handleKey(e)) e.accepted = true }
    Accessible.name: root.t("capture.name")
  }
  PlainText {
    id: message
    readonly property bool failed: root.problem === "" && !root.deleted && !!root.svc && root.svc.notice === "saveFailed"
    readonly property bool atLimit: input.length >= root.nameMax || (list.editor !== null && list.editor.length >= root.nameMax)
    readonly property string note: Model.waitingNote(root.rows.length)
    anchors.top: input.bottom
    anchors.topMargin: Style.spacing.md
    width: parent.width
    text: root.t(root.problem !== "" ? root.problem : root.deleted ? "focus.deleted" : failed ? "notice.saveFailed"
      : atLimit ? "capture.limit" : note === "lots" ? "dump.lots" : "dump.plenty")
    visible: root.problem !== "" || root.deleted || failed || atLimit || note !== ""
    color: failed || (root.problem !== "" && root.problem !== "dump.capped") ? Commons.Color.urgent : Commons.Color.popups.text
    horizontalAlignment: Text.AlignHCenter
    wrapMode: Text.Wrap
    maximumLineCount: 2
    elide: Text.ElideRight
  }

  HoldControl {
    y: root.zoneHeight + root.zoneGap + root.listSpace
    width: parent.width
    text: root.t("capture.next")
    onActivated: if (!settle.running) root.next()
  }

  ActionRow {
    id: actionRow
    y: root.zoneHeight + root.zoneGap + root.listSpace + root.slotHeight + root.slotGap
    width: parent.width
    actions: root.editId !== ""
      ? [{ id: "delete", text: root.t("dump.deleteRow") }, { id: "cancel", text: root.t("capture.cancel"), key: "Esc" }]
      : root.cursor >= 0
        ? [{ id: "edit", text: root.t("dump.editRow"), key: "F2" }, { id: "delete", text: root.t("dump.deleteRow"), key: "Del" }]
        : (root.deleted ? [{ id: "undo", text: root.t("focus.undo"), key: "Ctrl+Z" }] : [])
          .concat([{ id: "back", text: root.t("capture.back"), key: "Esc" }])
    onTriggered: function(action) {
      if (settle.running) return
      settle.restart()
      root.run(action)
    }
  }
}
