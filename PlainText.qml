import QtQuick
import qs.Commons
import qs.Commons as Commons

// The only Text in the plugin. Task names are the user's own words, so markup in one is shown, never read.
Text {
  textFormat: Text.PlainText
  color: Commons.Color.popups.text
  font.family: Style.font.family
  font.pixelSize: Style.font.body
}
