# -*- coding: utf-8 -*-
"""
步行可达分析（walk 面板数据源）   运行：C:\\Miniconda3_GIS\\envs\\gis\\python.exe
产出 data/walk.json：
  · 路网规模与密度（按 highway 分组）
  · 路网绕行系数（Dijkstra 实测路网距离 ÷ 欧氏距离，逐小区）
  · 步行阻抗曲线（5/10/15 min 等时圈等效半径 vs 理想直线半径，青年/老年双口径）
  · 障碍点统计（Obstacle_Points.shp）与逐小区圈内障碍 / 最近障碍清单

坐标基准（务必遵守）：
  roads / facilities / obstacle → 真实 WGS84
  origins / 等时圈 / studyarea  → GCJ-02 数值
  故：① 路由前把起点 GCJ→WGS84；② 障碍点 WGS84→GCJ 后再与等时圈做包含判断。
"""
import json, math, heapq, os
from collections import defaultdict

D = r'D:/天枢杯/vibe-coding/data'
OUT = os.path.join(D, 'walk.json')
OB_SHP = r'D:/天枢杯/数据/Road/Obstacle/Obstacle_Points.shp'

LAT0, LON0 = 24.8804, 102.8245
M_LAT = 110574.0
M_LON = 111320.0 * math.cos(math.radians(LAT0))
GRID = 6
A, EE = 6378245.0, 0.00669342162296594323


def m(p, q):
    return math.hypot((p[0] - q[0]) * M_LON, (p[1] - q[1]) * M_LAT)


def key(p):
    return (round(p[0], GRID), round(p[1], GRID))


def _tl(x, y):
    r = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    r += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
    r += (20.0 * math.sin(y * math.pi) + 40.0 * math.sin(y / 3.0 * math.pi)) * 2.0 / 3.0
    r += (160.0 * math.sin(y / 12.0 * math.pi) + 320 * math.sin(y * math.pi / 30.0)) * 2.0 / 3.0
    return r


def _tg(x, y):
    r = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    r += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
    r += (20.0 * math.sin(x * math.pi) + 40.0 * math.sin(x / 3.0 * math.pi)) * 2.0 / 3.0
    r += (150.0 * math.sin(x / 12.0 * math.pi) + 300.0 * math.sin(x / 30.0 * math.pi)) * 2.0 / 3.0
    return r


def wgs2gcj(lon, lat):
    dlat = _tl(lon - 105.0, lat - 35.0)
    dlon = _tg(lon - 105.0, lat - 35.0)
    rl = lat / 180.0 * math.pi
    mm = math.sin(rl); mm = 1 - EE * mm * mm
    sm = math.sqrt(mm)
    dlat = (dlat * 180.0) / ((A * (1 - EE)) / (mm * sm) * math.pi)
    dlon = (dlon * 180.0) / (A / sm * math.cos(rl) * math.pi)
    return lon + dlon, lat + dlat


def gcj2wgs(lon, lat):
    """反解：以 GCJ 点处的偏移量回减（残余误差 <1 m）"""
    dlat = _tl(lon - 105.0, lat - 35.0)
    dlon = _tg(lon - 105.0, lat - 35.0)
    rl = lat / 180.0 * math.pi
    mm = math.sin(rl); mm = 1 - EE * mm * mm
    sm = math.sqrt(mm)
    dlat = (dlat * 180.0) / ((A * (1 - EE)) / (mm * sm) * math.pi)
    dlon = (dlon * 180.0) / (A / sm * math.cos(rl) * math.pi)
    return lon - dlon, lat - dlat


def load(name):
    return json.load(open(os.path.join(D, name + '.geojson'), encoding='utf-8'))


