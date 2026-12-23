import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// A task in three steps: name, importance, difficulty. Editing uses the same steps, filled in. The
// draft lives in these properties and nowhere else until the last step hands it to the service.
Item {
  id: root

  property var svc: null
  property var strings: null
  property int zoneHeight: 0
  property int zoneGap: 0

  property int step: 0             // 0 when there is no draft
  property string taskId: ""       // the task being edited
  property string importance: ""
  property string difficulty: ""
  property string problem: ""      // an i18n key
  readonly property bool active: step > 0
  readonly property bool editing: taskId !== ""
  readonly property alias field: nameField

  // Something here would be lost by leaving.
  readonly property bool busy: active && (editing || nameField.text.trim() !== "")

  signal deleteRequested(string id)
  signal severalRequested(string text)

  function begin(task) {
    discard()
    if (task) {
      taskId = task.id
      importance = task.importance
      difficulty = task.difficulty
      nameField.text = task.name
    }
    step = 1
  }
  function discard() {
    step = 0
    taskId = ""; importance = ""; difficulty = ""; problem = ""
    nameField.text = " "           // a change of text is what drops the field's undo history
    nameField.text = ""
  }

  // Leaving step 1 needs a name; `save` ends an edit there and then.
  function submitName(save) {
    if (nameField.text.trim() === "") { problem = "capture.nameMissing"; return }
    problem = ""
    if (save) commit()
    else step = 2
  }
  function pick(rating) {
    problem = ""
    if (step === 2) { importance = rating; step = 3 }
    else if (step === 3) { difficulty = rating; commit() }
  }
  function back() { if (step > 1) { problem = ""; step -= 1 } }

  function commit() {
    var draft = { name: nameField.text, importance: importance, difficulty: difficulty }
    if (editing) draft.id = taskId
    var error = svc ? svc.apply(editing ? "editTask" : "addTask", draft).error || "" : "not-ready"
    if (error === "empty-name") { step = 1; problem = "capture.nameMissing" }
    else if (error === "limit") problem = "capture.full"
    else if (error === "not-ready") problem = !svc ? "error.noService" : svc.errorKey || "focus.opening"
    else discard()                 // saved, or the task is no longer there to edit
  }

  function run(action) {
    if (action === "cancel") discard()
    else if (action === "back") back()
    else if (action === "ratings") submitName(false)
    else if (action === "several") severalRequested(nameField.text)
    else if (action === "delete") { var id = taskId; discard(); deleteRequested(id) }
  }

  // Everything but typing. A held key does its work once: the step it opens must not see it again.
  function handleKey(e) {
    var key = Util.readingKey(e)
    var enter = key === Qt.Key_Return || key === Qt.Key_Enter
    if (key === Qt.Key_Tab || key === Qt.Key_Backtab) return true
    if (e.isAutoRepeat && (enter || step > 1)) return true
    if (key === Qt.Key_Escape) { discard(); return true }
    if (e.modifiers === Qt.AltModifier && key === Qt.Key_Left) { back(); return true }
    if (e.modifiers === Qt.AltModifier && key === Qt.Key_Right) { if (editing && step === 1) run("ratings"); return true }
    if (step === 1) {
      if (enter) submitName(editing)
      return enter
    }
    if (e.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier)) return false
    if (key === Qt.Key_Backspace) { back(); return true }
    return rows.handleKey(e)
  }

  onStepChanged: { rows.reset(); settle.restart() }
  // Steps share places on screen, so the second half of a double click must not answer the next one.
  Timer { id: settle; interval: 250 }

  readonly property int slotHeight: Style.space(38)
  readonly property int slotGap: Style.spacing.md
  // Three rows end where the primary action sits on every other screen; the name field takes the first.
  readonly property int rowsTop: zoneHeight + zoneGap - 2 * (slotHeight + slotGap)

  readonly property int gridHeight: zoneHeight + zoneGap + slotHeight + slotGap + actionRow.height
  implicitHeight: gridHeight + (lastProblem.visible ? Style.spacing.lg + lastProblem.implicitHeight : 0)

  function t(key) { return strings ? strings.t(key) : "" }

  // The arrow keys swap in a right-to-left language (Util.readingKey), so the hints do too.
  readonly property string backArrow: Commons.I18n.rightToLeft ? "\u2192" : "\u2190"
  readonly property string onArrow: Commons.I18n.rightToLeft ? "\u2190" : "\u2192"

  Column {
    width: parent.width
    spacing: Style.spacing.md

    PlainText {
      width: parent.width
      text: root.t(root.editing ? "capture.editStep" : "capture.step").arg(Commons.I18n.formatNumber(Math.max(1, root.step)))
      horizontalAlignment: Text.AlignHCenter
      elide: Text.ElideRight
      opacity: 0.7
    }
    PlainText {
      width: parent.width
      text: root.t(root.step === 2 ? "capture.importance" : root.step === 3 ? "capture.difficulty" : "capture.name")
      font.pixelSize: Style.font.heading
      font.weight: Font.DemiBold
      horizontalAlignment: Text.AlignHCenter
      elide: Text.ElideRight
    }
  }

  // Step 1
  Item {
    visible: root.step < 2
    y: root.rowsTop
    width: parent.width

    TextField {
      id: nameField
      width: parent.width
      height: root.slotHeight
      foreground: Commons.Color.popups.text
      font.pixelSize: Style.font.subtitle
      horizontalAlignment: TextInput.AlignHCenter
      maximumLength: 120           // Model.NAME_MAX
      onTextEdited: root.problem = ""
      Keys.onPressed: function(e) { if (root.handleKey(e)) e.accepted = true }
      Accessible.name: root.t("capture.name")
    }
    PlainText {
      anchors.top: nameField.bottom
      anchors.topMargin: Style.spacing.md
      width: parent.width
      text: root.problem !== "" ? root.t(root.problem)
        : nameField.length >= nameField.maximumLength ? root.t("capture.limit") : ""
      color: root.problem !== "" ? Commons.Color.urgent : Commons.Color.popups.text
      horizontalAlignment: Text.AlignHCenter
      elide: Text.ElideRight
    }
  }
  HoldControl {
    visible: root.step < 2
    y: root.zoneHeight + root.zoneGap
    width: parent.width
    text: root.t(root.editing ? "capture.save" : "capture.next")
    onActivated: if (!settle.running) root.submitName(root.editing)
  }

  // Steps 2 and 3
  RatingRows {
    id: rows
    visible: root.step > 1
    y: root.rowsTop
    width: parent.width
    rowHeight: root.slotHeight
    spacing: root.slotGap
    current: root.step === 2 ? root.importance : root.step === 3 ? root.difficulty : ""
    labels: ({ high: root.t("rating.high"), medium: root.t("rating.medium"), low: root.t("rating.low") })
    hints: root.step === 3
      ? ({})
      : { high: root.t("capture.importanceHigh"), medium: root.t("capture.importanceMedium"), low: root.t("capture.importanceLow") }
    clickable: !settle.running
    onPicked: function(rating) { root.pick(rating) }
  }

  ActionRow {
    id: actionRow
    y: root.zoneHeight + root.zoneGap + root.slotHeight + root.slotGap
    width: parent.width
    actions: root.step > 1
      ? [{ id: "back", text: root.t("capture.back"), key: "Alt+" + root.backArrow }, { id: "cancel", text: root.t("capture.cancel"), key: "Esc" }]
      : root.editing
        ? [{ id: "ratings", text: root.t("capture.changeRatings"), key: "Alt+" + root.onArrow }, { id: "delete", text: root.t("capture.deleteTask") }]
        : [{ id: "several", text: root.t("focus.addSeveral") }, { id: "cancel", text: root.t("capture.cancel"), key: "Esc" }]
    onTriggered: function(action) { if (!settle.running) root.run(action) }
  }

  // The last step can fail too (a full list, tasks still opening); it says so under everything else.
  PlainText {
    id: lastProblem
    visible: root.step > 1 && root.problem !== ""
    y: root.gridHeight + Style.spacing.lg
    width: parent.width
    text: root.problem !== "" ? root.t(root.problem) : ""
    color: Commons.Color.urgent
    horizontalAlignment: Text.AlignHCenter
    wrapMode: Text.Wrap
  }
}
