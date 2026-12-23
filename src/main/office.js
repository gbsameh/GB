'use strict';

// Reading .docx and .xlsx without Word, Excel or any third-party library.
//
// Both formats are a ZIP of XML. This module unzips with Node's own zlib and
// reads the two parts that matter: word/document.xml for a document, and the
// shared strings plus the sheet XML for a workbook. It is a viewer: it reads
// text, headings, lists, tables and cell values. It does not read styles,
// images, charts, comments, tracked changes or formulas' results beyond the
// cached value the file already stores.
//
// Nothing here writes to the file, and nothing leaves the machine.

const fs = require('fs');
const zlib = require('zlib');
const path = require('path');

/* ---------- a small ZIP reader ---------- */

function readZip(buffer) {
  // End of central directory: scan backwards for the signature.
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0 && i > buffer.length - 66000; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    entries.set(name, { method, compressedSize, uncompressedSize, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return {
    names: Array.from(entries.keys()),
    has: (name) => entries.has(name),
    read(name) {
      const entry = entries.get(name);
      if (!entry) return null;
      const local = entry.localOffset;
      if (buffer.readUInt32LE(local) !== 0x04034b50) throw new Error('bad local header');
      const nameLength = buffer.readUInt16LE(local + 26);
      const extraLength = buffer.readUInt16LE(local + 28);
      const start = local + 30 + nameLength + extraLength;
      const data = buffer.slice(start, start + entry.compressedSize);
      if (entry.method === 0) return data;
      return zlib.inflateRawSync(data);
    },
  };
}

/* ---------- XML helpers ---------- */

function decodeEntities(text) {
  return String(text)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&');
}

function attribute(tag, name) {
  const match = new RegExp(name + '\\s*=\\s*"([^"]*)"').exec(tag);
  return match ? decodeEntities(match[1]) : '';
}

function textOf(xml) {
  let out = '';
  const pattern = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g;
  let match;
  while ((match = pattern.exec(xml))) {
    if (match[1] != null) out += decodeEntities(match[1]);
    else if (match[0].indexOf('w:tab') === 0) out += '\t';
    else out += '\n';
  }
  return out;
}

/* ---------- .docx ---------- */

function parseDocx(buffer) {
  const zip = readZip(buffer);
  const xml = zip.read('word/document.xml');
  if (!xml) throw new Error('no word/document.xml');
  const body = xml.toString('utf8');

  const blocks = [];
  const pattern = /<w:tbl>[\s\S]*?<\/w:tbl>|<w:p\b[\s\S]*?<\/w:p>/g;
  let paragraphIndex = -1;
  let match;
  while ((match = pattern.exec(body))) {
    const chunk = match[0];
    if (chunk.indexOf('<w:tbl>') === 0) {
      const rows = [];
      const rowPattern = /<w:tr\b[\s\S]*?<\/w:tr>/g;
      let rowMatch;
      while ((rowMatch = rowPattern.exec(chunk))) {
        const cells = [];
        const cellPattern = /<w:tc>[\s\S]*?<\/w:tc>/g;
        let cellMatch;
        while ((cellMatch = cellPattern.exec(rowMatch[0]))) {
          cells.push(textOf(cellMatch[0]).replace(/\n+/g, ' ').trim());
        }
        if (cells.length) rows.push(cells);
      }
      if (rows.length) blocks.push({ type: 'table', rows });
      continue;
    }
    paragraphIndex += 1;
    const styleTag = /<w:pStyle\s+[^>]*\/>/.exec(chunk);
    const style = styleTag ? attribute(styleTag[0], 'w:val') : '';
    const text = textOf(chunk);
    if (!text.trim()) {
      blocks.push({ type: 'space' });
      continue;
    }
    const heading = /^Heading(\d)$/i.exec(style) || /^Title$/i.test(style);
    if (heading) {
      const level = /^Heading(\d)$/i.test(style) ? Number(/^Heading(\d)$/i.exec(style)[1]) : 1;
      blocks.push({ type: 'heading', level: Math.min(4, Math.max(1, level)), text: text.trim(), paragraph: paragraphIndex });
      continue;
    }
    if (/<w:numPr\b/.test(chunk) || /^ListParagraph$/i.test(style)) {
      blocks.push({ type: 'list', text: text.trim(), paragraph: paragraphIndex });
      continue;
    }
    blocks.push({ type: 'paragraph', text: text.trim(), paragraph: paragraphIndex });
  }

  const titleMatch = /<dc:title>([\s\S]*?)<\/dc:title>/.exec(body) || null;
  return {
    kind: 'docx',
    title: titleMatch ? decodeEntities(titleMatch[1]).trim() : '',
    blocks,
    counts: {
      paragraphs: blocks.filter((block) => block.type === 'paragraph').length,
      headings: blocks.filter((block) => block.type === 'heading').length,
      tables: blocks.filter((block) => block.type === 'table').length,
      lists: blocks.filter((block) => block.type === 'list').length,
    },
  };
}

/* ---------- .xlsx ---------- */

function columnIndex(ref) {
  const letters = /^[A-Z]+/.exec(String(ref || '').toUpperCase());
  if (!letters) return 0;
  let index = 0;
  for (const character of letters[0]) index = index * 26 + (character.charCodeAt(0) - 64);
  return index - 1;
}

function parseXlsx(buffer) {
  const zip = readZip(buffer);

  const shared = [];
  const sharedXml = zip.read('xl/sharedStrings.xml');
  if (sharedXml) {
    const text = sharedXml.toString('utf8');
    const pattern = /<si>([\s\S]*?)<\/si>/g;
    let match;
    while ((match = pattern.exec(text))) {
      const pieces = [];
      const runs = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
      let run;
      while ((run = runs.exec(match[1]))) pieces.push(decodeEntities(run[1]));
      shared.push(pieces.join(''));
    }
  }

  const sheets = [];
  const workbook = zip.read('xl/workbook.xml');
  const rels = zip.read('xl/_rels/workbook.xml.rels');
  const relMap = new Map();
  if (rels) {
    const relText = rels.toString('utf8');
    const relPattern = /<Relationship\b[^>]*>/g;
    let relMatch;
    while ((relMatch = relPattern.exec(relText))) {
      const id = attribute(relMatch[0], 'Id');
      const target = attribute(relMatch[0], 'Target');
      if (id && target) relMap.set(id, target);
    }
  }
  if (workbook) {
    const text = workbook.toString('utf8');
    const pattern = /<sheet\b[^>]*\/?>/g;
    let match;
    while ((match = pattern.exec(text))) {
      const name = attribute(match[0], 'name');
      const rid = attribute(match[0], 'r:id');
      let target = relMap.get(rid) || '';
      if (target && target.indexOf('xl/') !== 0) target = 'xl/' + target.replace(/^\.?\//, '');
      sheets.push({ name, file: target });
    }
  }
  if (!sheets.length) {
    // No workbook part: fall back to whatever sheet files exist.
    for (const name of zip.names) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/.test(name)) sheets.push({ name: path.basename(name, '.xml'), file: name });
    }
  }

  const parsed = [];
  for (const sheet of sheets) {
    const xml = sheet.file ? zip.read(sheet.file) : null;
    if (!xml) {
      parsed.push({ name: sheet.name || 'Sheet', rows: [], columns: 0 });
      continue;
    }
    const text = xml.toString('utf8');
    const rows = [];
    let widest = 0;
    const rowPattern = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let rowMatch;
    while ((rowMatch = rowPattern.exec(text))) {
      const cells = [];
      const cellPattern = /<c\b([^>]*)>([\s\S]*?)<\/c>|<c\b([^>]*)\/>/g;
      let cellMatch;
      while ((cellMatch = cellPattern.exec(rowMatch[1]))) {
        const attrs = cellMatch[1] || cellMatch[3] || '';
        const inner = cellMatch[2] || '';
        const ref = attribute(attrs, 'r');
        const type = attribute(attrs, 't');
        let value = '';
        if (type === 's') {
          const indexMatch = /<v>([\s\S]*?)<\/v>/.exec(inner);
          value = indexMatch ? shared[Number(indexMatch[1])] || '' : '';
        } else if (type === 'inlineStr') {
          const textMatch = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/.exec(inner);
          value = textMatch ? decodeEntities(textMatch[1]) : '';
        } else {
          const valueMatch = /<v>([\s\S]*?)<\/v>/.exec(inner);
          value = valueMatch ? decodeEntities(valueMatch[1]) : '';
        }
        cells.push({ column: columnIndex(ref), value });
      }
      const width = cells.reduce((max, cell) => Math.max(max, cell.column + 1), 0);
      widest = Math.max(widest, width);
      const line = new Array(width).fill('');
      for (const cell of cells) line[cell.column] = cell.value;
      rows.push(line);
    }
    parsed.push({ name: sheet.name || 'Sheet', rows, columns: widest });
  }

  return { kind: 'xlsx', sheets: parsed };
}

function parseFile(file) {
  const buffer = fs.readFileSync(file);
  const ext = path.extname(file).toLowerCase();
  if (ext === '.docx') return Object.assign({ file, name: path.basename(file) }, parseDocx(buffer));
  if (ext === '.xlsx') return Object.assign({ file, name: path.basename(file) }, parseXlsx(buffer));
  if (ext === '.doc' || ext === '.xls') {
    return {
      file,
      name: path.basename(file),
      kind: 'legacy',
      error: 'legacy-format',
    };
  }
  return { file, name: path.basename(file), kind: 'unknown', error: 'unsupported' };
}

const OFFICE_EXTENSIONS = ['.docx', '.xlsx', '.doc', '.xls'];

function isOfficeFile(target) {
  const value = String(target || '').split('?')[0].toLowerCase();
  return OFFICE_EXTENSIONS.some((ext) => value.endsWith(ext));
}

module.exports = { parseFile, parseDocx, parseXlsx, readZip, isOfficeFile, OFFICE_EXTENSIONS };
