# -*- coding: utf-8 -*-
"""规范标准汇总总表 去重处理

去重规则：
  1. 分组键 = 规范化(标准号) + 规范化(标准名称)
     规范化只做：全角转半角、去空格、统一大小写、2 位年份转 4 位
     不剥离括号内版本后缀（如「（2020年局部修订）」），避免把不同版本误合并
  2. 状态真冲突的分组 **不做自动裁决，全部原始行原样保留**（状态冲突标记为「是」）
  3. 其余分组内保留公开字段最多的一条
输出：规范标准汇总总表_去重版.xlsx
"""
import zipfile
import re
import collections
from xml.etree import ElementTree as ET
from openpyxl import Workbook
from openpyxl.styles import Font

SRC = r"D:\Agent\StandardX System\data\规范标准汇总总表_原始.xlsx"
OUT = r"D:\Agent\StandardX System\规范标准汇总总表_去重版.xlsx"
NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'

PRIVATE_COLS = (13, 14)  # 本地存在情况 / 存在路径（网站不入库）
STATUS_MAP = {
    '现行': '现行', '现行有效': '现行',
    '已废止': '已废止', '废止': '已废止', '作废': '已废止',
    '即将实施': '即将实施', '已修订': '已修订', '仅公示': '仅公示', '未知': '未知',
}


def load_shared_strings(z):
    out = []
    root = ET.fromstring(z.read('xl/sharedStrings.xml'))
    for si in root.iter(NS + 'si'):
        out.append(''.join(t.text or '' for t in si.iter(NS + 't')))
    return out


def colidx(ref):
    n = 0
    for ch in ref:
        if ch.isalpha():
            n = n * 26 + (ord(ch.upper()) - 64)
    return n - 1


def rows_of(z, target, ss):
    with z.open('xl/' + target) as f:
        for _, el in ET.iterparse(f, events=('end',)):
            if el.tag == NS + 'row':
                cells = {}
                for c in el.findall(NS + 'c'):
                    t = c.get('t')
                    v = c.find(NS + 'v')
                    isel = c.find(NS + 'is')
                    if t == 's' and v is not None:
                        val = ss[int(v.text)]
                    elif t == 'inlineStr' and isel is not None:
                        val = ''.join(x.text or '' for x in isel.iter(NS + 't'))
                    elif v is not None:
                        val = v.text
                    else:
                        val = None
                    cells[colidx(c.get('r') or '')] = val
                yield int(el.get('r')), cells
                el.clear()


def norm_code(c):
    """规范化标准号：全角转半角、去空格、大写、2 位年份转 4 位。不剥离版本后缀。"""
    c = (c or '').strip()
    c = c.replace('／', '/').replace('—', '-').replace('－', '-')
    c = re.sub(r'\s+', '', c).upper()
    m = re.search(r'-(\d{2,4})$', c)
    if m:
        y = m.group(1)
        if len(y) == 2:
            n = int(y)
            y = str(1900 + n) if n > 50 else str(2000 + n)
            c = c[:m.start(1)] + y
    return c


def norm_name(n):
    n = (n or '').strip()
    n = n.replace('：', ':').replace('（', '(').replace('）', ')')
    n = n.replace('×', 'x').replace('\u3000', '')
    return re.sub(r'\s+', '', n)


def cell(rec, i):
    v = rec.get(i)
    return '' if v is None else str(v).strip()


