// Pulls plain text out of a resume so it can be analysed.
const pdfParse = require('pdf-parse');
const mammoth = require('mammoth');

async function extractText(buffer, ext) {
  let text = '';
  if (ext === '.pdf') {
    text = (await pdfParse(buffer)).text;
  } else if (ext === '.docx') {
    text = (await mammoth.extractRawText({ buffer })).value;
  } else if (ext === '.txt') {
    text = buffer.toString('utf8');
  } else if (ext === '.rtf') {
    text = buffer
      .toString('latin1')
      .replace(/\\par[d]?/g, '\n')
      .replace(/\{\\[^{}]*\}|\\[a-z]+-?\d* ?|[{}]/gi, '');
  } else {
    return null; // .doc (binary Word) is stored but not analysed
  }
  return text.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 100000);
}

module.exports = { extractText };
