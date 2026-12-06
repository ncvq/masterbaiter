// The smallest .xlsx writer the leaderboard needs: a tab per sheet of text and numbers, every column the same width,
// and merged cells, centred. An .xlsx is a zip of XML files.
// shortcut: the zip is stored, not compressed (fine for a few KB); compress it if a sheet ever gets big.
const NS = 'http://schemas.openxmlformats.org';
const REL = `${NS}/officeDocument/2006/relationships`;
const OFFICE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const col = (i: number): string => String.fromCharCode(65 + i); // A-Z is plenty here

// name: the tab (at most 31 characters, none of : \ / ? * [ ]); rows: '' leaves a cell empty;
// merges: [row, col, columns] from 0, each one centred
export interface Sheet { name: string; rows: Array<Array<string | number>>; merges: Array<[number, number, number]> }

function sheetXml({ rows, merges }: Sheet, width: number): string {
  const centred = new Set(merges.map(([r, c]) => `${col(c)}${r + 1}`));
  const cells = rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => {
    const ref = `${col(c)}${r + 1}`, s = centred.has(ref) ? ' s="1"' : '';
    if (typeof v === 'number') return `<c r="${ref}"${s}><v>${v}</v></c>`;
    return v ? `<c r="${ref}"${s} t="inlineStr"><is><t>${esc(v)}</t></is></c>` : '';
  }).join('')}</row>`).join('');
  const span = merges.map(([r, c, n]) => `<mergeCell ref="${col(c)}${r + 1}:${col(c + n - 1)}${r + 1}"/>`).join('');
  const columns = Math.max(1, ...rows.map((r) => r.length));
  return `${XML}<worksheet xmlns="${NS}/spreadsheetml/2006/main"><cols><col min="1" max="${columns}" width="${width}" customWidth="1"/></cols><sheetData>${cells}</sheetData>${span ? `<mergeCells count="${merges.length}">${span}</mergeCells>` : ''}</worksheet>`;
}

export function xlsx(sheets: Sheet[], width: number): Blob {
  const n = sheets.length;
  return new Blob(zip([
    ['[Content_Types].xml', `${XML}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${OFFICE}.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${OFFICE}.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="${OFFICE}.styles+xml"/></Types>`],
    ['_rels/.rels', `${XML}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${XML}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets>${sheets.map((sh, i) => `<sheet name="${esc(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${XML}<Relationships xmlns="${NS}/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${n + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${XML}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="center"/></xf></cellXfs></styleSheet>`],
    ...sheets.map((sh, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(sh, width)]),
  ]) as BlobPart[], { type: `${OFFICE}.sheet` }); // the bytes are plain ArrayBuffers
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(b: Uint8Array): number {
  let c = ~0;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
// little-endian header fields, [bytes, value]
function le(...f: Array<[number, number]>): Uint8Array {
  const out = new Uint8Array(f.reduce((n, [b]) => n + b, 0)), v = new DataView(out.buffer);
  let at = 0;
  for (const [b, x] of f) { if (b === 2) v.setUint16(at, x, true); else v.setUint32(at, x, true); at += b; }
  return out;
}
// a zip with every file stored: local headers and data, then the central directory, then its end record
function zip(files: Array<[string, string]>): Uint8Array[] {
  const enc = new TextEncoder(), local: Uint8Array[] = [], central: Uint8Array[] = [];
  let off = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name), d = enc.encode(text);
    // version 2.0, no flags, stored, 00:00 on 1980-01-01, crc, sizes, name length, no extra field
    const meta: Array<[number, number]> = [[2, 20], [2, 0], [2, 0], [2, 0], [2, 33], [4, crc32(d)], [4, d.length], [4, d.length], [2, n.length], [2, 0]];
    local.push(le([4, 0x04034b50], ...meta), n, d);
    central.push(le([4, 0x02014b50], [2, 20], ...meta, [2, 0], [2, 0], [2, 0], [4, 0], [4, off]), n);
    off += 30 + n.length + d.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0);
  return [...local, ...central, le([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, off], [2, 0])];
}
