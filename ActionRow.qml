import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// The quiet actions under the primary one: equal widths, so any number of them stays symmetrical.
// actions: [{ id, text, key }]; `key` is shown on hover.
Row {
  id: root
  property var actions: []
  property bool focusable: false
  signal triggered(string action)

  spacing: Style.spacing.md
  height: Style.spacing.controlHeight

  Repeater {
    model: root.actions
    Button {
      required property var modelData
      width: (root.width - root.spacing * (root.actions.length - 1)) / root.actions.length
      height: root.height
      text: modelData.text
      focusable: root.focusable
      foreground: Commons.Color.popups.text
      fontSize: Style.font.body
      onClicked: root.triggered(modelData.id)

      // Below the row: Button's own tooltip opens upwards, over the primary action.
      HoverHandler { id: hover }
      PanelToolTip {
        visible: hover.hovered && !!parent.modelData.key
        text: parent.modelData.key || ""
        x: (parent.width - width) / 2
        y: parent.height + Style.spacing.sm
      }
    }
  }
}