# ================= 1. 路网：规模、密度、图 =================
roads = load('roads')
graph = defaultdict(list)
km_by = defaultdict(float)
GRP = {
    'motorway': '快速路与高速', 'trunk': '快速路与高速', 'motorway_link': '快速路与高速', 'trunk_link': '快速路与高速',
    'primary': '主干道', 'primary_link': '主干道', 'secondary': '主干道', 'secondary_link': '主干道',
    'tertiary': '次干道与支路', 'tertiary_link': '次干道与支路', 'residential': '次干道与支路',
    'unclassified': '次干道与支路', 'living_street': '次干道与支路', 'road': '次干道与支路',
    'service': '内部/服务道路', 'busway': '内部/服务道路', 'track': '内部/服务道路', 'construction': '内部/服务道路',
    'cycleway': '慢行与步道', 'footway': '慢行与步道', 'path': '慢行与步道', 'pedestrian': '慢行与步道', 'steps': '慢行与步道'
}
ORDER = ['主干道', '次干道与支路', '内部/服务道路', '慢行与步道', '快速路与高速', '其他']
nodes = set()
EXCL = {'motorway', 'trunk', 'motorway_link', 'trunk_link', 'construction'}   # 步行不可用
ped_graph = defaultdict(list)
ped_nodes = set()
for f in roads['features']:
    g = f['geometry']
    hw = f['properties'].get('highway') or 'other'
    ped = hw not in EXCL
    lines = [g['coordinates']] if g['type'] == 'LineString' else g['coordinates']
    for line in lines:
        for i in range(len(line) - 1):
            a, b = line[i], line[i + 1]
            ka, kb = key(a), key(b)
            w = m(a, b)
            if w <= 0:
                continue
            graph[ka].append((kb, w)); graph[kb].append((ka, w))
            km_by[GRP.get(hw, '其他')] += w / 1000.0
            nodes.add(ka); nodes.add(kb)
            if ped:
                ped_graph[ka].append((kb, w)); ped_graph[kb].append((ka, w))
                ped_nodes.add(ka); ped_nodes.add(kb)
# ---- 研究区内路网长度与密度（路网数据覆盖全区约 18×21 km，必须裁剪后再算密度）----
from shapely.geometry import shape as shp_shape, LineString
from shapely.ops import transform as shp_transform

def to_m(p):
    return ((p[0] - LON0) * M_LON, (p[1] - LAT0) * M_LAT)

sa_poly_m = shp_transform(lambda x, y: to_m((x, y)),
                          shp_shape(load('studyarea')['features'][0]['geometry']))
km_in, km_in_by = 0.0, defaultdict(float)
sa_buf = sa_poly_m.buffer(1.0)
for f in roads['features']:
    g = f['geometry']
    hw = f['properties'].get('highway') or 'other'
    lines = [g['coordinates']] if g['type'] == 'LineString' else g['coordinates']
    for line in lines:
        pts = [to_m(wgs2gcj(*c)) for c in line]      # 路网 WGS84 → GCJ 后与研究区同框
        ls = LineString(pts)
        if not ls.intersects(sa_buf):
            continue
        L = ls.intersection(sa_poly_m).length
        km_in += L / 1000.0
        km_in_by[GRP.get(hw, '其他')] += L / 1000.0
nodes = list(nodes)
ped_nodes = list(ped_nodes)
total_km = sum(km_by.values())
km2 = float(load('studyarea')['features'][0]['properties']['km2'])

# ================= 2. 绕行系数 =================
fac_pts = [f['geometry']['coordinates'] for f in load('facilities')['features']]
ori_gj = load('origins')
ori_wgs = {str(101 + i): tuple(gcj2wgs(*f['geometry']['coordinates']))
           for i, f in enumerate(ori_gj['features'])}


def nearest_node(p, pool):
    best, bd = None, 1e18
    for n in pool:
        d = m(p, n)
        if d < bd:
            bd, best = d, n
    return best, bd


def dijkstra(src, cutoff, adj=None):
    adj = adj or graph
    dist = {src: 0.0}
    pq = [(0.0, src)]
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist.get(u, 1e18) + 1e-9:
            continue
        if d > cutoff:
            break
        for v, w in adj[u]:
            nd = d + w
            if nd < dist.get(v, 1e18) and nd <= cutoff:
                dist[v] = nd
                heapq.heappush(pq, (nd, v))
    return dist


