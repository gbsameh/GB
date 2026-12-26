'use strict';

// GB's own notification window: the card, the sound and the countdown. It is a
// page and nothing else; the main process decides where it sits, how wide it is
// and when it goes away, so nothing here reads a setting of its own.

const params = new URLSearchParams(location.search);
const id = params.get('id') || '';
const seconds = Math.max(1, Number(params.get('seconds')) || 6);
const sound = params.get('sound') || 'none';
const title = params.get('title') || 'GB';
const body = params.get('body') || '';
const host = params.get('host') || '';

const card = document.getElementById('card');
document.getElementById('title').textContent = title;
document.getElementById('body').textContent = body;
document.getElementById('host').textContent = host || (params.get('test') ? 'GB' : '');
if (!body) document.getElementById('body').hidden = true;

const direction = /[\u0600-\u06FF]/.test(title + body) ? 'rtl' : 'ltr';
document.documentElement.setAttribute('dir', direction);
document.documentElement.setAttribute('lang', direction === 'rtl' ? 'ar' : 'en');

// The bar drains over the time the card stays, so the countdown is visible
// rather than a surprise.
const bar = document.getElementById('bar');
bar.style.transformOrigin = direction === 'rtl' ? 'right center' : 'left center';
bar.style.transition = 'transform ' + seconds + 's linear';
requestAnimationFrame(() => {
  bar.style.transform = 'scaleX(0)';
});

function close() {
  if (window.gbNotify) window.gbNotify.close(id);
  else window.close();
}

card.addEventListener('click', () => {
  if (window.gbNotify) window.gbNotify.click(id);
  else window.close();
});

document.getElementById('close').addEventListener('click', (event) => {
  event.stopPropagation();
  close();
});

// A short tone, made here rather than shipped as a file: three shapes, no
// assets, nothing to license.
function play(name) {
  if (name === 'none') return;
  let AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  const context = new AudioContextClass();
  const notes = name === 'ding' ? [880, 1320] : name === 'pop' ? [320, 240] : [660, 880, 1174];
  const duration = name === 'pop' ? 0.12 : 0.16;
  notes.forEach((frequency, index) => {
    const at = context.currentTime + index * duration * 0.75;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = name === 'pop' ? 'triangle' : 'sine';
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.16, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.02);
  });
  setTimeout(() => context.close().catch(() => {}), (notes.length * duration + 0.4) * 1000);
}

play(sound);
setTimeout(close, seconds * 1000);
