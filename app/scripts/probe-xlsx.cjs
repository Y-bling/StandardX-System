// 诊断工具：验证某个 Excel 能否被当前解析器读取（对应 ADR-012 样式容错风险）
// 用法：node scripts/probe-xlsx.cjs [文件路径]
const XLSX = require('xlsx');

const file = process.argv[2] || '/data/规范标准汇总总表_原始.xlsx';
try {
  const wb = XLSX.readFile(file, { cellStyles: false, cellDates: false });
  console.log('PARSE_OK');
  console.log('SHEETS', JSON.stringify(wb.SheetNames));
  const ws = wb.Sheets['标准总表'];
  if (!ws) {
    console.log('NO_SHEET_标准总表');
    process.exit(2);
  }
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
  console.log('ROWS', rows.length, 'COLS', (rows[1] || []).length);
  console.log('TITLE', JSON.stringify(rows[0]));
  console.log('HEADER', JSON.stringify(rows[1]));
  console.log('ROW3', JSON.stringify(rows[2]));
  console.log('ROW_LAST', JSON.stringify(rows[rows.length - 1]));
} catch (e) {
  console.error('PARSE_FAILED', e && e.message ? e.message : e);
  process.exit(1);
}
