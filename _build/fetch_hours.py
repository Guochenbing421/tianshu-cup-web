# -*- coding: utf-8 -*-
"""采集研究区内设施的营业时间（高德 POI opentime 字段），匹配回 facilities.geojson。

用法（Key 丢失需重填，当年 fetch_poi.py 的 Key 未留存）：
    D:/Python310/python.exe fetch_hours.py --key 你的高德Web服务Key
    或设环境变量 AMAP_KEY 后直接运行

原理：
    1. 读取 data/facilities.geojson（2251 条，含 KW 原始检索词字段）；
    2. 对每个唯一 KW 调高德 place/polygon 检索（extensions=all，带 opentime），
       检索范围 = 设施坐标外扩 500 m 的矩形（高德 polygon 参数为 GCJ-02，
       与 WGS84 的 ~300 m 偏差由外扩缓冲吸收）；
    3. 名称归一化后精确匹配 + 模糊匹配（相似度 ≥0.75 且换算距离 ≤200 m），
       把 opentime 回填到设施；
    4. 输出 data/hours.json：
         items = { 设施Name: {kw, raw, open24, segs:[[起,止],...]分钟} }
         meta  = {date, total, matched, parsed, cov, cov_parsed}
       未匹配/无法解析的设施**不出现在 items 里**（前端按“常规营业”处理，
       覆盖率如实写入 meta，不冒充全量）。

    解析规则：HH:MM-HH:mm 多段（支持中英文分隔符）、跨天（止<起自动 +1440）、
    24 小时营业（含“24小时/全天/00:00-24:00”）。
"""
import argparse
import datetime
import difflib
import io
import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FAC_PATH = os.path.join(BASE, 'data', 'facilities.geojson')
OUT_PATH = os.path.join(BASE, 'data', 'hours.json')
API = 'https://restapi.amap.com/v5/place/around'   # v5 才返回 business.opentime_week（v3 已下线营业时间）
SLEEP = 0.36          # 免费个人 Key QPS≈3
MAX_PAGE = 6


def norm_name(s):
    s = str(s or '').strip().replace('（', '(').replace('）', ')')
    return re.sub(r'\s+', '', s).lower()


def parse_hours(raw):
    """解析营业时间字符串 → (open24, segs)。segs 为 [起分钟, 止分钟]，跨天自动 +1440。"""
    if not raw:
        return False, []
    t = str(raw).strip()
    if re.search(r'24小时|全天|00:00[-–—至~]24:00|0000[-–—~]2400', t, re.I):
        return True, []
    segs = []
    for m in re.finditer(r'(\d{1,2})[:：]?(\d{2})\s*[-–—至~]\s*(\d{1,2})[:：]?(\d{2})', t):
        a = int(m.group(1)) * 60 + int(m.group(2))
        b = int(m.group(3)) * 60 + int(m.group(4))
        if a == 0 and b == 1440:
            return True, []
        if b <= a:
            b += 1440                     # 跨天（22:00-02:00）
        segs.append([a, min(b, 2880)])
    segs.sort()
    return False, segs


