// Saving results as an image or a PDF.

const EXPORT_WIDTH = 900; // the page width to draw at, so a phone and a laptop give the same file

// Draws an element. Also returns the places (in canvas pixels) where a page can end without cutting a line in half:
// `between` sections and list items, or if there's no other way, between table `rows`.
async function drawElement(el) {
  const scale = Math.min(2, Math.sqrt(16e6 / (760 * el.scrollHeight))); // phones can't draw more than about 16 million pixels
  let breaks = {};
  const canvas = await html2canvas(el, { scale, backgroundColor: '#ffffff', windowWidth: EXPORT_WIDTH, onclone: (doc, copy) => {
    const top = copy.getBoundingClientRect().top, bottoms = what => [...copy.querySelectorAll(what)].map(x => (x.getBoundingClientRect().bottom - top) * scale);
    breaks = { between: bottoms('li, .expense, .money-list, section, .final-card'), rows: bottoms('tbody tr') };
  } });
  return { canvas, breaks };
}

function saveFile(blob, kind, extension) {
  const name = resultTitle(viewedSessions()).replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  const link = document.createElement('a');
  link.download = ['splitwiserrr', name, kind].filter(Boolean).join('-') + extension;
  link.href = URL.createObjectURL(blob);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

const toBlob = (canvas, type, quality) => new Promise((done, fail) => canvas.toBlob(b => b ? done(b) : fail(new Error('empty image')), type, quality));

async function withBusyButton(button, work) {
  if (typeof html2canvas === 'undefined') { alert("Downloads aren't available right now. Try Copy as Text instead."); return; }
  const label = button.textContent;
  button.textContent = 'Generating…'; button.disabled = true;
  try { await work(); } catch { alert("The file couldn't be made. Try Copy as Text instead."); }
  button.textContent = label; button.disabled = false;
}

const downloadImage = (button, el, kind) => withBusyButton(button, async () => {
  saveFile(await toBlob((await drawElement(el)).canvas, 'image/png'), kind, '.png');
});

const downloadPdf = (button, el) => withBusyButton(button, async () => {
  const { canvas, breaks } = await drawElement(el);
  saveFile(await makePdf(canvas, breaks), '', '.pdf');
});

// A4 pages, each holding one slice of the drawing. Small enough to write by hand, so no PDF library is needed.
async function makePdf(canvas, breaks) {
  const PAGE = { w: 595, h: 842 }, margin = 30, points = (PAGE.w - 2 * margin) / canvas.width;
  const fits = Math.floor((PAGE.h - 2 * margin) / points), slices = [];
  for (let start = 0; start < canvas.height - 2;) {
    let end = canvas.height;
    if (end - start > fits) {
      const last = list => Math.ceil(Math.max(0, ...list.filter(b => b > start + fits * 0.4 && b <= start + fits)));
      end = last(breaks.between) || last(breaks.rows) || start + fits;
    }
    slices.push([start, end - start]);
    start = end;
  }

  const parts = [], offsets = [], text = new TextEncoder();
  let size = 0;
  const write = x => { const bytes = typeof x === 'string' ? text.encode(x) : x; parts.push(bytes); size += bytes.length; };
  const object = (id, dictionary, stream) => {
    offsets[id] = size;
    write(`${id} 0 obj\n${dictionary}\n`);
    if (stream) { write('stream\n'); write(stream); write('\nendstream\n'); }
    write('endobj\n');
  };
  write('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${slices.length} /Kids [${slices.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
  for (const [i, [top, height]] of slices.entries()) {
    const page = document.createElement('canvas'), id = 3 + i * 3;
    page.width = canvas.width; page.height = height;
    page.getContext('2d').drawImage(canvas, 0, -top);
    const jpeg = new Uint8Array(await (await toBlob(page, 'image/jpeg', 0.92)).arrayBuffer());
    const w = (canvas.width * points).toFixed(2), h = (height * points).toFixed(2);
    const draw = text.encode(`q ${w} 0 0 ${h} ${margin} ${(PAGE.h - margin - h).toFixed(2)} cm /Image Do Q`);
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /XObject << /Image ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    object(id + 1, `<< /Length ${draw.length} >>`, draw);
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  }
  const index = size;
  write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${index}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
