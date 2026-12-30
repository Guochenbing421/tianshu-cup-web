# -*- coding: utf-8 -*-
"""适老需求侧数据层（反向分析口径）
================================================
产出 data/demand.json，供网页「增补设施」模块使用。

与旧口径的根本差别：
  旧：设施清单 → 看哪类低于中位 → 撒点补齐
  新：老人有多少（分层）→ 每层要什么 → 应配多少 → 现状够不够 → 才决定补不补

数据来源与性质（每个数字都要能追）：
  实测：小区户数、人口（户数×2.47）、设施点位与关键词、5/10/15 分钟适老等时圈、路网
  公布：呈贡区七普 60+/65+/80+ 比例（8.27% / 5.79% / 1.1%）
  估算：小区级老人数（区级率 × 各组团人口）、年龄分层（七普三档结构反推）
  假设：规范配置系数（GB50180-2018 五分钟生活圈）
"""
import json, io, os, math

D = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))          # 最终网页/
OUT = os.path.join(D, 'data', 'demand.json')
SRC = os.path.join(os.path.dirname(D), '..', '分析_适老需求', 'elder_demand.json')

# ---------- 1. 读数 ----------
demo = json.load(io.open(SRC, encoding='utf-8'))
summ = json.load(io.open(os.path.join(D, 'data', 'summary.json'), encoding='utf-8'))
fac = json.load(io.open(os.path.join(D, 'data', 'facilities.geojson'), encoding='utf-8'))['features']
popj = json.load(io.open(os.path.join(D, 'data', 'population.json'), encoding='utf-8'))

# ---------- 2. 年龄结构：按七普三档反推 ----------
# 呈贡区七普（2020）：常住 649501，60+ 53743（8.27%），65+ 37624（5.79%），80+ 约 1.1%
# 由三档总量可得：60-64 = 60+ − 65+ = 16119（占 60+ 的 30.0%）
#               80+  = 1.1% × 总人口 ≈ 7145（占 60+ 的 13.3%）
#               65-79 = 65+ − 80+ = 30479
# 65-79 内部再按 65-69 : 70-79 = 3 : 7 拆分（云南省 2020 年 65-69 岁约占 65+ 的 30%，为公开结构近似）
R60, R65, R80 = 0.0827, 0.0579, 0.011
SHARE_6064 = (R60 - R65) / R60                    # 0.300
SHARE_80 = R80 / R60                               # 0.133
SHARE_70_79 = 1 - SHARE_6064 - SHARE_80            # 0.567
# 三层人群（网页口径）：
#   自理   = 60-69 岁：走得动，要「近」
#   半失能 = 70-79 岁：走不远，要「送到手边」
#   高龄   = 80+ 岁 ：走不出，要「送上门」
SHARE_SELF = SHARE_6064 + SHARE_70_79 * 0.3        # 60-69
SHARE_SEMI = SHARE_70_79 * 0.7                     # 70-79
SHARE_FRAIL = SHARE_80

# ---------- 3. 八类设施：人群配对 + 规范系数 ----------
# coh: 该设施主要服务哪一层人群（决定它该配在哪一级、够不着时怎么救）
# per: 每「万人」应配处数（GB50180-2018 五分钟/十分钟生活圈配置指标取下限，偏保守）
# cls: 映射回网页六小类（沙盘与评分体系仍按六类跑，不破坏既有口径）
TYPE = [
    # code,    中文,            层级, 使用人群,          每万人应配, 六小类,            需求说明
    # 使用人群：all=全体老人都会用；semi=半失能+高龄；frail=高龄为主
    ('菜市场',   '菜场 / 生鲜',   '5',  'all',             1.0,  '菜市场与生鲜',  '每天买菜，必须 5 分钟内走到'),
    ('小超市',   '小超市 / 便利店', '5', 'all',             2.0,  '购物与便利',    '酱油盐醋、日用小件，顺路买'),
    ('基层医疗', '社区卫生服务站', '10', 'all',             1.0,  '医疗健康',      '量血压、开慢病药、输液，走不动就难'),
    ('医院',     '医院 / 门诊',   '15', 'all',             0.0,  '医疗健康',      '大病转诊，靠车不靠走（参考项，不进补点清单）'),
    ('助餐',     '社区食堂 / 助餐点', '10', 'semi',         1.0,  '养老托幼',      '中午一顿热饭，半失能刚需'),
    ('日照',     '日间照料 / 托老所', '10', 'semi',         1.0,  '养老托幼',      '白天有人看着，家属才敢上班'),
    ('文化',     '文化活动站',     '5',  'all',             1.0,  '文体休闲',      '棋牌、书画、阅览，白天消磨时间'),
    ('健身',     '室外健身 / 广场', '5', 'all',             1.0,  '文体休闲',      '散步、晒太阳、广场舞，要有座椅'),
]
TYPES = [dict(zip(['code', 'name', 'lvl', 'coh', 'per', 'cls', 'why'], t)) for t in TYPE]

