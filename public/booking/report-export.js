// Use explicit report cells. Receipt attachments and customer records stay out of the file.
function bookingReportCsv(headers, rows) {
  function cell(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
    const text = String(value ?? '');
    // Spreadsheet apps can evaluate even quoted text, including after leading whitespace.
    const safe = /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/u.test(text) ? "'" + text : text;
    return '"' + safe.replace(/"/g, '""') + '"';
  }
  // Excel detects UTF-8 (including Thai names) from the byte order mark.
  return '\uFEFF' + [headers, ...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}

function downloadBookingReport(filename, headers, rows) {
  const blob = new Blob([bookingReportCsv(headers, rows)], {type:'text/csv;charset=utf-8'});
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
}

function reportFilename(kind, [from, to]) {
  const name = kind.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return 'success-padel-' + name + '-' + from + (from === to ? '' : '-to-' + to) + '.csv';
}