CUT = 2500.0
def median(v):
    v = sorted(v)
    n = len(v)
    return v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2.0


SNAP = 80.0              # 吸附阈值：超过说明该点不直接临步行路网（如园区内部）
LO, NSAMP = 150.0, 12    # 样本直线距离下限 150 m（排除跨围墙贴脸样本）× 最近 12 处设施
detour, detour_vals = {}, []
for fid, op in ori_wgs.items():
    no, d0 = nearest_node(op, ped_nodes)
    cand = [(m(op, fp), fp) for fp in fac_pts]
    cand = [t for t in cand if LO <= t[0] <= 900]
    cand.sort(key=lambda t: t[0])
    picked = []
    for eu, fp in cand:
        nf, d1 = nearest_node(fp, ped_nodes)
        if d1 <= SNAP:
            picked.append((eu, nf, d1))
        if len(picked) >= NSAMP:
            break
    if not picked:
        detour[fid] = None
        continue
    dd = dijkstra(no, CUT, ped_graph)
    ratios = []
    for eu, nf, d1 in picked:
        net = dd.get(nf)
        if net is None:
            continue
        ratios.append((d0 + net + d1) / eu)
    if ratios:
        detour[fid] = round(median(ratios), 3)      # 中位数，抗离群
        detour_vals.append(detour[fid])
    else:
        detour[fid] = None

detour_avg = round(sum(detour_vals) / len(detour_vals), 3) if detour_vals else None

# ================= 3. 等时圈等效半径（阻抗曲线） =================
def area_m2(geom):
    """局部等距投影下带洞多边形面积（外环 − 内环），畸变 <0.1%，足够作相对比较"""
    t = geom['type']
    polys = [geom['coordinates']] if t == 'Polygon' else \
        (geom['coordinates'] if t == 'MultiPolygon' else [])
    tot = 0.0
    for poly in polys:
        for ri, ring in enumerate(poly):
            if len(ring) < 3:
                continue
            s = 0.0
            for i in range(len(ring) - 1):
                x1, y1 = (ring[i][0] - LON0) * M_LON, (ring[i][1] - LAT0) * M_LAT
                x2, y2 = (ring[i + 1][0] - LON0) * M_LON, (ring[i + 1][1] - LAT0) * M_LAT
                s += x1 * y2 - x2 * y1
            a = abs(s) / 2.0
            tot += a if ri == 0 else -a
    return abs(tot)


LEVELS = [5, 10, 15]
SPEED = {'std': 80.0, 'elder': 60.0}
iso3 = {}
for mode, src in (('std', 'iso_std3'), ('elder', 'iso_elder3')):
    d = defaultdict(dict)
    for f in load(src)['features']:
        d[str(f['properties']['fid'])][str(f['properties']['lvl'])] = \
            math.sqrt(area_m2(f['geometry']) / math.pi)
    iso3[mode] = d

walk = {}
for mode in ('std', 'elder'):
    v = SPEED[mode]
    per = {}
    for fid in iso3[mode]:
        row = {'rEff': {}, 'ideal': {}, 'eff': {}, 'detour': detour.get(fid)}
        for lv in LEVELS:
            r = iso3[mode][fid].get(str(lv))
            idl = v * lv
            row['rEff'][lv] = int(round(r)) if r else None
            row['ideal'][lv] = int(round(idl))
            row['eff'][lv] = round(r / idl, 3) if r else None
        per[fid] = row
    walk[mode] = per

# ================= 4. 障碍点 =================
import geopandas as gpd
from shapely.geometry import shape, Point

g = gpd.read_file(OB_SHP, encoding='utf-8')
if g.crs is None:
    raise SystemExit('障碍点缺少坐标系')
g = g.to_crs('EPSG:4326')

def clean(v):
    if v is None:
        return ''
    s = str(v).strip()
    return '' if s.lower() in ('nan', 'none', 'null') else s