# 「生活服务」（维修理发）不在适老需求清单内：老人频次低、可由子女代办，
# 这一条要在网页上明说「本类不补」，而不是悄悄跳过。
NO_DEMAND = {'生活服务': '老人使用频次低、多由子女代办，且沿街底商供给充足，本类不安排增补'}

# ---------- 4. 组团级需求判定 ----------
def judge(need_n, n15, cov5, n_origin):
    """按需求侧三条判据给结论。
    need_n : 该组团对应人群规模；n15 : 720m 适老圈内该类处数
    cov5   : 300m 内有该类的分苑数；n_origin : 该组团分苑总数
    返回 (code, 文案)"""
    if need_n < 150:
        return 'none', '需求规模不足 150 人，不单设'
    if n15 <= 0:
        return 'gap', '720 m 内一处都没有'
    if n_origin and cov5 / float(n_origin) < 0.6:
        return 'spread', '有供给，但多数分苑走不到'
    return 'ok', '供给覆盖到位'

rows = []
for r in demo['rows']:
    g = r['group']
    pop = r['pop']
    e60 = round(pop * R60)
    e65 = round(pop * R65)
    e80 = round(pop * R80)
    self_n = round(e60 * SHARE_SELF)
    semi_n = round(e60 * SHARE_SEMI)
    frail_n = e60 - self_n - semi_n
    fids = [str(o['fid']) for o in summ['origins']
            if (o.get('group') or '').replace('片区', '').replace('组团', '').replace('·', '') == g.replace('·', '')]
    if not fids:   # 兜底：按名字前缀匹配
        fids = [str(o['fid']) for o in summ['origins'] if o['name'].startswith(g[:4])]
    dem = {}
    for t in TYPES:
        d = r['types'][t['code']]
        # 使用人群：全体老人 / 半失能+高龄
        if t['coh'] == 'all':
            nn = e60
        elif t['coh'] == 'semi':
            nn = semi_n + frail_n
        else:
            nn = frail_n
        # 应配：按人口与规范系数，不足 1 处但需求成立也要 1 处（最小服务规模之下不单设）
        should = 0
        if nn >= 150 and t['per'] > 0:
            should = max(1, int(round(pop / 10000.0 * t['per'])))
        if t['per'] <= 0:
            jc, jt = 'ref', '按医院服务半径另行评估，不作五分钟级配置'
        else:
            jc, jt = judge(nn, d['n15'], d['cov5'], r['n_origin'])
        dem[t['code']] = {
            'code': t['code'], 'name': t['name'], 'lvl': t['lvl'], 'cls': t['cls'],
            'coh': t['coh'], 'need': nn, 'n15': d['n15'], 'cov5': d['cov5'],
            'circles': r['n_origin'], 'near': d['near'], 'should': should,
            'judge': jc, 'why': jt, 'desc': t['why']
        }
    rows.append({
        'group': g, 'pop': pop, 'hh': r['hh'], 'circles': r['n_origin'],
        'fids': fids,
        'e60': e60, 'e65': e65, 'e80': e80,
        'self': self_n, 'semi': semi_n, 'frail': frail_n,
        'types': dem
    })

