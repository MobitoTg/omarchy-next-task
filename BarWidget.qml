import QtQuick
import Quickshell
import Quickshell.Hyprland
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

// The current task on the bar. It opens the panel and never completes anything itself.
// One of these exists per monitor; they share the Service.
BarWidget {
  id: root
  moduleName: "mbito.next-task"
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  readonly property var svc: bar && bar.shell ? bar.shell.serviceFor("mbito.next-task") : null
  readonly property var task: svc && svc.focusInfo ? svc.focusInfo.top : null
  readonly property bool showName: setting("showName", true) !== false
  readonly property string failure: !svc ? "" : svc.errorKey !== "" ? svc.errorKey
    : svc.notice === "saveFailed" ? "notice.saveFailed" : ""

  readonly property string icon: "\u{F04FE}"

  // Panel contract: the bar looks for open/close/opened on the widget itself.
  readonly property bool opened: panelLoader.item ? panelLoader.item.opened === true : false
  readonly property bool popoutSwitchClosing: panelLoader.item ? panelLoader.item.popoutSwitchClosing === true : false
  readonly property real openPanelIndicatorWidth: named.visible ? named.width : 0
  function open() { if (panelLoader.item) panelLoader.item.open() }
  function close() { if (panelLoader.item) panelLoader.item.close() }
  function capture() { if (panelLoader.item) panelLoader.item.capture() }
  function dump() { if (panelLoader.item) panelLoader.item.dump() }
  function rate() { if (panelLoader.item) panelLoader.item.rate() }
  function closeForPopoutSwitch() { if (panelLoader.item) panelLoader.item.closeForPopoutSwitch() }

  // A shell command reaches the first monitor's widget, whichever monitor is in use, so that one
  // passes it to the widget on the focused monitor.
  function copies() { return bar ? bar.moduleWidgets(moduleName) : [root] }
  function openCopy() { return copies().filter(function(w) { return w.opened })[0] || null }
  function focusedCopy() {
    var monitor = Hyprland.focusedMonitor
    var name = monitor ? monitor.name : ""
    return copies().filter(function(w) { return w.screenName === name })[0] || openCopy() || root
  }
  readonly property string screenName: QsWindow.window && QsWindow.window.screen ? QsWindow.window.screen.name : ""

  ShellIpc {
    target: "mbito.next-task"
    function open(): void { root.focusedCopy().open() }
    function close(): void { var w = root.openCopy(); if (w) w.close() }
    function toggle(): void { var w = root.openCopy(); if (w) w.close(); else root.focusedCopy().open() }
    function capture(): void { root.focusedCopy().capture() }
    function dump(): void { root.focusedCopy().dump() }
    function reload(): string { return root.svc && root.svc.reload() ? "ok" : "busy" }
  }

  // Hides the name, for sharing a screen. Set here first so the label changes on the click itself.
  function toggleName() {
    var entry = { id: moduleName }
    for (var key in settings) if (key !== "id") entry[key] = settings[key]
    entry.showName = !showName
    settings = entry
    if (bar && bar.shell) bar.shell.updateEntryInline(moduleName, entry)
  }

  function injectPanel() {
    var p = panelLoader.item
    if (!p) return
    p.bar = root.bar
    p.settings = root.settings
    p.anchorItem = button
    p.hostWidget = root
  }
  onBarChanged: injectPanel()
  onSettingsChanged: injectPanel()

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  Loader {
    id: panelLoader
    source: Qt.resolvedUrl("Panel.qml")
    visible: false
    onLoaded: { item.svc = Qt.binding(function() { return root.svc }); root.injectPanel() }
  }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    active: root.failure !== ""
    text: root.icon
    // The button centers an icon or text, not both in one label: the icon's font makes the line
    // taller and drops the name below its neighbours. With a name, the two are drawn apart below.
    readonly property string name: root.task && root.showName && !root.vertical
      ? Model.isolate(Model.truncateLabel(root.task.name, Model.clampMaxChars(root.setting("maxChars", 32)))) : ""
    labelVisible: name === ""
    fixedWidth: name === "" ? -1 : Math.round(named.width + scaledHorizontalMargin * 2)
    // The bar's tooltip is shared with every widget, so a name goes in with its markup made harmless.
    tooltipText: root.failure !== "" ? strings.t(root.failure)
      : root.task ? Model.fold(Model.inert(root.task.name), 48) + "\n" + strings.t("bar.holdHint")
      : root.svc && root.svc.focusInfo ? strings.t("focus." + root.svc.focusInfo.state)
      : ""
    onPressed: function(b) {
      if (b === Qt.RightButton) root.capture()
      else if (b === Qt.MiddleButton) root.toggleName()
      else if (root.opened) root.close()
      else if (root.svc && root.svc.focusInfo && root.svc.focusInfo.state === "zeroWaiting") root.rate()
      else root.open()
    }

    Item {
      id: named
      visible: button.name !== ""
      readonly property color ink: button.active ? button.activeColor : button.foreground
      width: nameLabel.x + nameLabel.implicitWidth
      height: Style.bar.iconCanvas
      x: (button.width - width) / 2
      y: (button.height - height) / 2
      scale: button.pressScale

      OpticalGlyph {
        id: glyph
        width: Style.bar.iconCanvas
        height: Style.bar.iconCanvas
        text: root.icon
        fontFamily: button.fontFamily
        fontSize: button.fontSize
        paintedSize: Style.bar.iconSize
        color: named.ink
      }
      PlainText {
        id: nameLabel
        x: glyph.width + Style.space(6)
        // Centers the height of the figures, as the shell's own labels do.
        y: Math.round(parent.height / 2 - baselineOffset + figures.tightBoundingRect.height / 200)
        text: button.name
        color: named.ink
        font.family: button.fontFamily
        font.pixelSize: button.fontSize
        renderType: Text.NativeRendering
      }
      TextMetrics {
        id: figures
        font.family: button.fontFamily
        font.pixelSize: button.fontSize * 100
        text: "0"
      }
    }
  }
}
