import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

// The one task, or the line that stands in for it. The task zone has a fixed height, so the primary
// action never moves from one state to the next.
Item {
  id: root

  property var svc: null
  property var strings: null
  property int zoneHeight: 0
  property int zoneGap: 0

  signal captureRequested()
  signal editRequested(var task)
  signal severalRequested()
  signal rateRequested()

  // `undo` is the reducer's token; it stops being valid the moment anything else changes the list.
  property var undo: null
  property string _heldId: ""

  readonly property var info: svc ? svc.focusInfo : null
  property bool slow: false        // loading long enough to say so
  readonly property var task: info ? info.top : null
  readonly property string taskId: task ? task.id : ""
  readonly property bool deleted: undo !== null && !!svc && svc.ready && svc.rev === undo.rev

  // loading | error | deleted | active | zero
  readonly property string view: !svc ? (slow ? "error" : "loading")
    : svc.loadState === "loading" ? "loading"
    : !svc.ready ? "error"
    : deleted ? "deleted"
    : task ? "active" : "zero"

  readonly property string line: {
    if (!strings) return ""
    if (view === "deleted") return strings.t("focus.deleted")
    if (view === "zero") return info ? strings.t("focus." + info.state) : ""
    if (view === "error") return strings.t(svc ? svc.errorKey : "error.noService")
    if (view === "loading" && slow) return strings.t("focus.opening")
    return ""
  }
  readonly property bool waiting: !!info && info.waiting > 0
  // What the primary bar does: hold | add | rate | undo | fresh | again | ""
  readonly property string primary: view === "active" ? "hold"
    : view === "zero" ? (waiting ? "rate" : "add")
    : view === "deleted" ? "undo"
    : view === "error" && svc && svc.canStartFresh ? "fresh"
    : view === "error" && svc && svc.loadState === "error" ? "again" : ""

  readonly property var actions: {
    if (!strings) return []
    if (view === "zero" && waiting) return [{ id: "add", text: strings.t("focus.addTask"), key: "A" }]
    if (view === "zero" && info && info.state === "zeroNew") return [{ id: "several", text: strings.t("focus.addSeveral"), key: "S" }]
    if (view !== "active") return []
    var out = []
    if (info.canDefer) out.push({ id: "defer", text: strings.t("focus.notNow"), key: "N" })
    out.push({ id: "edit", text: strings.t("focus.edit"), key: "E" })
    out.push({ id: "add", text: strings.t("focus.addTask"), key: "A" })
    return out
  }

  readonly property bool showPath: view === "error" && !!svc && svc.loadState !== "newer" && svc.errorCode !== "no-helper"

  // The task on screen when the gesture began is the only one it can act on.
  onTaskIdChanged: holdBar.cancel()
  onViewChanged: holdBar.cancel()

  function reset() { holdBar.reset(); dropUndo() }
  function cancelHold() { holdBar.cancel() }
  function dropUndo() { undoTimer.stop(); undo = null }

  function run(action) {
    if (action === "add") { if (view === "active" || view === "zero" || view === "deleted") { dropUndo(); captureRequested() } }
    else if (action === "several") { if (view === "active" || (info && info.state === "zeroNew")) severalRequested() }
    else if (action === "rate") { if (waiting && (view === "active" || view === "zero")) rateRequested() }
    else if (action === "undo") { if (deleted) { var u = undo; dropUndo(); svc.apply("undoDelete", u) } }
    else if (action === "fresh") svc.startFresh()
    else if (action === "again") svc.reload()
    else if (view !== "active") return
    else if (action === "defer") { if (info.canDefer) svc.apply("deferTask", { id: taskId, requireTop: true }) }
    else if (action === "edit") editRequested(task)
    else if (action === "delete") deleteTask(taskId)
  }
  function deleteTask(id) {
    var r = svc.apply("deleteTask", { id: id, requireTop: true })
    if (r.error || !r.undo) return
    undo = r.undo
    undoTimer.restart()
  }

  function handleKey(e) {
    if (e.key === Qt.Key_Return || e.key === Qt.Key_Enter || e.key === Qt.Key_Space) {
      if (!e.isAutoRepeat && primary !== "") holdBar.press()
      return true
    }
    if (e.isAutoRepeat) return false
    if (e.key === Qt.Key_Z && e.modifiers === Qt.ControlModifier) { run("undo"); return true }
    if (e.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return false
    var action = e.key === Qt.Key_N ? "defer" : e.key === Qt.Key_E ? "edit" : e.key === Qt.Key_A ? "add"
      : e.key === Qt.Key_S ? "several" : e.key === Qt.Key_R ? "rate" : e.key === Qt.Key_Delete ? "delete" : ""
    if (action === "") return false
    run(action)
    return true
  }
  function handleRelease(e) {
    if (e.isAutoRepeat) return
    if (e.key === Qt.Key_Return || e.key === Qt.Key_Enter || e.key === Qt.Key_Space) holdBar.release()
  }

  readonly property bool _waiting: visible && (!svc || svc.loadState === "loading")
  on_WaitingChanged: if (!_waiting) slow = false
  Timer { interval: 600; running: root._waiting && !root.slow; onTriggered: root.slow = true }

  Timer { id: undoTimer; interval: 5000; onTriggered: root.undo = null }

  implicitHeight: body.implicitHeight

  Column {
    id: body
    width: parent.width

    Item {
      width: parent.width
      height: root.zoneHeight

      // The task
      Column {
        visible: root.view === "active"
        anchors.centerIn: parent
        width: parent.width
        spacing: Style.spacing.lg

        PlainText {
          id: taskName
          width: parent.width
          text: root.task ? root.task.name : ""
          font.pixelSize: Style.fontPx(1.667)
          font.weight: Font.DemiBold
          lineHeight: 1.1
          horizontalAlignment: Text.AlignHCenter
          wrapMode: Text.Wrap
          maximumLineCount: 3
          elide: Text.ElideRight

          HoverHandler { id: nameHover }
          NameToolTip {
            item: taskName
            visible: nameHover.hovered && taskName.truncated && root.view === "active"
            text: taskName.text
          }
        }
        PlainText {
          width: parent.width
          text: root.task && root.strings ? root.strings.t("focus.ratings")
            .arg(root.strings.t("rating." + root.task.importance)).arg(root.strings.t("rating." + root.task.difficulty)) : ""
          horizontalAlignment: Text.AlignHCenter
          elide: Text.ElideRight
          opacity: 0.7
        }
      }

      // The line in its place
      Column {
        visible: root.line !== ""
        anchors.centerIn: parent
        width: parent.width
        spacing: Style.spacing.lg

        PlainText {
          width: parent.width
          text: root.line
          font.pixelSize: root.view === "error" ? Style.font.title : Style.font.heading
          horizontalAlignment: Text.AlignHCenter
          wrapMode: Text.Wrap
          lineHeight: 1.15
        }
        PlainText {
          visible: root.showPath
          width: parent.width
          text: root.svc ? root.svc.filePathShown : ""
          horizontalAlignment: Text.AlignHCenter
          wrapMode: Text.Wrap
          maximumLineCount: 2
          elide: Text.ElideRight
          opacity: 0.7
        }
      }
    }

    Item { width: 1; height: root.zoneGap; visible: holdBar.visible }

    HoldControl {
      id: holdBar
      visible: root.primary !== "" || acking
      width: parent.width
      hold: root.primary === "hold"
      text: !root.strings ? "" : root.primary === "hold" ? root.strings.t("focus.hold")
        : root.primary === "add" ? root.strings.t("focus.addTask")
        : root.primary === "rate" ? root.strings.t("focus.rateTasks")
        : root.primary === "undo" ? root.strings.t("focus.undo")
        : root.primary === "fresh" ? root.strings.t("error.startFresh")
        : root.primary === "again" ? root.strings.t("error.tryAgain") : ""
      tapHint: root.strings ? root.strings.t("focus.pressAndHold") : ""
      onPressStarted: root._heldId = root.taskId
      onActivated: {
        if (root.primary === "hold") root.svc.apply("completeTask", { id: root._heldId, requireTop: true })
        else root.run(root.primary)
      }
    }

    Item { width: 1; height: Style.spacing.md; visible: actionRow.visible }

    ActionRow {
      id: actionRow
      visible: root.actions.length > 0
      width: parent.width
      actions: root.actions
      onTriggered: function(action) { root.run(action) }
    }

    Item { width: 1; height: Style.spacing.xs; visible: rateRow.visible }

    ActionRow {
      id: rateRow
      visible: root.view === "active" && root.waiting
      width: parent.width
      actions: root.strings ? [{ id: "rate", text: root.strings.t("focus.finishRating"), key: "R" }] : []
      onTriggered: function(action) { root.run(action) }
    }

    // Under everything else, so the actions stay where they are when it comes and goes.
    Item {
      id: notice
      readonly property string code: root.svc && root.svc.ready ? root.svc.notice : ""
      visible: code !== ""
      width: parent.width
      height: noticeText.implicitHeight + Style.spacing.lg * 2 + Style.spacing.xs

      PanelSeparator { y: Style.spacing.lg; foreground: Commons.Color.popups.text }
      PlainText {
        id: noticeText
        anchors { left: parent.left; right: parent.right; bottom: parent.bottom }
        text: notice.code !== "" && root.strings ? root.strings.t("notice." + notice.code) : ""
        color: notice.code === "saveFailed" ? Commons.Color.urgent : Commons.Color.popups.text
        horizontalAlignment: Text.AlignHCenter
        wrapMode: Text.Wrap
      }
    }
  }
}
