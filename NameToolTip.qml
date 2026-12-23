import QtQuick
import qs.Ui

// The full name of a cut-off task. The shell's tooltip wraps between words only, so a long link
// would run out of its box: this one also breaks inside a word.
PanelToolTip {
  id: root
  required property var item
  x: 0
  width: item.width
  Component.onCompleted: contentItem.wrapMode = Text.Wrap
}
