import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// The panel's host: size, keyboard focus, and closing. BarWidget.qml owns the bar label and hands
// this the button to hang from.
Panel {
  id: root
  moduleName: "mbito.next-task"
  manageIpc: false

  property var anchorItem: null
  property var hostWidget: null    // what the bar knows this panel by
  property var svc: null

  // Every screen shares these, so the primary action never changes place.
  readonly property int zoneHeight: Style.space(128)
  readonly property int zoneGap: Style.spacing.xxl

  Commons.Translations { id: i18n; directory: Qt.resolvedUrl("i18n") }

  // Straight to a screen. Text already typed on the one that is open is kept, and wins.
  function capture() { show(function(c) { if (!c.drafting && !c.dumpBusy) c.capture(null) }) }
  function dump() { show(function(c) { if (!c.draftBusy && !c.dumping) c.dump("") }) }
  function rate() { show(function(c) { c.rate() }) }
  function show(screen) {
    if (!opened) open()
    var c = panel.ensureContent()
    if (c && (!svc || svc.ready || svc.loadState === "loading")) screen(c)
  }

  // Opening always starts from Focus: a quick reopen can beat the fade-out that clears the last visit.
  onOpenedChanged: {
    if (!panel.loadedContent) return
    if (opened) panel.loadedContent.reset()
    else panel.loadedContent.cancelHold()
  }

  KeyboardPanel {
    id: panel
    anchorItem: root.anchorItem
    owner: root.hostWidget || root
    bar: root.bar
    open: root.opened
    focusTarget: panel.loadedContent ? panel.loadedContent.focusItem : null
    contentWidth: panel.fittedContentWidth(Style.space(360))
    contentHeight: panel.fittedContentHeight(panel.loadedContentHeight)
    onVisibleChanged: {
      if (visible || !loadedContent) return
      loadedContent.reset()
      if (root.svc) root.svc.dismissNotice()    // it has been seen
    }

    content: Item {
      id: keys
      anchors.fill: parent
      implicitHeight: screen.implicitHeight
      focus: true

      readonly property bool drafting: captureView.active
      readonly property bool draftBusy: captureView.busy
      readonly property bool dumping: dumpView.active
      readonly property bool dumpBusy: dumpView.busy
      readonly property Item screen: drafting ? captureView : dumping ? dumpView : rateView.active ? rateView : focusView
      // Typing needs the field itself to have the keyboard; its unused keys come back here.
      readonly property Item focusItem: captureView.step === 1 ? captureView.field : dumping ? dumpView.field : keys
      onFocusItemChanged: if (root.opened) focusItem.forceActiveFocus()

      function cancelHold() { focusView.cancelHold() }
      function reset() { focusView.reset(); captureView.discard(); dumpView.discard(); rateView.discard() }
      function capture(task) { reset(); captureView.begin(task) }
      function dump(text) { reset(); dumpView.begin(text) }
      function rate() { reset(); rateView.begin() }

      // Losing the keyboard ends a hold, never a draft: the pointer may only be crossing another window.
      readonly property bool windowActive: Window.active
      onWindowActiveChanged: if (!windowActive) cancelHold()

      Keys.onPressed: function(e) {
        if (!root.opened) return
        if (keys.screen !== focusView) { e.accepted = keys.screen.handleKey(e); return }
        if (e.key === Qt.Key_Escape) root.close()
        else if (e.key === Qt.Key_Tab) root.switchPanel(1)
        else if (e.key === Qt.Key_Backtab) root.switchPanel(-1)
        else if (!focusView.handleKey(e)) return
        e.accepted = true
      }
      Keys.onReleased: function(e) { if (keys.screen === focusView) focusView.handleRelease(e) }

      FocusView {
        id: focusView
        visible: keys.screen === focusView
        width: parent.width
        svc: root.svc
        strings: i18n
        zoneHeight: root.zoneHeight
        zoneGap: root.zoneGap
        onCaptureRequested: keys.capture(null)
        onEditRequested: function(task) { keys.capture(task) }
        onSeveralRequested: keys.dump("")
        onRateRequested: keys.rate()
      }

      CaptureView {
        id: captureView
        visible: keys.drafting
        width: parent.width
        svc: root.svc
        strings: i18n
        zoneHeight: root.zoneHeight
        zoneGap: root.zoneGap
        onDeleteRequested: function(id) { focusView.deleteTask(id) }
        onSeveralRequested: function(text) { keys.dump(text) }
      }

      DumpView {
        id: dumpView
        visible: keys.screen === dumpView
        width: parent.width
        svc: root.svc
        strings: i18n
        zoneHeight: root.zoneHeight
        zoneGap: root.zoneGap
        onRateRequested: keys.rate()
      }

      RateView {
        id: rateView
        visible: keys.screen === rateView
        width: parent.width
        svc: root.svc
        strings: i18n
        zoneHeight: root.zoneHeight
        zoneGap: root.zoneGap
      }
    }
  }
}