# ---------- 5. 真实载体（功能植入点位） ----------
# 只收研究区内、有确切坐标、且现实中可承载适老功能的既有设施。
# 这些点位的意义：新增功能不新占土地，坐标本身就是「那栋房子」。
#
# tier 分级（2026-11-22 补）：光说「真实载体」不够，得说清是哪一档真实。
#   A 本职承载：这栋楼本职工作就是干这个的（卫生中心管诊疗、文化中心管活动、食堂管饭）
#   B 改造承载：加挂牌子 / 加装器材就能干（卫生站加日照、公园加健身架、诊所纳入社区网络）
#   C 协作承载：不自带设施，靠签约合作 —— 本版**不进候选池**，只作「周边已有」佐证，
#              避免出现「拿药店当卫生服务站」这种撑不住的结论。
CARRIER_RULES = [
    # KW（精确）       kind        可承载 code                    tier  一句依据
    ('社区卫生服务中心', '卫生中心', ['基层医疗'], 'A',
     '已具诊疗资质与无障碍入口，可正规承担慢病随访、输液与适老药房'),
    ('社区卫生服务站', '卫生站', ['基层医疗', '日照', '助餐'], 'B',
     '已具医疗资质与无障碍入口，加挂牌子即可承载日照与助餐，无需新增用地'),
    ('诊所',         '诊所',   ['基层医疗'], 'B',
     '可承担常见病门诊与输液，纳入社区卫生服务网络后即可承接巡诊'),
    ('文化活动中心', '文化站', ['文化', '日照'], 'A',
     '已有活动空间与座椅，白天利用率低，适合转为老年日间活动'),
    ('图书馆',       '图书馆', ['文化'], 'A',
     '已有阅览空间与座椅，可与街道合办老年读书、书画活动'),
    ('青少年活动中心', '青少年中心', ['文化'], 'A',
     '场地白天多为闲置，可与老年活动错时共享'),
    ('幸福食堂',     '食堂',   ['助餐', '日照'], 'A',
     '已有厨房与餐位，扩一档供餐量即可覆盖周边分苑，边际成本最低'),
    ('居家养老',     '养老中心', ['日照', '助餐'], 'A',
     '已登记居家养老服务资质，是最合规的日照载体'),
    ('养老院',       '养老院', ['日照', '助餐'], 'A',
     '已有护理人力与适老设施，可对外承接日托'),
    ('菜市场',       '菜场',   ['菜市场'], 'A',
     '已有生鲜供应链，加设助老代购与代送即可'),
    ('农贸市场',     '菜场',   ['菜市场'], 'A',
     '已有生鲜供应链，加设助老代购与代送即可'),
    ('快递驿站',     '驿站',   ['小超市'], 'A',
     '已有收发网络与临街门面，是最容易落地的「最后一公里」节点'),
    ('公园',         '公园',   ['健身'], 'B',
     '已有成片绿地与步道，加装适老器材、补座椅即可承载'),
    ('广场',         '广场',   ['健身'], 'B',
     '已有硬质铺装与活动场地，补遮阴与座椅即可承载'),
    ('小游园',       '游园',   ['健身'], 'B',
     '宅间绿地可直接加装适老器材，是最贴近楼栋的活动点'),
]

# 逐用途等级：键 = (kind, 可承载 code)，值为补这一项时的等级。
# 未列出的组合沿用规则表里的默认 tier。
TIER_BY_CODE = {
    ('卫生站', '基层医疗'): 'A', ('卫生站', '日照'): 'B', ('卫生站', '助餐'): 'B',
    ('卫生中心', '基层医疗'): 'A', ('卫生中心', '日照'): 'B', ('卫生中心', '助餐'): 'B',
    ('文化站', '文化'): 'A', ('文化站', '日照'): 'B',
    ('食堂', '助餐'): 'A', ('食堂', '日照'): 'B',
    ('养老中心', '日照'): 'A', ('养老中心', '助餐'): 'B',
    ('养老院', '日照'): 'A', ('养老院', '助餐'): 'B',
}

def dist_m(a, b):
    dx = (a[0] - b[0]) * 101000 * math.cos(math.radians(a[1]))
    dy = (a[1] - b[1]) * 110574
    return math.hypot(dx, dy)

