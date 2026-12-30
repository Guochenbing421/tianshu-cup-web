# -*- coding: utf-8 -*-
"""把楼栋矩形（相对小区中心的东/北米坐标）画回卫星影像，用于校验读数。

楼栋参数：cx, cy（东/北，米）、L（长轴米）、W（短轴米）、deg（长轴方位角，自正东逆时针）
"""
import json, math, os
import cv2
import numpy as np

OUT = r'D:/_wb_tmp/sat'
N = 2 ** 18
MPP = 0.5418


def center_px(name):
    md = json.load(open(os.path.join(OUT, name + '.json')))
    lon, lat = md['center_gcj']
    tl = md['top_left_gcj']
    def f(lo, la):
        x = (lo + 180.0) / 360.0 * N * 256.0
        s = math.sin(math.radians(la))
        y = (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * N * 256.0
        return x, y
    ax, ay = f(lon, lat)
    bx, by = f(tl[0], tl[1])
    return ax - bx, ay - by


def rect_pts(cx, cy, L, W, deg):
    """返回图像像素坐标下的四个角（注意：cy 是向北为正，故像素 y 取负）"""
    th = math.radians(deg)
    ux, uy = math.cos(th), math.sin(th)      # 长轴单位向量（东/北）
    vx, vy = -uy, ux                          # 短轴单位向量
    pts = []
    for s1, s2 in ((1, 1), (-1, 1), (-1, -1), (1, -1)):
        mx = cx + s1 * L / 2 * ux + s2 * W / 2 * vx
        my = cy + s1 * L / 2 * uy + s2 * W / 2 * vy
        pts.append((mx, my))
    return pts


def draw(name, items, tag, scale=2.0, roi=250):
    img = cv2.imread(os.path.join(OUT, name + '.png'))
    cx, cy = center_px(name)
    r = int(roi / MPP)
    x0, y0 = int(cx - r), int(cy - r)
    sub = img[y0:y0 + 2 * r, x0:x0 + 2 * r].copy()
    # 提亮
    lab = cv2.cvtColor(sub, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l = cv2.createCLAHE(clipLimit=2.6, tileGridSize=(8, 8)).apply(l)
    sub = cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)

    for it in items:
        pts = rect_pts(it[0], it[1], it[2], it[3], it[4])
        pxy = []
        for mx, my in pts:
            px = r + mx / MPP
            py = r - my / MPP
            pxy.append([int(px), int(py)])
        cv2.polylines(sub, [np.array(pxy, np.int32)], True, (0, 255, 255), 2)
        cv2.fillPoly(sub, [np.array(pxy, np.int32)], (0, 255, 255)) if False else None

    sub = cv2.resize(sub, None, fx=scale, fy=scale, interpolation=cv2.INTER_LANCZOS4)
    p = os.path.join(OUT, '%s_%s.png' % (name, tag))
    cv2.imwrite(p, sub)
    print(p, sub.shape)


# --- 惠景园：初版读数（长 50，宽 13.5，方位 -30°）---
HJY = [
    (-32, 2), (-132, 7.5), (-68.5, 41.5), (-22, 63),
    (150, 16), (186, 27),
    (-227, -33), (-138, -25), (-110, -44), (-144, -53),
    (102, -63), (206, -66), (156, -111), (66, -120),
    (102, -129), (30, -156), (138, -149),
]
items = [(x, y, 50, 13.5, -30) for x, y in HJY]
draw('huijingyuan', items, 'check')
