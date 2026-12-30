# -*- coding: utf-8 -*-
"""
构建人口底表 data/population.json（并回写 summary.json 的 origins[].pop）。

口径（务必在答辩时照此说明）：
1) 小区「户数」取自公开可信来源（政府居务公开 / 开发商与房产平台公开的项目数据）；
2) 人口 = 户数 × 2.47，2.47 为《呈贡区第七次全国人口普查主要数据公报》(2021-07-01)
   "平均每个家庭户的人口 2.47 人"；
3) 因此本表人口为「住房承载人口（理论居住人口）」，与社区"常住人口"口径略有差异：
   - 春融社区校验：惠兰园 3000 + 惠景园 2704 = 5704 户，与官方 5698 户吻合（+0.1%）；
     人口 14089 vs 官方 13844 人（+1.8%），说明方法可靠。
   - 彩云社区：官方"七彩云南第壹城住宅 4852 户、常住人口 10000 余人"，
     本表按 4852×2.47=11984 人计，高于官方常住（部分房源空置/出租），属口径差异而非错误。
4) 组团内各小区按"组团总户数 ÷ 小区个数"均分（分苑户数无公开数据），余数计入首个小区。
"""
import json, io, os

D = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data')
HHM = 2.47

# 组团 → (总户数, 来源编号)
GROUPS = {
    '七彩云南第壹城': (4852, 'S1'),
    '惠兰园':       (3000, 'S2'),
    '惠景园':       (2704, 'S3'),
    '实力心城':     (1634, 'S4'),
    '滇池明珠广场': (1392, 'S5'),
    '中交锦澜府':   (2268, 'S6'),
}

SOURCES = [
    {'id': 'S1', 'name': '呈贡区人民政府·彩云社区居务公开清单',
     'url': 'http://www.kmcg.gov.cn/c/2022-12-16/6394757.shtml', 'year': 2022,
     'quote': '辖七彩云南第壹城住宅小区（一期、二期、三期）共 4852 户、公寓写字楼共 4572 户；社区户籍人口 4340 余人、常住人口 10000 余人'},
    {'id': 'S2', 'name': '云南房网·惠兰园项目资料',
     'url': 'https://www.ynhouse.com/news/view-20776.html', 'year': 2013,
     'quote': '占地 328.5 亩，总户数达 3000 户（与春融社区 5698 户 − 惠景园 2704 户 = 2994 户互校）'},
    {'id': 'S3', 'name': '中指研究院·惠景园小区基本信息 / 百度百科',
     'url': 'https://m.cih-index.com/wy/industrynews/news/54884333.html', 'year': 2026,
     'quote': '房屋总数 2704 户（云南房网 2016 年口径为 2864 户）'},
    {'id': 'S4', 'name': '云南房网·实力心城项目详情 / 中指研究院',
     'url': 'https://www.ynhouse.com/house/detailview-742.html', 'year': 2016,
     'quote': '总户数 1634 户（项目报道另称住宅总户数 1748 户）'},
    {'id': 'S5', 'name': '云南房网·滇池明珠广场项目详情',
     'url': 'https://ynhouse.com/house/detailview-1353.html', 'year': 2016,
     'quote': '总户数 1392 户，规划总人口 4455 人（昆明市环保局环评公示为 1362 户）'},
    {'id': 'S6', 'name': '云南房网/搜狐焦点·中交锦澜府项目资料（物业公开口径）',
     'url': 'https://ynhouse.com/house/detailview-1798.html', 'year': 2020,
     'quote': '21 栋住宅，总户数 2268 户'},
    {'id': 'S7', 'name': '呈贡区第七次全国人口普查主要数据公报（呈贡区统计局）',
     'url': 'http://www.kmcg.gov.cn/c/2021-07-02/5513742.shtml', 'year': 2021,
     'quote': '全区家庭户 176869 户、家庭户人口 436899 人，平均每个家庭户的人口 2.47 人'},
    {'id': 'S8', 'name': '呈贡区人民政府·春融社区居务公开清单',
     'url': 'http://www.kmcg.gov.cn/c/2022-12-16/6394779.shtml', 'year': 2022,
     'quote': '下辖惠兰园、惠景园两个住宅小区，辖区居民共 5698 户、总人口 13844 人（用于交叉校验）'},
]

s = json.load(io.open(os.path.join(D, 'summary.json'), encoding='utf-8'))
origins = s['origins']

# 按 summary.json 的 group 归并（group 形如 "七彩云南·第壹城组团" / "中交锦澜府组团"）
def gkey(g):
    g = (g or '').replace('组团', '').replace('片区', '')
    if g.startswith('七彩云南'):
        return '七彩云南第壹城'
    for k in GROUPS:
        if k in g or g in k:
            return k
    return g

buckets = {}
for o in origins:
    buckets.setdefault(gkey(o['group']), []).append(o)

pop_origins, pop_groups = {}, {}
for name, members in buckets.items():
    hh, src = GROUPS.get(name, (0, ''))
    n = len(members)
    base = hh // n if n else 0
    rem = hh - base * n
    gpop = 0
    for i, o in enumerate(members):
        h = base + (rem if i == 0 else 0)
        pop = int(round(h * HHM))
        pop_origins[str(o['fid'])] = {'hh': h, 'pop': pop, 'group': name}
        o['pop'] = pop                     # 回写 summary.json
        o['hh'] = h
        gpop += pop
    pop_groups[name] = {'hh': hh, 'pop': gpop, 'n': n, 'src': src}

total_hh = sum(v['hh'] for v in pop_groups.values())
total_pop = sum(v['pop'] for v in pop_groups.values())
s['meta']['popTotal'] = total_pop
s['meta']['hhTotal'] = total_hh
s['meta']['popMethod'] = '户数 × 2.47（呈贡区七普家庭户均人口）'

out = {
    'meta': {'hhm': HHM, 'totalPop': total_pop, 'totalHH': total_hh,
             'method': '人口 = 小区户数 × 2.47（呈贡区第七次全国人口普查家庭户均人口）；'
                       '属"住房承载人口"口径；组团内各小区按户数均分（分苑户数无公开数据）',
             'sources': SOURCES},
    'origins': pop_origins,
    'groups': pop_groups,
}

io.open(os.path.join(D, 'population.json'), 'w', encoding='utf-8').write(
    json.dumps(out, ensure_ascii=False, indent=1))
io.open(os.path.join(D, 'summary.json'), 'w', encoding='utf-8').write(
    json.dumps(s, ensure_ascii=False, indent=1))

print('总户数 %d → 总人口 %d 人' % (total_hh, total_pop))
for k, v in pop_groups.items():
    print('  %-8s %5d 户 → %6d 人（%d 个小区）%s' % (k, v['hh'], v['pop'], v['n'], v['src']))