def main():
    z = zipfile.ZipFile(SRC)
    ss = load_shared_strings(z)

    header = None
    records = []
    for rn, cells in rows_of(z, 'worksheets/sheet1.xml', ss):
        if rn == 2:
            header = [cells.get(i) for i in range(max(cells) + 1)]
        elif rn >= 3:
            records.append(cells)
    ncol = len(header)

    staging = ''
    for rn, cells in rows_of(z, 'worksheets/sheet3.xml', ss):
        if rn == 1:
            staging = str(cells.get(0) or '')
        break

    groups = collections.defaultdict(list)
    no_code = []
    for rec in records:
        code = cell(rec, 4)
        if not code:
            no_code.append(rec)
            continue
        groups[(norm_code(code), norm_name(cell(rec, 5)))].append(rec)

    def score(rec):
        public = sum(1 for i in range(1, ncol) if i not in PRIVATE_COLS and cell(rec, i))
        total = sum(1 for i in range(1, ncol) if cell(rec, i))
        seq = cell(rec, 0)
        seqn = int(seq) if seq.isdigit() else 10 ** 9
        return (public, total, 1 if cell(rec, 9) else 0, 1 if cell(rec, 10) else 0, -seqn)

    kept = []       # (record, 合并行数, 状态冲突标记)
    removed = []
    review = []
    for key, rows in groups.items():
        raw_status = set(cell(r, 1) for r in rows)
        norm_status = set(STATUS_MAP.get(s, s) for s in raw_status)

        if len(norm_status) > 1:
            # 状态真冲突：不自动裁决，全部原始行原样保留
            for r in rows:
                kept.append((r, 1, '是'))
            review.append(('状态真冲突（保留原数据，未合并）', key,
                           [cell(r, 0) for r in rows], sorted(raw_status),
                           '未裁决', '未裁决'))
            continue

        rows_sorted = sorted(rows, key=score, reverse=True)
        best = rows_sorted[0]
        kept.append((best, len(rows), '否'))
        raw_codes = set(cell(r, 4) for r in rows)
        raw_names = set(cell(r, 5) for r in rows)
        if len(raw_status) > 1:
            review.append(('状态同义（归一化后一致）', key, [cell(r, 0) for r in rows],
                           sorted(raw_status), cell(best, 1), cell(best, 0)))
        if len(raw_codes) > 1 or len(raw_names) > 1:
            review.append(('排版差异合并（需确认）', key, [cell(r, 0) for r in rows],
                           sorted(raw_codes) + sorted(raw_names), cell(best, 4), cell(best, 0)))
        for r in rows_sorted[1:]:
            diff = [header[i] for i in range(1, ncol) if cell(r, i) != cell(best, i)]
            removed.append((best, r, diff))

    kept.sort(key=lambda x: (cell(x[0], 4) == '', cell(x[0], 4)))
    for rec in no_code:
        kept.append((rec, 1, '否'))

    wb = Workbook()

    ws = wb.active
    ws.title = '标准总表'
    out_header = list(header) + ['原序号', '合并行数', '状态待确认']
    ws.append(out_header)
    for c in range(1, len(out_header) + 1):
        ws.cell(row=1, column=c).font = Font(bold=True)
    for idx, (rec, merged, flag) in enumerate(kept, start=1):
        ws.append([idx] + [cell(rec, i) for i in range(1, ncol)]
                  + [cell(rec, 0), merged, flag])
    last = ws.max_row
    for col, width in zip('ABCDEFGHIJKLMNOPQR',
                          [6, 10, 22, 14, 18, 42, 12, 12, 12, 18, 12, 26, 30, 14, 40, 8, 8, 10]):
        ws.column_dimensions[col].width = width
    ws.freeze_panes = 'A2'
    ws.auto_filter.ref = 'A1:R%d' % last

    ws2 = wb.create_sheet('去重报告')
    ws2.append(['标准号', '标准名称', '保留行原序号', '被移除行原序号', '被移除行状态',
                '保留行状态', '差异列', '备注'])
    for c in range(1, 9):
        ws2.cell(row=1, column=c).font = Font(bold=True)
    for best, r, diff in removed:
        ws2.append([cell(r, 4), cell(r, 5), cell(best, 0), cell(r, 0), cell(r, 1),
                    cell(best, 1), '、'.join(diff), ''])
    for col, width in zip('ABCDEFGH', [18, 40, 14, 14, 12, 12, 40, 20]):
        ws2.column_dimensions[col].width = width
    ws2.freeze_panes = 'A2'
    ws2.auto_filter.ref = 'A1:H%d' % ws2.max_row

    ws3 = wb.create_sheet('需人工确认')
    ws3.append(['类型', '标准号（规范化）', '标准名称（规范化）', '涉及原序号',
                '各行原始值', '保留行取值', '保留行原序号'])
    for c in range(1, 8):
        ws3.cell(row=1, column=c).font = Font(bold=True)
    order = {'状态真冲突（保留原数据，未合并）': 0, '状态同义（归一化后一致）': 1,
             '排版差异合并（需确认）': 2}
    for kind, key, seqs, detail, keptval, keptseq in sorted(review, key=lambda x: order.get(x[0], 9)):
        ws3.append([kind, key[0], key[1], '、'.join(seqs), ' | '.join(detail), keptval, keptseq])
    for col, width in zip('ABCDEFG', [30, 20, 40, 22, 60, 20, 14]):
        ws3.column_dimensions[col].width = width
    ws3.freeze_panes = 'A2'
    ws3.auto_filter.ref = 'A1:G%d' % ws3.max_row

    ws4 = wb.create_sheet('去重摘要')
    ws4.append(['项目', '数值'])
    for c in (1, 2):
        ws4.cell(row=1, column=c).font = Font(bold=True)
    summary = [
        ('原始数据行数', len(records)),
        ('去重后行数', len(kept)),
        ('移除行数', len(removed)),
        ('重复分组数', sum(1 for _, m, _f in kept if m > 1)),
        ('标准号缺失行数（未参与去重）', len(no_code)),
        ('状态真冲突组（保留原数据，未合并）', sum(1 for x in review if x[0].startswith('状态真冲突'))),
        ('状态真冲突涉及行数（未合并）', sum(1 for _, _m, f in kept if f == '是')),
        ('状态同义组（归一化后一致）', sum(1 for x in review if x[0].startswith('状态同义'))),
        ('排版差异合并组（需确认）', sum(1 for x in review if x[0].startswith('排版差异'))),
    ]
    for k, v in summary:
        ws4.append([k, v])
    ws4.append([])
    ws4.append(['说明', ''])
    ws4.cell(row=ws4.max_row, column=1).font = Font(bold=True)
    for line in [
        '1. 去重键 = 规范化(标准号) + 规范化(标准名称)',
        '2. 规范化仅做：全角转半角、去空格、统一大小写、2 位年份转 4 位',
        '3. 不剥离括号内版本后缀（如「（2020年局部修订）」），避免误合并不同版本',
        '4. 状态真冲突不做自动裁决：该组全部原始行原样保留，「状态待确认」列标记为「是」',
        '5. 其余分组保留公开字段最多的一条；公开字段相同时取总字段最多者',
        '6. 私有列（本地存在情况 / 存在路径）保留在副本中，但网站不入库',
        '7. 状态归一化映射：现行+现行有效→现行；已废止+废止+作废→已废止（网站导入时执行）',
    ]:
        ws4.append([line, ''])
    ws4.column_dimensions['A'].width = 72
    ws4.column_dimensions['B'].width = 14

    ws5 = wb.create_sheet('分类统计')
    blue = Font(color='0000FF')
    black = Font(color='000000')
    q = chr(34)
    sq = chr(39)
    n = last

    def f_countif(col, row):
        return ('=COUNTIF(' + sq + '标准总表' + sq + '!$' + col + '$2:$' + col + '$%d,$A%d)') % (n, row)

    def f_countifs(row, status):
        return ('=COUNTIFS(' + sq + '标准总表' + sq + '!$D$2:$D$%d,$A%d,' + sq + '标准总表' + sq + '!$B$2:$B$%d,' + q + status + q + ')') % (n, row, n)

    ws5['A1'] = '按专业领域与状态统计'
    ws5['A1'].font = Font(bold=True)
    ws5.append(['专业领域', '合计', '现行', '即将实施', '已废止', '其他状态'])
    for c in range(1, 7):
        ws5.cell(row=2, column=c).font = Font(bold=True)
    r0 = 3
    for d, _cnt in collections.Counter(cell(r, 3) for r, _m, _f in kept).most_common():
        row = ws5.max_row + 1
        ws5.cell(row=row, column=1, value=d).font = blue
        ws5.cell(row=row, column=2, value=f_countif('D', row)).font = black
        ws5.cell(row=row, column=3, value=f_countifs(row, '现行')).font = black
        ws5.cell(row=row, column=4, value=f_countifs(row, '即将实施')).font = black
        ws5.cell(row=row, column=5, value=f_countifs(row, '已废止')).font = black
        ws5.cell(row=row, column=6, value='=B%d-C%d-D%d-E%d' % (row, row, row, row)).font = black
    endr = ws5.max_row
    ws5.cell(row=endr + 1, column=1, value='合计').font = Font(bold=True)
    for c in range(2, 7):
        col = chr(64 + c)
        ws5.cell(row=endr + 1, column=c,
                 value='=SUM(%s%d:%s%d)' % (col, r0, col, endr)).font = Font(bold=True, color='000000')

    ws5.cell(row=ws5.max_row + 2, column=1, value='按标准类别统计').font = Font(bold=True)
    hr = ws5.max_row + 1
    ws5.cell(row=hr, column=1, value='标准类别').font = Font(bold=True)
    ws5.cell(row=hr, column=2, value='数量').font = Font(bold=True)
    for cname, _cnt in collections.Counter(cell(r, 2) for r, _m, _f in kept).most_common():
        row = ws5.max_row + 1
        ws5.cell(row=row, column=1, value=cname).font = blue
        ws5.cell(row=row, column=2, value=f_countif('C', row)).font = black
    for col, width in zip('ABCDEF', [30, 12, 12, 12, 12, 12]):
        ws5.column_dimensions[col].width = width

    ws6 = wb.create_sheet('素材暂存')
    ws6['A1'] = staging
    ws6.column_dimensions['A'].width = 120

    wb.save(OUT)
    print('原始行数', len(records))
    print('去重后行数', len(kept))
    print('移除行数', len(removed))
    print('状态真冲突组', sum(1 for x in review if x[0].startswith('状态真冲突')))
    print('状态真冲突保留行数', sum(1 for _, _m, f in kept if f == '是'))
    print('状态同义组', sum(1 for x in review if x[0].startswith('状态同义')))
    print('排版差异合并组', sum(1 for x in review if x[0].startswith('排版差异')))
    print('标准号缺失行', len(no_code))
    print('输出', OUT)


main()
