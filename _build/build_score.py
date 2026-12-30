# -*- coding: utf-8 -*-
"""
重建「生活圈综合得分」：五维标准化合成（0–100），替代原来会封顶到 100 的达标率加权。

原口径问题：达标率 = min(圈内数 ÷ 中位数基准, 1)，被 1 截断 →
多个小区六类都达标 → 全部 100 分，失去区分度；而极端低值又因单一维度掉到 20 分。

新口径（全部来自已完成的分析成果，无任何臆造）：
  D1 设施供给水平 30%：15 分钟圈内六小类计分设施数（对数后 min-max 标准化）
  D2 人均配置水平 20%：组团人均六小类（处/千人，对数后标准化；人口因子）
  D3 步行空间效率 20%：15 分钟等效半径 ÷ 理想半径（walk_analysis 成果）
  D4 路网顺直度   15%：1 ÷ 绕行系数（越接近 1 越顺直）
  D5 适老公平性   15%：1 − |适老步速下可达设施缩减率|（越接近 1 越公平）
每维在【同一人群口径的 20 个小区】内做 min–max 标准化到 0–100，再按权重加权求和。
不使用截断，因此不会出现并列满分。

输出 data/score.json；同时给出六小类的"相对配置指数"（same min-max，供雷达图用）。

用法：python _build/build_score.py
"""
import json, io, os, math

D = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data')
SIX = ('菜市场与生鲜', '医疗健康', '养老托幼', '生活服务', '购物与便利', '文体休闲')
W = {'supply': 0.30, 'percap': 0.20, 'walk': 0.20, 'road': 0.15, 'elder': 0.15}


def load(n):
    return json.load(io.open(os.path.join(D, n), encoding='utf-8'))


fs = load('fac_structure.json')
pop = load('population.json')
wk = load('walk.json')
s = load('summary.json')


def gkey(g):
    g = (g or '').replace('组团', '').replace('片区', '')
    if g.startswith('七彩云南'):
        return '七彩云南第壹城'
    for k in pop['groups']:
        if k.startswith(g) or g.startswith(k):
            return k
    return g


def mm(vals, log=False, inv=False):
    v = [math.log(x + 1) if log else x for x in vals]
    if inv:
        v = [-x for x in v]
    lo, hi = min(v), max(v)
    if hi <= lo:
        return [50.0] * len(v)
    return [(x - lo) / (hi - lo) * 100 for x in v]


def grade(t):
    return ('优秀' if t >= 85 else '良好' if t >= 75 else
            '中等' if t >= 60 else '偏弱' if t >= 45 else '短板突出')


out = {'meta': {
    'name': '生活圈综合得分（五维合成）',
    'weights': W,
    'method': '五维指标在同期同口径 20 个小区内 min–max 标准化到 0–100，按权重加权求和；不做截断，故无并列满分。',
    'dims': [
        {'k': 'supply', 'name': '设施供给水平', 'w': W['supply'], 'src': '15 分钟等时圈 × 6 类设施点叠加计数（gdb 真实路网等时圈）'},
        {'k': 'percap', 'name': '人均配置水平', 'w': W['percap'], 'src': '组团人均六小类设施（人口＝户数×2.47，呈贡区七普户均）'},
        {'k': 'walk', 'name': '步行空间效率', 'w': W['walk'], 'src': '15 分钟等效半径 ÷ 理想半径（OSM 路网 Dijkstra 面积法）'},
        {'k': 'road', 'name': '路网顺直度', 'w': W['road'], 'src': '路网绕行系数（步行实走距离 ÷ 直线距离）'},
        {'k': 'elder', 'name': '适老公平性', 'w': W['elder'], 'src': '适老步速 60 m/min 相对标准步速的可达设施缩减率'},
    ],
}}

origins = s['origins']
for mode, tabkey, wkkey in (('std', 'std', 'std'), ('elder', 'elder', 'elder')):
    tab = fs[tabkey]
    rows = []
    for o in origins:
        fid = str(o['fid'])
        d = tab[fid]
        c6 = sum(d.get(c, 0) for c in SIX)
        pk = pop['groups'][gkey(o['group'])]['perK_' + mode]
        e = wk['walk'][wkkey][fid]
        rows.append({'fid': fid, 'c6': c6, 'pk': pk,
                     'eff': e['eff']['15'], 'det': e['detour'],
                     'shrink': abs(o['shrink'])})

    D1 = mm([r['c6'] for r in rows], log=True)
    D2 = mm([r['pk'] for r in rows], log=True)
    D3 = mm([r['eff'] for r in rows])
    D4 = mm([r['det'] for r in rows], inv=True)
    D5 = mm([r['shrink'] for r in rows], inv=True)

    # 六小类"相对配置指数"：每类在 20 小区内 log 计数 min-max（供雷达图，替代封顶达标率）
    clsIdx = {}
    for c in SIX:
        clsIdx[c] = mm([tab[str(o['fid'])].get(c, 0) for o in origins], log=True)

    buf = {}
    for i, r in enumerate(rows):
        t = D1[i] * W['supply'] + D2[i] * W['percap'] + D3[i] * W['walk'] + \
            D4[i] * W['road'] + D5[i] * W['elder']
        buf[r['fid']] = {
            'total': round(t, 1),
            'dims': {'supply': round(D1[i], 1), 'percap': round(D2[i], 1),
                     'walk': round(D3[i], 1), 'road': round(D4[i], 1), 'elder': round(D5[i], 1)},
            'cls': {c: round(clsIdx[c][i], 1) for c in SIX},
            'raw': {'c6': r['c6'], 'perK': r['pk'], 'eff': r['eff'], 'detour': r['det'], 'shrink': r['shrink']},
        }
    # 排名与等级
    order = sorted(buf.keys(), key=lambda k: -buf[k]['total'])
    for rk, fid in enumerate(order):
        buf[fid]['rank'] = rk + 1
        buf[fid]['grade'] = grade(buf[fid]['total'])
    out[mode] = buf
    print('%s 分布: min %.1f  max %.1f  100分档 %d 个' % (
        mode, min(v['total'] for v in buf.values()), max(v['total'] for v in buf.values()),
        sum(1 for v in buf.values() if v['total'] >= 99.5)))
    print('   ' + ' '.join('%s:%.0f' % (k, buf[k]['total']) for k in order))

io.open(os.path.join(D, 'score.json'), 'w', encoding='utf-8').write(
    json.dumps(out, ensure_ascii=False, separators=(',', ':')))
print('已写 data/score.json  %.1f KB' % (os.path.getsize(os.path.join(D, 'score.json')) / 1024))
