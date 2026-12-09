import { describe, expect, it } from 'vitest';
import {
  extractCodes,
  isRegulation,
  normCode,
  normName,
  normStatus,
  parseDate,
  parseIssuingBodies,
  parseRelations,
  yearOfCode,
  bigramsOf,
} from '../src/import/normalize';

describe('bigramsOf', () => {
  it('中文按相邻两字切分', () => {
    expect(bigramsOf('变电站设计')).toEqual(['变电', '电站', '站设', '设计']);
  });

  it('单字中文保留', () => {
    expect(bigramsOf('电')).toEqual(['电']);
  });

  it('非中文保留整词并转小写', () => {
    expect(bigramsOf('GB 50790')).toEqual(['gb', '50790']);
  });

  it('中英文混合时各自切分', () => {
    const bg = bigramsOf('DL/T 1000 变压器');
    expect(bg).toContain('dl');
    expect(bg).toContain('变压');
    expect(bg).toContain('压器');
  });

  it('空串返回空数组', () => {
    expect(bigramsOf('')).toEqual([]);
  });
});

describe('yearOfCode', () => {
  it('取末尾四位年份', () => {
    expect(yearOfCode('GB50790-2013')).toBe(2013);
    expect(yearOfCode('DL/T1022-2006')).toBe(2006);
  });

  it('无年份返回 null', () => {
    expect(yearOfCode('GB50790')).toBeNull();
    expect(yearOfCode('')).toBeNull();
  });

  it('带版本后缀的标准号不误判年份', () => {
    expect(yearOfCode('GB50010-2010(2015年版)')).toBeNull();
  });
});

describe('normCode', () => {
  it('去空格、统一大写', () => {
    expect(normCode('DL/T 1022-2015')).toBe('DL/T1022-2015');
    expect(normCode(' gb 20052-2024 ')).toBe('GB20052-2024');
  });

  it('全角斜杠与破折号转半角', () => {
    expect(normCode('GB／T 2694—2018')).toBe('GB/T2694-2018');
  });

  it('2 位年份转 4 位', () => {
    expect(normCode('JGJ 124-99')).toBe('JGJ124-1999');
    expect(normCode('GB 50056-93')).toBe('GB50056-1993');
    expect(normCode('DLGJ 26-82')).toBe('DLGJ26-1982');
  });

  it('保留括号内版本后缀（ADR-013）', () => {
    expect(normCode('GB 50790-2013（2020年局部修订）')).toBe('GB50790-2013(2020年局部修订)');
    expect(normCode('GB/T 50789-2012(2022年版)')).not.toBe(normCode('GB/T 50789-2012'));
  });

  it('空值返回空串', () => {
    expect(normCode('')).toBe('');
    expect(normCode('   ')).toBe('');
  });
});

describe('normName', () => {
  it('统一括号、冒号、乘号并去空格', () => {
    expect(normName('第3部分：热平衡')).toBe('第3部分:热平衡');
    expect(normName('第1 部分：湿冷机组')).toBe('第1部分:湿冷机组');
    expect(normName('001×7强酸性')).toBe('001x7强酸性');
    expect(normName('停（备）用')).toBe('停(备)用');
  });
});

describe('normStatus', () => {
  it('同义状态归一（ADR-014）', () => {
    expect(normStatus('现行有效')).toBe('现行');
    expect(normStatus('废止')).toBe('已废止');
    expect(normStatus('作废')).toBe('已废止');
    expect(normStatus('即将实施')).toBe('即将实施');
  });

  it('未知取值原样返回', () => {
    expect(normStatus('仅公示')).toBe('仅公示');
  });
});

describe('parseDate', () => {
  it('合法日期原样返回', () => {
    expect(parseDate('2021-07-01')).toBe('2021-07-01');
  });

  it('占位符与非法值返回 null', () => {
    expect(parseDate('—')).toBeNull();
    expect(parseDate('')).toBeNull();
    expect(parseDate('2021-13-01')).toBeNull();
    expect(parseDate('2021-02-31')).toBeNull();
  });
});

describe('isRegulation', () => {
  it('识别法规类目', () => {
    expect(isRegulation('法律')).toBe(true);
    expect(isRegulation('部门规章')).toBe(true);
    expect(isRegulation('发电')).toBe(false);
  });
});

