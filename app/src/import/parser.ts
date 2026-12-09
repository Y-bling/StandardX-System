import * as XLSX from 'xlsx';

/** 主表一行（已剔除私有列「本地存在情况 / 存在路径」，见 ADR-008） */
export interface SourceRow {
  seq: string;
  status: string;
  category: string;
  domain: string;
  code: string;
  name: string;
  publishDate: string;
  implementDate: string;
  abolishDate: string;
  replaced: string;
  relation: string;
  issuingBody: string;
  sourceUrl: string;
}

const REQUIRED_COLUMNS = [
  '序号',
  '状态',
  '标准类别',
  '专业领域',
  '标准号',
  '标准名称',
  '发布日期',
  '实施日期',
  '废止日期',
  '替代标准',
  '替代关系',
  '发布机构',
  '来源网站',
] as const;

const SHEET_NAME = '标准总表';
const HEADER_ROW_INDEX = 1; // 第 1 行是标题，第 2 行是表头

/**
 * 读取主表。
 * cellStyles: false —— 跳过样式解析，规避 WPS 导出文件的非法颜色值（ADR-012）。
 */
export function readStandardsSheet(file: string): SourceRow[] {
  const wb = XLSX.readFile(file, { cellStyles: false, cellDates: false });
  const ws = wb.Sheets[SHEET_NAME];
  if (!ws) {
    throw new Error(`工作表「${SHEET_NAME}」不存在`);
  }

  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
    header: 1,
    defval: '',
    raw: false,
  });

  const header = (rows[HEADER_ROW_INDEX] ?? []) as string[];
  const col: Record<string, number> = {};
  for (const name of REQUIRED_COLUMNS) {
    const idx = header.indexOf(name);
    if (idx < 0) {
      throw new Error(`缺少必需列：${name}`);
    }
    col[name] = idx;
  }

  const get = (row: unknown[], name: string): string => {
    const v = row[col[name]];
    return v === null || v === undefined ? '' : String(v).trim();
  };

  const out: SourceRow[] = [];
  for (let i = HEADER_ROW_INDEX + 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;
    const code = get(row, '标准号');
    const name = get(row, '标准名称');
    const status = get(row, '状态');
    if (!code && !name && !status) continue; // 跳过空行

    out.push({
      seq: get(row, '序号'),
      status,
      category: get(row, '标准类别'),
      domain: get(row, '专业领域'),
      code,
      name,
      publishDate: get(row, '发布日期'),
      implementDate: get(row, '实施日期'),
      abolishDate: get(row, '废止日期'),
      replaced: get(row, '替代标准'),
      relation: get(row, '替代关系'),
      issuingBody: get(row, '发布机构'),
      sourceUrl: get(row, '来源网站'),
    });
  }

  return out;
}
