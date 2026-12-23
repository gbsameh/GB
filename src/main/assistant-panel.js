'use strict';

// Sidebar assistant panel: a WebContentsView docked to the right of the page
// area, plus the layout maths that makes room for it. The page it hosts
// (gb://assistant/) only ever talks to the main process through a narrow bridge.

const { WebContentsView } = require('electron');
const path = require('path');

const PANEL_WIDTH = 380;

module.exports = function attachPanel(TabManager) {
  const proto = TabManager.prototype;

  proto.initPanel = function initPanel() {
    this.panelWidth = 0;
    this.panelView = null;
  };

  proto.ensurePanelView = function ensurePanelView() {
    if (this.panelView) return this.panelView;
    const view = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'assistant-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    try {
      view.setBackgroundColor('#12161d');
    } catch (err) {
      /* ignore */
    }
    view.webContents.loadURL('gb://assistant/').catch(() => {});
    this.panelView = view;
    return view;
  };

  proto.openPanel = function openPanel() {
    const view = this.ensurePanelView();
    this.panelWidth = PANEL_WIDTH;
    try {
      this.win.contentView.addChildView(view);
    } catch (err) {
      /* already attached */
    }
    this.layout();
    this.emitChange();
    return { ok: true };
  };

  proto.closePanel = function closePanel() {
    this.panelWidth = 0;
    if (this.panelView) {
      try {
        this.win.contentView.removeChildView(this.panelView);
      } catch (err) {
        /* not attached */
      }
    }
    this.layout();
    this.emitChange();
    return { ok: true };
  };

  proto.togglePanel = function togglePanel() {
    return this.panelWidth ? this.closePanel() : this.openPanel();
  };

  proto.panelBounds = function panelBounds() {
    if (!this.panelWidth) return null;
    let size;
    try {
      size = this.win.getContentSize();
    } catch (err) {
      return null;
    }
    const width = Math.max(0, size[0]);
    const height = Math.max(0, size[1]);
    const top = this.videoFullscreen ? 0 : this.chromeHeight;
    return { x: Math.max(0, width - this.panelWidth), y: top, width: this.panelWidth, height: Math.max(0, height - top) };
  };

  // The page area already leaves room for the panel (split-view.js subtracts
  // this.panelWidth), so this only has to place the panel itself.
  const previousLayout = proto.layout;
  proto.layout = function layout() {
    if (this.disposed) return;
    const result = previousLayout.call(this);
    if (!this.panelWidth || !this.panelView) return result;
    const bounds = this.panelBounds();
    if (!bounds) return result;
    try {
      this.panelView.setBounds(bounds);
    } catch (err) {
      /* the panel may be loading */
    }
    return result;
  };
};