# ---------- 坐标基准 ----------
# facilities.geojson 是真实 WGS84；summary.origins（高德 V5 爬取）已是 GCJ-02。
# 前端路网 NET 与底图瓦片均为 GCJ-02，因此载体坐标必须纠偏后写入，
# 否则吸附会偏约 370 m（昆明一带的典型偏移量），点位会落到错误的路段上。
_A, _EE = 6378245.0, 0.00669342162296594323
def _tlat(x, y):
    r = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    r += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
    r += (20.0 * math.sin(y * math.pi) + 40.0 * math.sin(y / 3.0 * math.pi)) * 2.0 / 3.0
    r += (160.0 * math.sin(y / 12.0 * math.pi) + 320 * math.sin(y * math.pi / 30.0)) * 2.0 / 3.0
    return r
def _tlng(x, y):
    r = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    r += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
    r += (20.0 * math.sin(x * math.pi) + 40.0 * math.sin(x / 3.0 * math.pi)) * 2.0 / 3.0
    r += (150.0 * math.sin(x / 12.0 * math.pi) + 300.0 * math.sin(x * math.pi / 30.0)) * 2.0 / 3.0
    return r
def wgs2gcj(lat, lng):
    dlat, dlng = _tlat(lng - 105.0, lat - 35.0), _tlng(lng - 105.0, lat - 35.0)
    rad = lat / 180.0 * math.pi
    m = 1 - _EE * math.sin(rad) ** 2
    sm = math.sqrt(m)
    dlat = (dlat * 180.0) / ((_A * (1 - _EE)) / (m * sm) * math.pi)
    dlng = (dlng * 180.0) / (_A / sm * math.cos(rad) * math.pi)
    return lat + dlat, lng + dlng

# 载体能力 → 网页六小类（补点引擎按六类管，载体必须声明自己能承载哪几类）
# 2026-11-22：能力词直接采用需求侧的设施代码（codes），不再维护两套词表，
# 避免「巡诊点 ↔ 基层医疗」这种翻译层失配导致闸门把载体全滤掉。
CAP2CLS = {
    '日照': '养老托幼', '助餐': '养老托幼',
    '基层医疗': '医疗健康',
    '菜市场': '菜市场与生鲜',
    '小超市': '购物与便利',
    '文化': '文体休闲', '健身': '文体休闲',
}
def capcodes(caps):
    return list(caps)
def capcls(caps):
    out = []
    for c in caps:
        k = CAP2CLS.get(c)
        if k and k not in out:
            out.append(k)
    return out

origins = []
for o in summ['origins']:
    origins.append({'fid': str(o['fid']), 'name': o['name'], 'group': o.get('group') or '',
                    'lng': o['lon'], 'lat': o['lat']})

def group_key(g):
    return g.replace('片区', '').replace('组团', '').replace('·', '')

carriers = []
# 名称黑名单：这些是「同址但不同功能」的点，或商业培训机构，不能当社区载体
BAD_NAME = ('丰巢', '快递柜', '机器人', '培训', '教育', '托育', '月子', '宠物',
            '少儿', '成长中心', '篮球馆', '体育馆', '健身馆', '俱乐部',
            '停车场', '停车位', '充电', '公共厕所', '卫生间', '洗手间',
            '公交', '地铁', '汽修', '农资')
