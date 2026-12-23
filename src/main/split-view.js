'use strict';

// Split view: two tabs side by side in one window, with a draggable divider.
//
// The divider is its own small WebContentsView, so the drag never fights the
// page's own mouse handling, and the layout stays inside the same maths the
// tabs already use (chrome height, fullscreen, resize).

const { WebContentsView } = require('electron');
const path = require('path');

const DIVIDER_WIDTH = 10;
const MIN_RATIO = 0.2;
const MAX_RATIO = 0.8;

module.exports = function attachSplit(TabManager) {
  const proto = TabManager.prototype;

  proto.initSplit = function initSplit() {
    this.splitId = null;
    this.splitRatio = 0.5;
    this.splitView = null;
  };

  proto.ensureSplitView = function ensureSplitView() {
    if (this.splitView) return this.splitView;
    const view = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'split-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    try {
      view.setBackgroundColor('#00000000');
    } catch (err) {
      /* older builds ignore this */
    }
    view.webContents.loadURL('gb://split/').catch(() => {});
    this.splitView = view;
    return view;
  };

  proto.setSplit = function setSplit(secondId) {
    if (this.disposed) return { ok: false };
    const id = Number(secondId);
    if (!this.tabs.has(id) || id === this.activeId) return { ok: false, error: 'bad-tab' };
    this.splitId = id;
    const second = this.tabs.get(id);
    const view = this.ensureSplitView();
    try {
      this.win.contentView.addChildView(view);
      this.win.contentView.addChildView(second.view);
      second.view.setVisible(true);
    } catch (err) {
      /* the window may be closing */
    }
    this.layout();
    this.emitChange();
    return { ok: true };
  };

  proto.clearSplit = function clearSplit() {
    if (!this.splitId) return { ok: true };
    const second = this.tabs.get(this.splitId);
    if (second && second.view) {
      try {
        this.win.contentView.removeChildView(second.view);
        second.view.setVisible(false);
      } catch (err) {
        /* already detached */
      }
    }
    if (this.splitView) {
      try {
        this.win.contentView.removeChildView(this.splitView);
      } catch (err) {
        /* already detached */
      }
    }
    this.splitId = null;
    this.layout();
    this.emitChange();
    return { ok: true };
  };

  proto.toggleSplit = function toggleSplit() {
    if (this.splitId) return this.clearSplit();
    // Pair with the next tab in the strip, or the previous one at the end.
    const index = this.order.indexOf(this.activeId);
    const candidate = this.order[index + 1] || this.order[index - 1];
    if (candidate == null) return { ok: false, error: 'no-other-tab' };
    return this.setSplit(candidate);
  };

  proto.setSplitRatio = function setSplitRatio(ratio) {
    const value = Number(ratio);
    if (!Number.isFinite(value)) return { ok: false };
    this.splitRatio = Math.max(MIN_RATIO, Math.min(MAX_RATIO, value));
    this.layout();
    return { ok: true, ratio: this.splitRatio };
  };

  // Replaces the plain layout with one that knows about the second pane.
  const baseLayout = proto.layout;
  proto.layout = function layout() {
    if (this.disposed) return;
    let size;
    try {
      size = this.win.getContentSize();
    } catch (err) {
      return;
    }
    const width = Math.max(0, size[0] - (this.panelWidth || 0));
    const height = Math.max(0, size[1]);
    const top = this.videoFullscreen ? 0 : this.chromeHeight;
    const viewHeight = Math.max(0, height - top);

    const primary = this.tabs.get(this.activeId);
    const secondary = this.splitId ? this.tabs.get(this.splitId) : null;

    if (!secondary || !primary || secondary === primary) {
      if (this.splitId) {
        // The paired tab is gone: fall back to a single pane.
        this.splitId = null;
      }
      if (this.splitView) {
        try {
          this.win.contentView.removeChildView(this.splitView);
        } catch (err) {
          /* not attached */
        }
      }
      return baseLayout.call(this);
    }

    const splitX = Math.round(Math.max(120, Math.min(width - 120 - DIVIDER_WIDTH, width * this.splitRatio)));
    const leftWidth = Math.max(0, splitX);
    const rightX = splitX + DIVIDER_WIDTH;
    const rightWidth = Math.max(0, width - rightX);

    const place = (tab, x, paneWidth) => {
      const wc = tab.webContents;
      if (!wc || wc.isDestroyed()) return;
      try {
        tab.view.setBounds({ x, y: top, width: paneWidth, height: viewHeight });
      } catch (err) {
        /* view already gone */
      }
    };

    place(primary, 0, leftWidth);
    place(secondary, rightX, rightWidth);

    if (this.splitView) {
      try {
        this.splitView.setBounds({ x: splitX, y: top, width: DIVIDER_WIDTH, height: viewHeight });
        let left = 0;
        try {
          left = this.win.getContentBounds().x;
        } catch (err) {
          left = 0;
        }
        this.splitView.webContents.send('split:ratio', { ratio: this.splitRatio, width, left });
      } catch (err) {
        /* the divider may be loading */
      }
    }
    return undefined;
  };
};