def gcj2wgs(lng, lat):
    """GCJ-02 → WGS-84 近似反演（迭代 2 次，误差 <1m，足够匹配用）。"""
    a = 6378245.0
    ee = 0.00669342162296594323

    def tlat(x, y):
        ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
        ret += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
        ret += (20.0 * math.sin(y * math.pi) + 40.0 * math.sin(y / 3.0 * math.pi)) * 2.0 / 3.0
        ret += (160.0 * math.sin(y / 12.0 * math.pi) + 320 * math.sin(y * math.pi / 30.0)) * 2.0 / 3.0
        return ret

    def tlng(x, y):
        ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
        ret += (20.0 * math.sin(6.0 * x * math.pi) + 20.0 * math.sin(2.0 * x * math.pi)) * 2.0 / 3.0
        ret += (20.0 * math.sin(x * math.pi) + 40.0 * math.sin(x / 3.0 * math.pi)) * 2.0 / 3.0
        ret += (150.0 * math.sin(x / 12.0 * math.pi) + 300.0 * math.sin(x / 30.0 * math.pi)) * 2.0 / 3.0
        return ret

    wgslng, wgslat = lng, lat
    for _ in range(2):
        dlat = tlat(wgslng - 105.0, wgslat - 35.0)
        dlng = tlng(wgslng - 105.0, wgslat - 35.0)
        radlat = wgslat / 180.0 * math.pi
        magic = math.sin(radlat)
        magic = 1 - ee * magic * magic
        sqrtmagic = math.sqrt(magic)
        dlat = (dlat * 180.0) / ((a * (1 - ee)) / (magic * sqrtmagic) * math.pi)
        dlng = (dlng * 180.0) / (a / sqrtmagic * math.cos(radlat) * math.pi)
        wgslng, wgslat = lng - dlng, lat - dlat
    return wgslng, wgslat


def dist_m(lng1, lat1, lng2, lat2):
    return math.hypot((lng1 - lng2) * 111320 * math.cos(math.radians(lat1)),
                      (lat1 - lat2) * 110540)


