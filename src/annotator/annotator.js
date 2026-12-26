'use strict';

// The annotator: one frozen picture, four tools, an undo, and two ways out
// (the clipboard, or a file). Everything is drawn on a canvas, so Arabic text
// is shaped by the same text engine the rest of the app uses, with the
// direction set per text run rather than per window.

const COLOURS = ['#ff3b30', '#ffcc00', '#2f9e6f', '#2f7cf6', '#ffffff', '#111111'];
const TOOLS = ['pen', 'arrow', 'rect', 'text'];
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

const board = document.getElementById('board');
const ctx = board.getContext('2d');
const frame = document.getElementById('frame');
const stage = document.getElementById('stage');
const hint = document.getElementById('hint');
const status = document.getElementById('status');
const toolsBox = document.getElementById('tools');
const coloursBox = document.getElementById('colours');
const undoBtn = document.getElementById('undo');
const applyBtn = document.getElementById('apply');
const copyBtn = document.getElementById('copy');
const saveBtn = document.getElementById('save');
const closeBtn = document.getElementById('close');

let strings = {};
let base = null; // the picture as it arrived, after any crop
let ops = [];
let tool = 'pen';
let colour = COLOURS[0];
let drawing = null;
let selection = null;
let stageMode = 'annotate'; // 'annotate' | 'area'
let fileName = 'GB-shot.png';
let textBox = null;

function say(text) {
  status.textContent = text || '';
}

function setTool(name) {
  tool = name;
  for (const button of toolsBox.querySelectorAll('button')) {
    button.classList.toggle('active', button.dataset.tool === tool);
  }
  board.classList.toggle('moving', false);
  closeTextBox(true);
}

function setColour(value) {
  colour = value;
  for (const button of coloursBox.querySelectorAll('button')) {
    button.classList.toggle('active', button.dataset.colour === colour);
  }
}

function pointOf(event) {
  const rect = board.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * board.width,
    y: ((event.clientY - rect.top) / rect.height) * board.height,
  };
}

function drawArrow(from, to, ink, width) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const head = Math.max(10, width * 4);
  ctx.strokeStyle = ink;
  ctx.fillStyle = ink;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - head * Math.cos(angle - Math.PI / 7), to.y - head * Math.sin(angle - Math.PI / 7));
  ctx.lineTo(to.x - head * Math.cos(angle + Math.PI / 7), to.y - head * Math.sin(angle + Math.PI / 7));
  ctx.closePath();
  ctx.fill();
}

