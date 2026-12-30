# -*- coding: utf-8 -*-
"""汇总 step11 / step12 成果 -> data/summary.json，供页面渲染。"""
import csv, io, json, os

SRC12 = r'D:/天枢杯/空间分析/step12'
SRC11 = r'D:/天枢杯/空间分析/step11'
OUT = r'D:/天枢杯/vibe-coding/data/summary.json'


def rd(p):
    for enc in ('utf-8-sig', 'gbk', 'utf-8'):
        try:
            return list(csv.DictReader(io.open(p, encoding=enc)))
        except UnicodeDecodeError:
            continue
    raise IOError(p)


def f(x, d=0.0):
    try:
        return float(x)
    except Exception:
        return d


o = rd(os.path.join(SRC12, '第12步_起点级分人群获得得分表.csv'))
g = rd(os.path.join(SRC12, '第12步_组团级分人群差异对比表.csv'))
c = rd(os.path.join(SRC12, '第12步_社区级对比汇总表.csv'))

origins = []
for r in o:
    origins.append({
        'fid': int(r['FacilityID']),
        'name': r['小区名称'],
        'community': r['社区'],
        'group': r['归属组团'],
        'lon': f(r['经度']), 'lat': f(r['纬度']),
        'fac': int(f(r['计分设施数'])),
        'reliability': r['样本可靠性'],
        'scoreOld': int(f(r['老年加权得分'])),
        'scoreYoung': int(f(r['青年加权得分'])),
        'gap': int(f(r['分差(老-青)'])),
        'rateGap': round(f(r['得分率差(老-青)']), 4),
        'rateOld': round(f(r['老年平均重要度']), 4),
        'rateYoung': round(f(r['青年平均重要度']), 4),
        'elderRate': round(f(r['老年圈-老年平均重要度']), 4),
        'struct': round(f(r['结构失衡指数']), 4),
        'grade': r['差异化等级'],
        'rank': int(f(r['老年弱势排名'])),
        'shrink': round(f(r['双速度缩减率']), 4),
        'latency': int(f(r['老年圈计分设施数'])),
        'combined': round(f(r['合成口径-分差率']), 4),
        '民生占比': round(f(r['民生型占比']), 4),
    })

groups = []
for r in g:
    groups.append({
        'name': r['归属组团'], 'community': r['社区'],
        'n': int(f(r['起点数'])),
        'fac': int(f(r['计分设施数(合计)'])),
        'oldScore': int(f(r['老年加权得分(合计)'])),
        'youngScore': int(f(r['青年加权得分(合计)'])),
        'rateOld': round(f(r['老年平均重要度']), 4),
        'rateYoung': round(f(r['青年平均重要度']), 4),
        'struct': round(f(r['结构失衡指数']) if '结构失衡指数' in r else f(r['得分率差(老-青)']), 4),
        'grade': r['差异化等级'],
        'shrink': round(f(r['双速度缩减率']), 4),
        'combined': round(f(r['合成口径-分差率']), 4),
        'structEff': round(f(r['结构效应_每起点均']), 1),
        'rangeEff': round(f(r['范围效应_每起点均']), 1),
    })

communities = []
for r in c:
    communities.append({
        'name': r['社区'], 'n': int(f(r['起点数'])),
        'fac': int(f(r['计分设施数(合计)'])),
        'struct': round(f(r['结构失衡指数']), 4),
        'rateOld': round(f(r['老年平均重要度']), 4),
        'rateYoung': round(f(r['青年平均重要度']), 4),
        'grade': r['差异化等级'],
        'shrink': round(f(r['双速度缩减率']), 4),
        'combined': round(f(r['合成口径-分差率']), 4),
    })

tot_fac = sum(x['fac'] for x in origins)
summary = {
    'meta': {
        'city': '昆明市呈贡区',
        'communities': '彩云社区 · 春融社区',
        'groups': len(groups),
        'origins': len(origins),
        'walkStd': 80, 'walkElder': 60,
        'date': '2026-10-19',
    },
    'kpi': {
        'facAvg': round(tot_fac / len(origins), 0),
        'facTotal': tot_fac,
        'shrinkAvg': round(sum(x['shrink'] for x in origins) / len(origins), 4),
        'rateGapAvg': round(sum(x['rateGap'] for x in origins) / len(origins), 4),
        'structMin': min(x['struct'] for x in origins),
        'structMax': max(x['struct'] for x in origins),
        'combinedAvg': round(sum(x['combined'] for x in origins) / len(origins), 4),
    },
    'origins': origins, 'groups': groups, 'communities': communities,
}

with io.open(OUT, 'w', encoding='utf-8') as fh:
    json.dump(summary, fh, ensure_ascii=False, indent=1)
print('kpi', summary['kpi'])
print('written', os.path.getsize(OUT))
