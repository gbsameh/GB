'use strict';

// Saving an edited copy of a .docx or .xlsx.
//
// The edit is deliberately narrow: paragraph text for a document, cell values
// for a workbook. Everything else in the file is copied through untouched, and
// the result goes to a new file. The original is only overwritten if the user
// picks its exact path, and the UI says all of this plainly.
//
// The ZIP writer below stores entries uncompressed (method 0), which every
// reader accepts, including Word and Excel.

const fs = require('fs');
const path = require('path');

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Writes a ZIP from a list of { name, data } in the order given.
function writeZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuffer = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0, 12); // date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuffer.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuffer, data);

    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(0, 12);
    header.writeUInt16LE(0, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(nameBuffer.length, 28);
    header.writeUInt16LE(0, 30);
    header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34);
    header.writeUInt16LE(0, 36);
    header.writeUInt32LE(0, 38);
    header.writeUInt32LE(offset, 42);
    central.push(header, nameBuffer);

    offset += local.length + nameBuffer.length + data.length;
  }
  const centralBuffer = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, centralBuffer, end]);
}

/* ---------- .docx ---------- */

// Rewrites the paragraph chunks whose text the user changed, leaving every
// other part of document.xml byte for byte as it was.
function applyDocxEdits(xml, edits) {
  const blocks = [];
  const pattern = /<w:p\b[\s\S]*?<\/w:p>/g;
  let match;
  while ((match = pattern.exec(xml))) {
    const chunk = match[0];
    const ranges = [];
    const runPattern = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
    let run;
    while ((run = runPattern.exec(chunk))) {
      const start = match.index + run.index + run[0].indexOf('>') + 1;
      ranges.push({ start, end: start + run[1].length });
    }
    blocks.push({ start: match.index, end: match.index + chunk.length, ranges });
  }

  const replacements = [];
  for (const edit of edits) {
    const block = blocks[edit.index];
    if (!block) continue;
    const value = String(edit.text == null ? '' : edit.text);
    if (!block.ranges.length) {
      // A paragraph with no text run: give it one.
      replacements.push({
        start: block.start,
        end: block.end,
        text: '<w:p><w:r><w:t xml:space="preserve">' + escapeXml(value) + '</w:t></w:r></w:p>',
      });
      continue;
    }
    block.ranges.forEach((range, rangeIndex) => {
      replacements.push({ start: range.start, end: range.end, text: rangeIndex === 0 ? escapeXml(value) : '' });
    });
  }
  replacements.sort((a, b) => b.start - a.start);
  let out = xml;
  for (const replacement of replacements) {
    out = out.slice(0, replacement.start) + replacement.text + out.slice(replacement.end);
  }
  return out;
}

/* ---------- .xlsx ---------- */

// Sets a cell's value. A text value becomes an inline string, so it never
// disturbs the shared string table that other cells use.
function applyXlsxEdits(xml, edits) {
  let out = xml;
  for (const edit of edits) {
    const ref = String(edit.ref || '').toUpperCase();
    if (!/^[A-Z]+\d+$/.test(ref)) continue;
    const value = String(edit.value == null ? '' : edit.value);
    const numeric = value.trim() !== '' && /^-?\d+(\.\d+)?$/.test(value.trim());
    const cellPattern = new RegExp('<c\\b([^>]*\\br="' + ref + '"[^>]*)(?:/>|>([\\s\\S]*?)</c>)');
    const match = cellPattern.exec(out);
    if (match) {
      const attrs = match[1].replace(/\s+t="[^"]*"/g, '');
      const replacement = numeric
        ? '<c' + attrs + '><v>' + escapeXml(value.trim()) + '</v></c>'
        : '<c' + attrs + ' t="inlineStr"><is><t xml:space="preserve">' + escapeXml(value) + '</t></is></c>';
      out = out.slice(0, match.index) + replacement + out.slice(match.index + match[0].length);
      continue;
    }
    // The cell does not exist yet: add it to its row, keeping rows in order.
    const rowNumber = Number(/\d+/.exec(ref)[0]);
    const rowPattern = new RegExp('<row\\b[^>]*\\br="' + rowNumber + '"[^>]*>([\\s\\S]*?)</row>');
    const rowMatch = rowPattern.exec(out);
    const cell = numeric
      ? '<c r="' + ref + '"><v>' + escapeXml(value.trim()) + '</v></c>'
      : '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + escapeXml(value) + '</t></is></c>';
    if (rowMatch) {
      const insertAt = rowMatch.index + rowMatch[0].length - '</row>'.length;
      out = out.slice(0, insertAt) + cell + out.slice(insertAt);
    } else {
      const sheetData = /<sheetData\s*\/>|<sheetData>([\s\S]*?)<\/sheetData>/.exec(out);
      if (!sheetData) continue;
      const row = '<row r="' + rowNumber + '">' + cell + '</row>';
      if (/<sheetData\s*\/>/.test(sheetData[0])) {
        out = out.slice(0, sheetData.index) + '<sheetData>' + row + '</sheetData>' + out.slice(sheetData.index + sheetData[0].length);
      } else {
        out = out.slice(0, sheetData.index + sheetData[0].length) + row + out.slice(sheetData.index + sheetData[0].length);
      }
    }
  }
  return out;
}

/* ---------- the save itself ---------- */

function saveCopy(sourceFile, targetFile, edits) {
  const office = require('./office');
  const buffer = fs.readFileSync(sourceFile);
  const zip = office.readZip(buffer);
  const extension = path.extname(sourceFile).toLowerCase();
  const editsList = Array.isArray(edits) ? edits : [];

  const entries = [];
  let replaced = false;
  for (const name of zip.names) {
    let data = zip.read(name);
    if (!data) continue;
    if (extension === '.docx' && name === 'word/document.xml') {
      data = Buffer.from(applyDocxEdits(data.toString('utf8'), editsList), 'utf8');
      replaced = true;
    } else if (extension === '.xlsx' && /^xl\/worksheets\/sheet\d+\.xml$/.test(name)) {
      const sheetIndex = Number(/(\d+)\.xml$/.exec(name)[1]) - 1;
      const forSheet = editsList.filter((edit) => (edit.sheet == null ? sheetIndex === 0 : Number(edit.sheet) === sheetIndex));
      if (forSheet.length) data = Buffer.from(applyXlsxEdits(data.toString('utf8'), forSheet), 'utf8');
      replaced = true;
    }
    entries.push({ name, data });
  }
  if (!replaced) throw new Error('nothing to save');

  const out = writeZip(entries);
  fs.writeFileSync(targetFile, out);
  return { ok: true, path: targetFile, bytes: out.length };
}

function suggestedCopyName(sourceFile) {
  const extension = path.extname(sourceFile);
  const base = path.basename(sourceFile, extension);
  return base + ' (edited)' + extension;
}

module.exports = { saveCopy, suggestedCopyName, writeZip, crc32, applyDocxEdits, applyXlsxEdits };
