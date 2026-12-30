# -*- coding: utf-8 -*-
"""生成"卫星影像 + 新增楼栋白模"叠加示意图，用于直观核对楼位与呈现效果。"""
import json, math, os, io
import cv2
import numpy as np
from shapely.geometry import Polygon

OUT = r'D:/_wb_tmp/sat'
MPP = 0.5418
N = 2 ** 18
DATA = r'E:/天枢杯/vibe-coding/data'


def center_px(name):
    md = json.load(open(os.path.join(OUT, name + '.json')))
    def f(lo, la):
        x = (lo + 180.0) / 360.0 * N * 256.0
        s = math.sin(math.radians(la))
        y = (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * N * 256.0
        return x, y
    ax, ay = f(*md['center_gcj'])
    bx, by = f(*md['top_left_gcj'])
    return ax - bx, ay - by


PI = math.pi
A = 6378245.0
EE = 0.00669342162296594323


def _tlat(x, y):
    r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * math.sqrt(abs(x))
    r += (20 * math.sin(6 * x * PI) + 20 * math.sin(2 * x * PI)) * 2 / 3
    r += (20 * math.sin(y * PI) + 40 * math.sin(y / 3 * PI)) * 2 / 3
    r += (160 * math.sin(y / 12 * PI) + 320 * math.sin(y * PI / 30)) * 2 / 3
    return r


def _tlng(x, y):
    r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * math.sqrt(abs(x))
    r += (20 * math.sin(6 * x * PI) + 20 * math.sin(2 * x * PI)) * 2 / 3
    r += (20 * math.sin(x * PI) + 40 * math.sin(x / 3 * PI)) * 2 / 3
    r += (150 * math.sin(x / 12 * PI) + 300 * math.sin(x / 30 * PI)) * 2 / 3
    return r


def wgs2gcj(lat, lng):
    dlat = _tlat(lng - 105.0, lat - 35.0)
    dlng = _tlng(lng - 105.0, lat - 35.0)
    rad = lat / 180.0 * PI
    magic = 1 - EE * math.sin(rad) ** 2
    sq = math.sqrt(magic)
    dlat = (dlat * 180.0) / ((A * (1 - EE)) / (magic * sq) * PI)
    dlng = (dlng * 180.0) / (A / sq * math.cos(rad) * PI)
    return lat + dlat, lng + dlng


def render(name, label, roi_m=270, scale=2.2):
    img = cv2.imread(os.path.join(OUT, name + '.png'))
    cx, cy = center_px(name)
    r = int(roi_m / MPP)
    x0, y0 = int(cx - r), int(cy - r)
    sub = img[y0:y0 + 2 * r, x0:x0 + 2 * r].copy()
    lab = cv2.cvtColor(sub, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l = cv2.createCLAHE(clipLimit=2.4, tileGridSize=(8, 8)).apply(l)
    sub = cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)

    B = json.load(io.open(os.path.join(DATA, 'buildings.geojson'), encoding='utf-8'))
    fs = [f for f in B['features'] if f['properties'].get('src') == 'reconstructed' and label in f['properties']['name']]
    overlay = sub.copy()
    for f in fs:
        poly = Polygon(f['geometry']['coordinates'][0])
        pts = []
        for lon, lat in poly.exterior.coords:
            glat, glon = wgs2gcj(lat, lon)
            px = r + (glon - center_lon) * 101000 / MPP
            py = r - (glat - center_lat) * 110574 / MPP
            pts.append([int(px), int(py)])
        cv2.fillPoly(overlay, [np.array(pts, np.int32)], (245, 243, 238))
        cv2.polylines(overlay, [np.array(pts, np.int32)], True, (60, 110, 200), 2)
    out = cv2.addWeighted(overlay, 0.62, sub, 0.38, 0)
    for f in fs:
        poly = Polygon(f['geometry']['coordinates'][0])
        pts = []
        for lon, lat in poly.exterior.coords:
            glat, glon = wgs2gcj(lat, lon)
            pts.append([int(r + (glon - center_lon) * 101000 / MPP),
                        int(r - (glat - center_lat) * 110574 / MPP)])
        cv2.polylines(out, [np.array(pts, np.int32)], True, (70, 120, 210), 2)
    out = cv2.resize(out, None, fx=scale, fy=scale, interpolation=cv2.INTER_LANCZOS4)
    p = os.path.join(OUT, '%s_sim.png' % name)
    cv2.imwrite(p, out)
    print(p, out.shape, '%d 栋' % len(fs))


S = json.load(io.open(os.path.join(DATA, 'summary.json'), encoding='utf-8'))
org = {o['fid']: o for o in S['origins']}
center_lon, center_lat = org[117]['lon'], org[117]['lat']
render('huijingyuan', '惠景园')
center_lon, center_lat = org[110]['lon'], org[110]['lat']
render('jinlanfu', '中交')