for f in fac:
    p = f['properties']
    kw = p.get('KW') or ''
    nm = p.get('Name') or ''
    if any(b in nm for b in BAD_NAME):
        continue
    hit = None
    for key, kind, caps, tier, why in CARRIER_RULES:
        if key == kw:                       # 先按标准类型词精确命中
            hit = (kind, caps, tier, why); break
    if not hit:                             # KW 缺失（'-'）时退回名称匹配
        for key, kind, caps, tier, why in CARRIER_RULES:
            if key in nm:
                hit = (kind, caps, tier, why); break
    if not hit:
        continue
    # 场地类（公园/广场/游园）必须真的是场地：
    # 原始数据的 KW='广场' 同时被标给了「XX(某广场购物中心店)」这类商户，
    # 靠 KW 分不开，只能用名字排除「店 / 连锁 / 商场 / 购物中心」。
    if hit[0] in ('公园', '广场', '游园'):
        if any(b in nm for b in ('店', '连锁', '公司', '商场', '购物', '中心')):
            continue
    # 卫生类按名字细分等级：名字写「服务站」的是基层网点（加挂牌子即可），
    # 名字写「服务中心」的是有独立用房的中心（可直接承担）。
    # 原始数据里 KW 与名字常不一致（如「春融社区卫生服务站」的 KW 是服务中心），以名字为准。
    if hit[0] in ('卫生中心', '卫生站'):
        if '服务站' in nm:
            hit = ('卫生站', ['基层医疗', '日照', '助餐'], 'B',
                   '已具医疗资质与无障碍入口，加挂牌子即可承载日照与助餐，无需新增用地')
        else:
            hit = ('卫生中心', ['基层医疗', '日照', '助餐'], 'A',
                   '已具诊疗资质与无障碍入口，可正规承担慢病随访、输液与适老药房')
    lng, lat = f['geometry']['coordinates']
    if not (102.806 < lng < 102.834 and 24.866 < lat < 24.893):
        continue
    # 统一到 GCJ-02：前端路网与底图都在这个基准上
    lat, lng = wgs2gcj(lat, lng)
    # 归属组团：取最近的起点
    best = min(origins, key=lambda o: dist_m((lng, lat), (o['lng'], o['lat'])))
    dm = dist_m((lng, lat), (best['lng'], best['lat']))
    if dm > 800:      # 离任何小区都超过 800 m，走不过去，不算本地载体
        continue
    _codes = capcodes(hit[1])
    carriers.append({
        'name': nm, 'kind': hit[0], 'caps': hit[1], 'why': hit[3], 'tier': hit[2],
        # 等级要按「用途」判，不能按整栋楼判：卫生服务站做医疗是本职（A），
        # 挂日照牌子才是改造（B）。一张卡只补其中一项，标签必须跟着那一项走。
        'tiers': dict((c, TIER_BY_CODE.get((hit[0], c), hit[2])) for c in _codes),
        'cls': capcls(hit[1]), 'codes': _codes,
        'lng': round(lng, 6), 'lat': round(lat, 6),
        'group': group_key(best['group']), 'nearOrigin': best['name'],
        'nearDist': int(round(dm)), 'src': p.get('KW') or ''
    })

# 去重（同名同坐标）
seen = set(); uniq = []
for c in carriers:
    k = (c['name'], c['lng'], c['lat'])
    if k in seen: continue
    seen.add(k); uniq.append(c)
carriers = sorted(uniq, key=lambda c: (c['group'], c['nearDist']))

# —— 每组团 × 每类限额 ——
# 候选位过多会让选址退化成「从几百个点里随便挑」，也拖慢前端评估（每个候选要跑一次路网淹没）。
# 同类同组团只留最近的 6 个，够覆盖各分苑，又不至于泛滥。
_lim = {}
_keep = []
for c in carriers:
    k = (c['group'], c['kind'])
    _lim[k] = _lim.get(k, 0) + 1
    if _lim[k] <= 6:
        _keep.append(c)
carriers = sorted(_keep, key=lambda c: (c['group'], c['nearDist']))

# 小区宅间绿地（B 级，2026-11-22 补）
# 室外健身器材的法定配置位置本来就在小区内部绿地，不需要独立用地、不需要核查产权，
# 是唯一一类「不需要另找房子」的适老设施。旧版没把它算作载体，
# 导致「室外健身 / 广场」在任何一个组团都只能给网格点 —— 这是判定口径的漏洞，不是事实。
for o in origins:
    carriers.append({
        'name': o['name'] + ' 宅间绿地', 'kind': '宅间绿地', 'tier': 'B',
        'caps': ['健身'], 'cls': capcls(['健身']), 'codes': ['健身'],
        'lng': o['lng'], 'lat': o['lat'], 'group': group_key(o['group']),
        'nearOrigin': o['name'], 'nearDist': 0, 'fid': o['fid'],
        'why': '小区内部宅间绿地，按五分钟生活圈配建要求加装适老器材即可，无需独立用地'
    })

# 小区出入口也作为载体（B 级：门口驿站，坐标真实）
gates = []
for o in origins:
    # 出入口只能当「代购代取 / 助餐取送」的收发点，不能承载日间照料这类需要独立用房的设施。
    # 因此只挂「购物与便利」一类；养老托幼（日照、食堂）必须落到真实用房或另址新建。
    gates.append({'name': o['name'] + ' 出入口', 'kind': '出入口', 'tier': 'B',
                  'caps': ['小超市'], 'cls': ['购物与便利'],
                  'codes': ['小超市'],
                  'lng': o['lng'], 'lat': o['lat'], 'group': group_key(o['group']),
                  'nearOrigin': o['name'], 'nearDist': 0, 'fid': o['fid'],
                  'why': '小区门房/出入口，适合设代购代取、助餐取送点，不具备日间照料所需的独立用房与消防条件'})

