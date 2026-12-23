import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

// Rates the waiting tasks one after another: importance, then difficulty. Each task is saved with its
// second answer, so leaving part way loses nothing.
Item {
  id: root

  property var svc: null
  property var strings: null
  property int zoneHeight: 0
  property int zoneGap: 0

  property var run: null           // see Model.startRun
  property string problem: ""      // an i18n key
  readonly property bool active: run !== null
  readonly property bool second: active && run.importance !== ""
  readonly property bool canUndo: active && (second || run.at > 0)
  readonly property var task: active && svc && svc.doc
    ? svc.doc.tasks.filter(function(t) { return t.id === root.run.ids[root.run.at] })[0] || null : null

  function begin() { discard(); run = svc && svc.ready ? Model.startRun(svc.doc) : null; turn() }
  function discard() { run = null; problem = "" }
  function turn() { rows.reset(); settle.restart() }

  // Applies a step's change, then takes the step. A task that is gone ends the run.
  function step(next, op, args) {
    var error = args ? svc.apply(op, args).error || "" : ""
    if (error === "no-such-task") { discard(); return }
    if (error !== "") { problem = svc.errorKey || "focus.opening"; return }
    problem = ""
    run = next
    turn()
  }
  function pick(rating) { var r = Model.answerRun(run, rating); step(r.run, "rateWaitingTask", r.rate) }
  function undo() { var r = Model.undoRun(run); if (r) step(r.run, "unrateTask", r.unrate) }
  function act(action) { if (action === "undo") undo(); else discard() }

  function handleKey(e) {
    var key = Util.readingKey(e)
    if (e.isAutoRepeat || key === Qt.Key_Tab || key === Qt.Key_Backtab) return true
    if (key === Qt.Key_Escape) { discard(); return true }
    if ((e.modifiers === Qt.ControlModifier && key === Qt.Key_Z) || (e.modifiers === Qt.AltModifier && key === Qt.Key_Left)) {
      undo()
      return true
    }
    if (e.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return false
    if (key === Qt.Key_Backspace) { undo(); return true }
    return rows.handleKey(e)
  }

  // The next question takes this one's place, so the second half of a double click must not answer it.
  Timer { id: settle; interval: 250 }

  readonly property int slotHeight: Style.space(38)
  readonly property int slotGap: Style.spacing.md
  readonly property int rowsTop: zoneHeight + zoneGap - 2 * (slotHeight + slotGap)
  readonly property int gridHeight: zoneHeight + zoneGap + slotHeight + slotGap + actionRow.height
  implicitHeight: gridHeight + (message.visible ? Style.spacing.lg + message.implicitHeight : 0)

  function t(key) { return strings ? strings.t(key) : "" }

  Column {
    width: parent.width
    spacing: Style.spacing.md

    // The position counts this run only. The name goes in last: nothing in it is read as a marker.
    PlainText {
      id: nameLine
      width: parent.width
      text: !root.task ? "" : root.run.ids.length === 1 ? root.task.name
        : root.t("rate.position").arg(Commons.I18n.formatNumber(root.run.at + 1))
          .arg(Commons.I18n.formatNumber(root.run.ids.length)).arg(Model.isolate(root.task.name))
      horizontalAlignment: Text.AlignHCenter
      elide: Text.ElideRight
      opacity: 0.7

      HoverHandler { id: nameHover }
      NameToolTip {
        item: nameLine
        visible: nameHover.hovered && nameLine.truncated && root.active
        text: root.task ? root.task.name : ""
      }
    }
    PlainText {
      width: parent.width
      text: root.t(root.second ? "capture.difficulty" : "capture.importance")
      font.pixelSize: Style.font.heading
      font.weight: Font.DemiBold
      horizontalAlignment: Text.AlignHCenter
      elide: Text.ElideRight
    }
  }

  RatingRows {
    id: rows
    y: root.rowsTop
    width: parent.width
    rowHeight: root.slotHeight
    spacing: root.slotGap
    labels: ({ high: root.t("rating.high"), medium: root.t("rating.medium"), low: root.t("rating.low") })
    hints: root.second
      ? ({})
      : { high: root.t("capture.importanceHigh"), medium: root.t("capture.importanceMedium"), low: root.t("capture.importanceLow") }
    clickable: !settle.running
    onPicked: function(rating) { root.pick(rating) }
  }

  ActionRow {
    id: actionRow
    y: root.zoneHeight + root.zoneGap + root.slotHeight + root.slotGap
    width: parent.width
    actions: (root.canUndo ? [{ id: "undo", text: root.t("focus.undo"), key: "Ctrl+Z" }] : [])
      .concat([{ id: "later", text: root.t("rate.later"), key: "Esc" }])
    onTriggered: function(action) { if (!settle.running) root.act(action) }
  }

  PlainText {
    id: message
    readonly property string code: root.problem !== "" ? root.problem
      : root.svc && root.svc.notice === "saveFailed" ? "notice.saveFailed" : ""
    visible: code !== ""
    y: root.gridHeight + Style.spacing.lg
    width: parent.width
    text: code !== "" ? root.t(code) : ""
    color: Commons.Color.urgent
    horizontalAlignment: Text.AlignHCenter
    wrapMode: Text.Wrap
  }
}