function drawText(op) {
  const rtl = ARABIC.test(op.text);
  const size = op.size || 22;
  ctx.save();
  ctx.fillStyle = op.colour;
  ctx.font = `600 ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  ctx.direction = rtl ? 'rtl' : 'ltr';
  ctx.textAlign = rtl ? 'right' : 'left';
  ctx.fillText(op.text, op.x, op.y);
  ctx.restore();
}

function drawOp(op) {
  if (op.type === 'pen') {
    if (!op.points.length) return;
    ctx.strokeStyle = op.colour;
    ctx.lineWidth = op.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(op.points[0].x, op.points[0].y);
    for (const point of op.points.slice(1)) ctx.lineTo(point.x, point.y);
    ctx.stroke();
    return;
  }
  if (op.type === 'arrow') {
    drawArrow(op.from, op.to, op.colour, op.width);
    return;
  }
  if (op.type === 'rect') {
    ctx.strokeStyle = op.colour;
    ctx.lineWidth = op.width;
    ctx.strokeRect(op.from.x, op.from.y, op.to.x - op.from.x, op.to.y - op.from.y);
    return;
  }
  if (op.type === 'text') drawText(op);
}

function redraw(extra) {
  ctx.clearRect(0, 0, board.width, board.height);
  if (base) ctx.drawImage(base, 0, 0);
  for (const op of ops) drawOp(op);
  if (drawing) drawOp(drawing);
  if (extra) drawOp(extra);
  if (selection) {
    ctx.save();
    ctx.fillStyle = 'rgba(8, 12, 16, 0.55)';
    ctx.fillRect(0, 0, board.width, board.height);
    ctx.clearRect(selection.x, selection.y, selection.w, selection.h);
    if (base) ctx.drawImage(base, selection.x, selection.y, selection.w, selection.h, selection.x, selection.y, selection.w, selection.h);
    ctx.strokeStyle = '#2f9e6f';
    ctx.lineWidth = 2;
    ctx.strokeRect(selection.x, selection.y, selection.w, selection.h);
    ctx.restore();
  }
}

function fitBoard(width, height) {
  const wide = Math.max(1, Math.round(width));
  const tall = Math.max(1, Math.round(height));
  // Setting width or height clears the canvas, so only do it when it changes.
  if (board.width !== wide) board.width = wide;
  if (board.height !== tall) board.height = tall;
  // Fit the width, never the height: a whole-page shot is taller than the
  // window, and shrinking it to fit the height would leave an unreadable strip.
  const room = { w: stage.clientWidth - 30, h: stage.clientHeight - 34 };
  const scale = Math.min(1, room.w / board.width);
  board.style.width = `${Math.round(board.width * scale)}px`;
  board.style.height = `${Math.round(board.height * scale)}px`;
}

function loadImage(source) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = async () => {
      // onload fires before the bitmap is decoded; drawing before decode is
      // done draws nothing at all.
      try {
        await image.decode();
      } catch (err) {
        /* an already-decoded image refuses the second decode, which is fine */
      }
      resolve(image);
    };
    image.onerror = () => resolve(null);
    image.src = source;
  });
}

async function stitch(frames, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const into = canvas.getContext('2d');
  for (const item of frames) {
    const image = await loadImage(item.dataUrl);
    if (image) into.drawImage(image, 0, item.y);
  }
  return canvas;
}

function buildTools() {
  toolsBox.textContent = '';
  for (const name of TOOLS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.tool = name;
    button.textContent = strings[name] || name;
    button.addEventListener('click', () => setTool(name));
    toolsBox.append(button);
  }
  setTool('pen');

  coloursBox.textContent = '';
  for (const value of COLOURS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'swatch';
    button.dataset.colour = value;
    button.style.background = value;
    button.title = strings.colour || '';
    button.addEventListener('click', () => setColour(value));
    coloursBox.append(button);
  }
  setColour(COLOURS[0]);
}

function closeTextBox(commit) {
  if (!textBox) return;
  const box = textBox;
  textBox = null;
  const text = box.value.trim();
  box.remove();
  if (commit && text) {
    ops.push({ type: 'text', x: box.dataset.x * 1, y: box.dataset.y * 1, text, colour: box.dataset.colour, size: 22 });
    redraw();
  }
}

function openTextBox(at) {
  closeTextBox(true);
  const rect = board.getBoundingClientRect();
  const box = document.createElement('input');
  box.id = 'textbox';
  box.type = 'text';
  box.dir = 'auto';
  box.placeholder = strings.textPlaceholder || '';
  box.dataset.x = at.x;
  box.dataset.y = at.y;
  box.dataset.colour = colour;
  const left = ((at.x / board.width) * rect.width) + (rect.left - frame.getBoundingClientRect().left);
  const top = ((at.y / board.height) * rect.height) + (rect.top - frame.getBoundingClientRect().top);
  box.style.insetInlineStart = 'auto';
  box.style.left = `${left}px`;
  box.style.top = `${top}px`;
  frame.append(box);
  textBox = box;
  box.focus();
  box.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      closeTextBox(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      closeTextBox(false);
    }
  });
  box.addEventListener('blur', () => closeTextBox(true));
}

board.addEventListener('pointerdown', (event) => {
  if (!base) return;
  if (stageMode === 'area') {
    const at = pointOf(event);
    selection = { x: at.x, y: at.y, w: 0, h: 0, startX: at.x, startY: at.y };
    board.setPointerCapture(event.pointerId);
    redraw();
    return;
  }
  if (tool === 'text') {
    openTextBox(pointOf(event));
    return;
  }
  const at = pointOf(event);
  board.setPointerCapture(event.pointerId);
  if (tool === 'pen') drawing = { type: 'pen', colour, width: 4, points: [at] };
  else if (tool === 'arrow') drawing = { type: 'arrow', colour, width: 4, from: at, to: at };
  else drawing = { type: 'rect', colour, width: 4, from: at, to: at };
  redraw();
});

board.addEventListener('pointermove', (event) => {
  if (stageMode === 'area' && selection) {
    const at = pointOf(event);
    selection.x = Math.min(selection.startX, at.x);
    selection.y = Math.min(selection.startY, at.y);
    selection.w = Math.abs(at.x - selection.startX);
    selection.h = Math.abs(at.y - selection.startY);
    applyBtn.disabled = selection.w < 8 || selection.h < 8;
    redraw();
    return;
  }
  if (!drawing) return;
  const at = pointOf(event);
  if (drawing.type === 'pen') drawing.points.push(at);
  else drawing.to = at;
  redraw();
});

board.addEventListener('pointerup', () => {
  if (stageMode === 'area') {
    board.releasePointerCapture;
    return;
  }
  if (!drawing) return;
  ops.push(drawing);
  drawing = null;
  redraw();
});

function applySelection() {
  if (!selection || selection.w < 8 || selection.h < 8 || !base) return;
  const cut = document.createElement('canvas');
  cut.width = Math.round(selection.w);
  cut.height = Math.round(selection.h);
  cut.getContext('2d').drawImage(base, selection.x, selection.y, selection.w, selection.h, 0, 0, cut.width, cut.height);
  base = cut;
  selection = null;
  stageMode = 'annotate';
  applyBtn.hidden = true;
  hint.hidden = true;
  ops = [];
  fitBoard(cut.width, cut.height);
  redraw();
  say('');
}

undoBtn.addEventListener('click', () => {
  if (stageMode === 'area') return;
  if (ops.length) {
    ops.pop();
    redraw();
  }
});

applyBtn.addEventListener('click', applySelection);

function exportPng() {
  return board.toDataURL('image/png');
}

copyBtn.addEventListener('click', async () => {
  const result = await window.shot.copy(exportPng());
  say(result && result.ok ? strings.copied : strings.failed);
});

saveBtn.addEventListener('click', async () => {
  say(strings.saving || '');
  const result = await window.shot.save(exportPng(), fileName);
  if (result && result.ok) say(strings.saved);
  else if (result && result.canceled) say('');
  else say(strings.failed);
});

closeBtn.addEventListener('click', () => window.shot.close());

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (textBox) return;
    if (stageMode === 'area' && selection) {
      selection = null;
      redraw();
      return;
    }
    window.shot.close();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    undoBtn.click();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c' && !textBox) {
    event.preventDefault();
    copyBtn.click();
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    saveBtn.click();
  }
});

window.addEventListener('resize', () => {
  if (base) fitBoard(base.width, base.height);
});

window.shot.onImage(async (payload) => {
  strings = payload.strings || {};
  fileName = payload.name || 'GB-shot.png';
  document.documentElement.lang = payload.lang === 'en' ? 'en' : 'ar';
  document.documentElement.dir = payload.lang === 'en' ? 'ltr' : 'rtl';

  undoBtn.textContent = strings.undo || 'Undo';
  copyBtn.textContent = strings.copy || 'Copy';
  saveBtn.textContent = strings.save || 'Save';
  closeBtn.textContent = '✕';
  closeBtn.title = strings.close || 'Close';
  applyBtn.textContent = strings.apply || 'Apply';
  buildTools();

  if (payload.mode === 'frames' && payload.frames) {
    base = await stitch(payload.frames, payload.width, payload.height);
  } else {
    const image = await loadImage(
      payload.bytes ? URL.createObjectURL(new Blob([payload.bytes], { type: 'image/png' })) : payload.dataUrl,
    );
    if (!image) {
      say(strings.failed || '');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d').drawImage(image, 0, 0);
    base = canvas;
  }

  fitBoard(base.width, base.height);
  // The stage has its final size only after layout, so fit once more and draw
  // again: fitting must never be the last thing that happens to the canvas.
  requestAnimationFrame(() => {
    fitBoard(base.width, base.height);
    redraw();
  });
  ops = [];
  selection = null;
  if (payload.area) {
    stageMode = 'area';
    applyBtn.hidden = false;
    applyBtn.disabled = true;
    hint.hidden = false;
    hint.textContent = strings.select || '';
  } else {
    stageMode = 'annotate';
    applyBtn.hidden = true;
    if (payload.partial) {
      hint.hidden = false;
      hint.textContent = strings.partial || '';
    } else if (payload.capped) {
      hint.hidden = false;
      hint.textContent = strings.capped || '';
    } else {
      hint.hidden = true;
    }
  }
  redraw();
});