def amap_get(params, key, retries=3):
    params['key'] = key
    url = API + '?' + urllib.parse.urlencode(params)
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'hours-crawler/1.0'})
            with urllib.request.urlopen(req, timeout=15) as r:
                return json.loads(r.read().decode('utf-8'))
        except Exception as e:
            if i == retries - 1:
                print('  [warn] 请求失败 %s: %s' % (params.get('keywords'), e))
                return None
            time.sleep(1.2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--key', default=os.environ.get('AMAP_KEY', ''),
                    help='高德 Web 服务 Key（当年 fetch_poi.py 用过的那把）')
    args = ap.parse_args()
    if not args.key or len(args.key) < 20:
        print('还没有填高德 Key。用法：D:/Python310/python.exe fetch_hours.py --key 你的32位Key')
        print('（Key 在高德开放平台 console.amap.com → 应用管理 → Web服务）')
        sys.exit(0)

    with io.open(FAC_PATH, encoding='utf-8') as f:
        fc = json.load(f)
    facs = []
    for ft in fc['features']:
        pr = ft['properties']
        c = ft['geometry']['coordinates']
        facs.append({'name': pr.get('Name') or pr.get('Cat') or '设施',
                     'kw': pr.get('KW') or '', 'lng': c[0], 'lat': c[1]})
    print('设施 %d 条，唯一 KW %d 个' % (len(facs),
          len({x['kw'] for x in facs if x['kw']})))

    # 检索中心：设施几何中心（WGS≈GCJ 差数百米，被 3 km 半径吸收）
    cx = sum(x['lng'] for x in facs) / len(facs)
    cy = sum(x['lat'] for x in facs) / len(facs)
    loc = '%.6f,%.6f' % (cx, cy)

    kws = sorted({x['kw'] for x in facs if x['kw']})
    pois = {}                                    # normName -> poi dict（去重）
    for kw in kws:
        got = 0
        for page in range(1, MAX_PAGE + 1):
            res = amap_get({'keywords': kw, 'location': loc, 'radius': 3000,
                            'show_fields': 'business', 'page_size': 25,
                            'page_num': page, 'output': 'json'}, args.key)
            if not res or res.get('status') != '1':
                break
            plist = res.get('pois', []) or []
            for p in plist:
                nm = p.get('name', '')
                locstr = p.get('location', '')
                biz = p.get('business') or {}
                raw = biz.get('opentime_week') or biz.get('opentime_today') or ''
                if nm and locstr:
                    nn = norm_name(nm)
                    if nn and nn not in pois:
                        pois[nn] = {'name': nm, 'kw': kw, 'raw': raw,
                                    'lnglat': [float(x) for x in locstr.split(',')]}
            got += len(plist)
            if len(plist) < 25:
                break
            time.sleep(SLEEP)
        time.sleep(SLEEP)
        print('KW「%s」取回 %d 条（累计 %d）' % (kw, got, len(pois)))

    # 匹配回设施
    items = {}
    matched = parsed = 0
    # ---- 第二遍兜底：仍未命中的设施，直接拿设施名查 v5 place/around（一设施一请求）----
    direct = 0
    todo = [x for x in facs if norm_name(x['name']) not in pois]
    print('第二遍：对 %d 个未命中设施逐个按名直查…' % len(todo))
    for i, x in enumerate(todo):
        res = amap_get({'keywords': x['name'], 'location': '%.6f,%.6f' % (x['lng'], x['lat']),
                        'radius': 500, 'show_fields': 'business', 'page_size': 3,
                        'page_num': 1, 'output': 'json'}, args.key)
        if res and res.get('status') == '1':
            for p in (res.get('pois') or []):
                nn = norm_name(p.get('name', ''))
                raw = (p.get('business') or {}).get('opentime_week') \
                    or (p.get('business') or {}).get('opentime_today') or ''
                locstr = p.get('location', '')
                if not nn or not locstr:
                    continue
                r = difflib.SequenceMatcher(None, norm_name(x['name']), nn).ratio()
                try:
                    ll = [float(v) for v in locstr.split(',')]
                except ValueError:
                    continue
                if r >= 0.70 and raw:
                    # 直接以「设施名」为键存入，保证精确匹配阶段能命中
                    pois.setdefault(norm_name(x['name']),
                                    {'name': p.get('name'), 'kw': x['kw'],
                                     'raw': raw, 'lnglat': ll, 'direct': True})
                    direct += 1
                    break
        if (i + 1) % 100 == 0:
            print('  进度 %d/%d · 新命中 %d' % (i + 1, len(todo), direct))
        time.sleep(SLEEP)
    print('第二遍新增命中 %d' % direct)

    fac_by_norm = {}
    for x in facs:
        fac_by_norm.setdefault(norm_name(x['name']), []).append(x)
    poi_list = list(pois.values())
    for x in facs:
        nn = norm_name(x['name'])
        poi = None
        # ① 同 KW 内名称精确匹配
        cand = pois.get(nn)
        if cand and cand['kw'] == x['kw']:
            poi = cand
        # ② 同 KW 内模糊匹配
        if not poi:
            best, bs = None, 0.0
            for p in poi_list:
                if p['kw'] != x['kw'] or not p['raw']:
                    continue
                r = difflib.SequenceMatcher(None, nn, norm_name(p['name'])).ratio()
                if r > bs:
                    best, bs = p, r
            if best and bs >= 0.75:
                wg = gcj2wgs(best['lnglat'][0], best['lnglat'][1])
                if dist_m(x['lng'], x['lat'], wg[0], wg[1]) <= 200:
                    poi = best
        if not poi or not poi['raw']:
            continue
        matched += 1
        open24, segs = parse_hours(poi['raw'])
        if open24 or segs:
            parsed += 1
            items[x['name']] = {'kw': x['kw'], 'raw': poi['raw'],
                                'open24': open24, 'segs': segs}
    total = len(facs)
    meta = {'date': datetime.date.today().isoformat(),
            'total': total, 'matched': matched, 'parsed': parsed,
            'cov': round(parsed * 100.0 / total, 1),
            'src': '高德地图 POI v5 place/around business.opentime_week',
            'note': '未匹配或无法解析的设施按「常规营业」处理，不计入时段衰减'}
    with io.open(OUT_PATH, 'w', encoding='utf-8') as f:
        json.dump({'meta': meta, 'items': items}, f, ensure_ascii=False)
    print('-' * 50)
    print('设施 %d · 命中 POI %d · 解析出时间 %d · 覆盖率 %.1f%%' %
          (total, matched, parsed, meta['cov']))
    print('已写出 %s' % OUT_PATH)
    print('下一步：D:/Python310/python.exe _build/build_bundle.py 重新打包')


if __name__ == '__main__':
    main()
