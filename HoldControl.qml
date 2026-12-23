import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// The primary action. It is the same bar in the same place on every screen: held for 600 ms when it
// completes a task (`hold`), an ordinary button otherwise. Keys arrive through press() and release();
// callers drop auto-repeat first.
BorderSurface {
  id: root

  property string text: ""
  property string tapHint: ""      // shown after a tap too short to be a hold
  property bool hold: false
  readonly property bool holding: holdTimer.running
  readonly property bool acking: ackTimer.running

  onHoldChanged: hintTimer.stop()

  signal pressStarted()
  signal activated()

  readonly property int holdMs: 600
  readonly property int tapMs: 200
  readonly property int ackMs: 400
  property real _pressedAt: 0
  property bool _armed: false      // the pointer went down on a plain button, so its click counts

  function press() {
    if (acking || holding) return
    hintTimer.stop()
    if (!hold) { activated(); return }
    _pressedAt = Date.now()
    pressStarted()
    holdTimer.restart()
  }
  function release() {
    if (!holding) return
    var tapped = Date.now() - _pressedAt < tapMs
    cancel()
    if (tapped) hintTimer.restart()
  }
  function cancel() { holdTimer.stop() }
  function reset() { cancel(); hintTimer.stop(); ackTimer.stop(); _armed = false }

  implicitHeight: Style.space(38)
  radius: Style.cornerRadius
  color: mouse.pressed && !hold ? Style.pressedFillFor(Commons.Color.popups.text, Commons.Color.accent)
    : mouse.containsMouse ? Style.hoverFillFor(Commons.Color.popups.text, Commons.Color.accent)
    : Style.normalFillFor(Commons.Color.popups.text, Commons.Color.accent)
  borderSpec: Border.controlSpec("normal", Commons.Color.popups.text, Commons.Color.accent)

  // The timers decide; the sweep only shows. With animations off it is simply not drawn.
  Timer {
    id: holdTimer
    interval: root.holdMs
    onTriggered: { ackTimer.restart(); root.activated() }
  }
  Timer { id: hintTimer; interval: 1200 }
  Timer { id: ackTimer; interval: root.ackMs }

  Rectangle {
    id: sweep
    visible: !root.acking
    property real progress: 0
    anchors { left: parent.left; top: parent.top; bottom: parent.bottom; margins: 1 }
    width: (parent.width - 2) * progress
    radius: Math.max(0, Style.cornerRadius - 1)
    color: Style.selectionFillFor(Commons.Color.accent, Commons.Color.accent)
    states: State {
      name: "holding"; when: root.holding && !Style.reduceMotion
      PropertyChanges { target: sweep; progress: 1 }
    }
    transitions: [
      Transition { to: "holding"; NumberAnimation { property: "progress"; duration: Style.duration(root.holdMs) } },
      Transition { from: "holding"; NumberAnimation { property: "progress"; duration: Style.duration(120); easing.type: Easing.OutCubic } }
    ]
  }

  PlainText {
    anchors.fill: parent
    anchors.leftMargin: Style.spacing.controlPaddingX
    anchors.rightMargin: Style.spacing.controlPaddingX
    horizontalAlignment: Text.AlignHCenter
    verticalAlignment: Text.AlignVCenter
    elide: Text.ElideRight
    visible: !root.acking
    text: hintTimer.running ? root.tapHint : root.text
    font.pixelSize: Style.font.subtitle
  }

  PlainText {
    id: check
    anchors.centerIn: parent
    visible: root.acking
    text: "\u{F012C}"
    color: Commons.Color.accent
    font.pixelSize: Style.font.iconLarge
    SequentialAnimation {
      running: root.acking && !Style.reduceMotion
      ParallelAnimation {
        NumberAnimation { target: check; property: "opacity"; from: 0; to: 1; duration: Style.duration(120); easing.type: Easing.OutCubic }
        NumberAnimation { target: check; property: "scale"; from: 0.95; to: 1; duration: Style.duration(120); easing.type: Easing.OutCubic }
      }
      PauseAnimation { duration: Style.duration(160) }
      NumberAnimation { target: check; property: "opacity"; to: 0; duration: Style.duration(120); easing.type: Easing.OutCubic }
      onStopped: { check.opacity = 1; check.scale = 1 }
    }
  }

  MouseArea {
    id: mouse
    anchors.fill: parent
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    onPressed: { root._armed = !root.hold && !root.acking; if (root.hold) root.press() }
    onReleased: root.release()
    onCanceled: { root._armed = false; root.cancel() }
    onContainsMouseChanged: if (pressed && !containsMouse) root.cancel()
    onClicked: if (root._armed && !root.hold) { root._armed = false; root.press() }
  }

  Accessible.role: Accessible.Button
  Accessible.name: root.text
}
