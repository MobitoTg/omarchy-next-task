import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// High, Medium, Low. One highlight at a time, shared by keyboard and pointer. Nothing is highlighted
// until an arrow or the pointer moves, so a second Enter can't rate a task by accident.
Column {
  id: root
  property var labels: ({})        // { high, medium, low }
  property var hints: ({})
  property string current: ""      // the rating the task already has
  property int cursor: -1
  property bool clickable: true
  property real rowHeight: Style.space(38)
  readonly property var ratings: ["high", "medium", "low"]
  signal picked(string rating)

  function reset() { cursor = ratings.indexOf(current) }
  onCurrentChanged: reset()

  // True when the key was one of ours.
  function handleKey(e) {
    var i = [Qt.Key_1, Qt.Key_2, Qt.Key_3].indexOf(e.key)
    if (i < 0) i = [Qt.Key_H, Qt.Key_M, Qt.Key_L].indexOf(e.key)
    if (i >= 0) { picked(ratings[i]); return true }
    if (e.key === Qt.Key_Down || e.key === Qt.Key_Up) {
      var down = e.key === Qt.Key_Down
      cursor = cursor < 0 ? (down ? 0 : 2) : Math.max(0, Math.min(2, cursor + (down ? 1 : -1)))
      return true
    }
    if (e.key === Qt.Key_Return || e.key === Qt.Key_Enter || e.key === Qt.Key_Space) {
      if (cursor >= 0) picked(ratings[cursor])
      return true
    }
    return false
  }

  spacing: Style.spacing.md

  Repeater {
    model: root.ratings
    CursorSurface {
      id: row
      required property string modelData
      required property int index
      width: root.width
      height: root.rowHeight
      foreground: Commons.Color.popups.text
      bordered: true
      hasCursor: root.cursor === index
      current: root.current === modelData

      PlainText {
        anchors.left: parent.left
        anchors.leftMargin: Style.spacing.rowPaddingX
        anchors.verticalCenter: parent.verticalCenter
        text: root.labels[row.modelData] || ""
        font.pixelSize: Style.font.subtitle
      }
      PlainText {
        anchors.right: parent.right
        anchors.rightMargin: Style.spacing.rowPaddingX
        anchors.verticalCenter: parent.verticalCenter
        text: root.hints[row.modelData] || ""
        opacity: 0.7
      }
      MouseArea {
        anchors.fill: parent
        hoverEnabled: true
        cursorShape: Qt.PointingHandCursor
        // Position, not entry: rows appearing under a resting pointer must not take the highlight.
        onPositionChanged: root.cursor = row.index
        onClicked: if (root.clickable) root.picked(row.modelData)
      }
      Accessible.role: Accessible.Button
      Accessible.name: (root.labels[row.modelData] || "") + (root.hints[row.modelData] ? ". " + root.hints[row.modelData] : "")
    }
  }
}