describe('extractCodes', () => {
  it('识别常见标准号写法', () => {
    expect(extractCodes('DL/T 799.1-2010')).toEqual(['DL/T799.1-2010']);
    expect(extractCodes('GB50487-2008')).toEqual(['GB50487-2008']);
    expect(extractCodes('NB/SH/T 0652-2010')).toEqual(['NB/SH/T0652-2010']);
  });

  it('地方标准号前缀含数字（回归：曾被截断为 DB11 与 T1004-2023）', () => {
    expect(extractCodes('DB11/T1004-2023')).toEqual(['DB11/T1004-2023']);
    expect(extractCodes('DB11/T159.1-2023')).toEqual(['DB11/T159.1-2023']);
    expect(extractCodes('DB11/T 825-2025')).toEqual(['DB11/T825-2025']);
  });

  it('从自然语言中抽取多个标准号', () => {
    expect(extractCodes('DL/T 698.1-2009，被 DL/T 698.1-2025 代替')).toEqual([
      'DL/T698.1-2009',
      'DL/T698.1-2025',
    ]);
  });

  it('纯中文说明不产生误匹配', () => {
    expect(extractCodes('住建部强制性条文汇编，随工程建设标准体系发布')).toEqual([]);
    expect(extractCodes('第12章、第13章')).toEqual([]);
  });
});

describe('parseRelations', () => {
  it('正向：替代标准列记录本标准替代的旧标准', () => {
    expect(parseRelations('DL/T 1022-2006', '代替')).toEqual([
      { targetCodeNorm: 'DL/T1022-2006', type: 'replaces' },
    ]);
  });

  it('多值用顿号分隔', () => {
    expect(parseRelations('DL/T 1108-2009、DL/T 503-2009', '代替')).toEqual([
      { targetCodeNorm: 'DL/T1108-2009', type: 'replaces' },
      { targetCodeNorm: 'DL/T503-2009', type: 'replaces' },
    ]);
  });

  it('反向：识别「被 … 代替」', () => {
    const r = parseRelations('DL/T 698.1-2009，被 DL/T 698.1-2025 代替', '代替');
    expect(r).toEqual([
      { targetCodeNorm: 'DL/T698.1-2009', type: 'replaces' },
      { targetCodeNorm: 'DL/T698.1-2025', type: 'replaced_by' },
    ]);
  });

  it('替代关系列被污染时并入 replaces', () => {
    const r = parseRelations('', 'DL 5033-1994;DL/T 5063-1996');
    expect(r).toEqual([
      { targetCodeNorm: 'DL5033-1994', type: 'replaces' },
      { targetCodeNorm: 'DL/T5063-1996', type: 'replaces' },
    ]);
  });

  it('合法关系关键字不产生额外关系', () => {
    expect(parseRelations('', '全部代替')).toEqual([]);
    expect(parseRelations('', '疑似替代（名称高度相近）')).toEqual([]);
  });
});

describe('parseIssuingBodies', () => {
  it('拆分联合发布', () => {
    expect(parseIssuingBodies('国家市场监督管理总局、国家标准化管理委员会').map((b) => b.name)).toEqual([
      '国家市场监督管理总局',
      '国家标准化管理委员会',
    ]);
    expect(parseIssuingBodies('国家市场监督管理总局 / 国家标准化管理委员会').map((b) => b.name)).toEqual([
      '国家市场监督管理总局',
      '国家标准化管理委员会',
    ]);
  });

  it('识别括号内联合发布', () => {
    expect(parseIssuingBodies('住房和城乡建设部（联合国家市场监督管理总局）').map((b) => b.name)).toEqual([
      '住房和城乡建设部',
      '国家市场监督管理总局',
    ]);
  });

  it('地方标准抽省份维度', () => {
    expect(parseIssuingBodies('北京市住房和城乡建设主管部门（地方标准）')).toEqual([
      { name: '住房和城乡建设主管部门', province: '北京市' },
    ]);
  });

  it('空值返回空数组', () => {
    expect(parseIssuingBodies('')).toEqual([]);
  });
});
