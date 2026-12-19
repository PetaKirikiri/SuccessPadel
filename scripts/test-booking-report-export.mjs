import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const script = readFileSync(new URL('../public/booking/report-export.js', import.meta.url),'utf8');
const {bookingReportCsv, reportFilename} = vm.runInNewContext(script + '\n({bookingReportCsv, reportFilename})');

test('report CSV preserves Thai text, commas, quotes and multiline fields with a UTF-8 BOM', () => {
  const csv = bookingReportCsv(['Customer','Reason'],[['สมใจ วงศ์ดี','Rain, "court wet"\nReschedule']]);
  assert.equal(csv,'\uFEFF"Customer","Reason"\r\n"สมใจ วงศ์ดี","Rain, ""court wet""\nReschedule"\r\n');
});

test('amounts and hours are numbers, missing charges are blank, and zero survives', () => {
  assert.equal(bookingReportCsv(['Paid','Rate','Hours'],[[1250.50, null, 1.5],[0, undefined, -2.25]]),
    '\uFEFF"Paid","Rate","Hours"\r\n1250.5,"",1.5\r\n0,"",-2.25\r\n');
});

test('text cells cannot be interpreted as spreadsheet formulas', () => {
  for (const text of ['=1+1', '  +1', '\t-1', '\r\n@name','\uFEFF＝1', '＋123','＠value','－123']) {
    assert.equal(bookingReportCsv(['Text'],[[text]]),'\uFEFF"Text"\r\n"\'' + text + '"\r\n');
  }
});

test('filenames follow the selected report and applied calendar range', () => {
  assert.equal(reportFilename('Coach payouts',['2026-12-19','2026-12-19']),
    'success-padel-coach-payouts-2026-12-19.csv');
  assert.equal(reportFilename('courts-payments',['2026-12-13','2026-12-19']),
    'success-padel-courts-payments-2026-12-13-to-2026-12-19.csv');
});

test('owner exports follow the current report and cannot outlive the staff session', async () => {
  const html = readFileSync(new URL('../public/booking/index.html', import.meta.url),'utf8');
  const controls = html.slice(html.indexOf('function clearSalesExport()'),html.indexOf('const reportCategories='));
  const button = {};
  const downloads = [];
  const state = {
    salesExportButton:button, salesExportError:{}, salesRenderVersion:1, staffWorkspaceVersion:1,
    bookingGuest:false, bookingStaffRole:'owner', salesPage:{classList:{contains:() => true}},
    Blob, URL:{createObjectURL(blob){ downloads.push(blob); return 'blob:report'; }},
    document:{body:{append(){}},createElement:()=>({click(){},remove(){}})},setTimeout(){},
  };
  const {clearSalesExport,setSalesExport} = vm.runInNewContext(script + controls +
    '\n({clearSalesExport,setSalesExport})',state);
  const show = rows => {
    clearSalesExport();
    setSalesExport('payments',['2026-12-19','2026-12-19'],['Amount (THB)'],rows);
  };
  show([[100]]);
  assert.equal(button.disabled,false);
  const stale = button.onclick;
  state.salesRenderVersion++;
  show([[250.50]]);
  stale();
  button.onclick();
  assert.equal(downloads.length,1);
  assert.equal(await downloads[0].text(),'"Amount (THB)"\r\n250.5\r\n');
  state.staffWorkspaceVersion++;
  button.onclick();
  assert.equal(downloads.length,1);
  show([]);
  assert.equal(button.disabled,true);
  assert.equal(button.onclick,null);
  for (const role of ['front_desk','accountant','partner',undefined]) {
    state.bookingStaffRole=role;
    show([[100]]);
    assert.equal(button.disabled,true);
  }
});