obstacles, by_type, by_sev, by_sub = [], defaultdict(int), defaultdict(int), defaultdict(int)
for _, r in g.iterrows():
    lon, lat = float(r.geometry.x), float(r.geometry.y)
    glon, glat = wgs2gcj(lon, lat)
    t = clean(r.get('TYPE'))
    sub = clean(r.get('SUBTYPE'))
    sev = clean(r.get('SEVERITY'))
    by_type[t] += 1; by_sev[sev] += 1; by_sub[(t, sub)] += 1
    obstacles.append({
        'id': clean(r.get('OBST_ID')), 'type': t, 'sub': sub, 'sev': sev,
        'road': clean(r.get('ROAD_NAME')), 'hw': clean(r.get('HIGHWAY')),
        'dist': round(float(r.get('DIST_NET') or 0), 1),
        'note': clean(r.get('NOTE')),
        'lon': round(lon, 6), 'lat': round(lat, 6), 'gx': glon, 'gy': glat
    })

iso15 = {mode: {str(f['properties']['fid']): shape(f['geometry'])
                for f in load(src)['features']}
         for mode, src in (('std', 'iso_std15'), ('elder', 'iso_elder15'))}

obs = {}
for mode in ('std', 'elder'):
    per = {}
    for fid, poly in iso15[mode].items():
        base = load('origins')['features'][int(fid) - 101]['geometry']['coordinates']
        base = tuple(base)                       # GCJ 数值
        cnt = {'total': 0, '高': 0, '中': 0, '低': 0}
        near = []
        for o in obstacles:
            pt = Point(o['gx'], o['gy'])
            if poly.contains(pt) or poly.touches(pt):
                cnt['total'] += 1
                cnt[o['sev']] = cnt.get(o['sev'], 0) + 1
            near.append((m((o['gx'], o['gy']), base), o))
        near.sort(key=lambda t: t[0])
        cnt['near'] = [{'id': o['id'], 'type': o['type'], 'sub': o['sub'], 'sev': o['sev'],
                        'road': o['road'], 'hw': o['hw'], 'd': int(round(d)),
                        'note': o['note'][:70]} for d, o in near[:10]]
        per[fid] = cnt
    obs[mode] = per

meta = {
    'roadKm': round(km_in, 1),                     # 研究区内
    'roadKmAll': round(total_km, 1),               # 路网数据总规模（全区）
    'roadDensity': round(km_in / km2, 2),
    'km2': km2,
    'byClass': [{'k': k, 'km': round(km_in_by[k], 1),
                 'pct': round(km_in_by[k] / km_in * 100, 1)}
                for k in ORDER if km_in_by.get(k)],
    'detourAvg': detour_avg,
    'detourMin': round(min(detour_vals), 3) if detour_vals else None,
    'detourMax': round(max(detour_vals), 3) if detour_vals else None,
    'speed': SPEED, 'levels': LEVELS,
    'obsTotal': len(obstacles),
    'obsByType': dict(by_type), 'obsBySev': dict(by_sev),
    'obsBySub': [{'type': t, 'sub': s, 'n': n} for (t, s), n in
                 sorted(by_sub.items(), key=lambda kv: -kv[1])]
}

json.dump({'meta': meta, 'walk': walk, 'obs': obs,
           'points': [{'id': o['id'], 'type': o['type'], 'sub': o['sub'], 'sev': o['sev'],
                       'lon': o['lon'], 'lat': o['lat'], 'road': o['road']} for o in obstacles]},
          open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

print('walk.json %.1f KB' % (os.path.getsize(OUT) / 1024))
print('研究区内路网 %.1f km · 密度 %.2f km/km²（数据总规模 %.1f km）· 绕行均值 %.3f（%.3f–%.3f）'
      % (km_in, km_in / km2, total_km, detour_avg or 0, min(detour_vals), max(detour_vals)))
print('障碍点 %d · 类型 %s · 优先级 %s' % (len(obstacles), dict(by_type), dict(by_sev)))
for fid in ('101', '104'):
    print(fid, 'rEff', walk['std'][fid]['rEff'], 'eff', walk['std'][fid]['eff'],
          '绕行', walk['std'][fid]['detour'], '圈内障碍', obs['std'][fid]['total'])