# ---------- 6. 输出 ----------
out = {
    'meta': {
        'aging': {
            'rate60': R60, 'rate65': R65, 'rate80': R80,
            'src': '呈贡区第七次全国人口普查公报（2020）：常住 649 501 人，60 岁及以上 53 743 人占 8.27%，65 岁及以上 37 624 人占 5.79%'
        },
        'cohort': [
            {'k': 'self',  'name': '自理（60–69 岁）', 'share': round(SHARE_SELF, 4),
             'need': '要「近」：买菜、晒太阳、下棋，5 分钟走得到', 'lvl': '5'},
            {'k': 'semi',  'name': '半失能（70–79 岁）', 'share': round(SHARE_SEMI, 4),
             'need': '走不远：取药、吃午饭、白天有人照应，10 分钟内', 'lvl': '10'},
            {'k': 'frail', 'name': '高龄失能（80 岁以上）', 'share': round(SHARE_FRAIL, 4),
             'need': '走不出：助餐配送、上门巡诊、护理，靠「送上门」不靠「走得近」', 'lvl': '—'}
        ],
        'types': TYPES,
        'noDemand': NO_DEMAND,
        'carrierRule': '候选点位优先落在真实载体上，并按可信程度分三档：'
                       'A 本职承载（卫生中心管诊疗、文化馆管活动、食堂管饭——这栋楼本来就是干这个的）；'
                       'B 改造承载（卫生站加挂牌子做日照、公园与宅间绿地加装器材、诊所纳入社区网络后承接巡诊）；'
                       'C 协作承载（药店、社会餐饮签约承接，不自带设施，本版不进候选池，只作周边佐证）。'
                       '三类载体都不新占土地，坐标即那栋房子或那块绿地；'
                       '网格点仅在载体覆盖不到时兜底，且标注需产权、用地性质与消防核查。',
        'assume': [
            '小区级老人数 = 各组团住房承载人口 × 区级老龄化率（估算，非小区户籍统计）',
            '三层人群按七普 60+/65+/80+ 三档总量反推，65–79 内部按 3:7 拆分（近似）',
            '应配处数按 GB50180-2018 五分钟生活圈配置指标取下限（每万人），为参考值非强制',
            '流动人口中的随迁老人未计入（可能低估），区级率含农村街道（可能高估）'
        ]
    },
    'groups': {r['group']: r for r in rows},
    'carriers': carriers,
    'gates': gates
}
os.makedirs(os.path.dirname(OUT), exist_ok=True)
try:
    with io.open(OUT, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
except PermissionError:
    # 新生成的 json 常被 Defender/索引服务瞬时持有，删掉后立即重写
    try:
        os.remove(OUT)
    except OSError:
        pass
    with io.open(OUT, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=1)

# ---------- 7. 控制台核对 ----------
print('== 年龄结构系数 ==')
print('  自理 %.1f%% / 半失能 %.1f%% / 高龄 %.1f%%' % (SHARE_SELF*100, SHARE_SEMI*100, SHARE_FRAIL*100))
print('== 组团 ==')
for r in rows:
    print('%-12s 人口%-6d 60+%-4d (自理%d/半失能%d/高龄%d) 分苑%d' %
          (r['group'], r['pop'], r['e60'], r['self'], r['semi'], r['frail'], r['circles']))
    for cls, d in r['types'].items():
        if d['judge'] != 'ok':
            print('    %-14s %-6s n15=%-2d cov5=%d/%d 应配%d  %s' %
                  (cls, d['name'], d['n15'], d['cov5'], d['circles'], d['should'], d['why']))
print('== 载体 %d 处、出入口 %d 处 ==' % (len(carriers), len(gates)))
for c in carriers:
    print('   %-8s %-30s %-10s 距%s %dm' % (c['group'], c['name'][:28], c['kind'], c['nearOrigin'][:10], c['nearDist']))
