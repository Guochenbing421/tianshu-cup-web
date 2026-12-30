# -*- coding: utf-8 -*-
"""楼栋数字化结果：人工读数 + 归档。绘图校验与后续导出共用此表。

坐标：相对小区起点（summary.json origins 的 GCJ-02 经纬度）的东/北偏移，单位米。
角度：长轴方位角，自正东逆时针（负值 = 向东南倾斜）。
"""
import json, math, os
import cv2
import numpy as np

OUT = r'D:/_wb_tmp/sat'
N = 2 ** 18
MPP = 0.5418

# 惠景园：19 栋（长条板楼，橙棕坡屋顶，长轴约 -30°）
HJY = [
    (-10, 76), (-57, 63), (-122, 31), (-237, 87), (-198, 7),
    (-120, -28), (-25, -23), (-179, -62), (-79, -91),
    (225, 61), (166, 5), (197, -60), (88, -62),
    (-131, -122), (-10, -165),
    (158, -109), (69, -120), (28, -165), (127, -148),
]
HJY_L, HJY_W, HJY_D = 52.0, 14.0, -30.0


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
    th = math.radians(deg)
    ux, uy = math.cos(th), math.sin(th)
    vx, vy = -uy, ux
    return [(cx + s1 * L / 2 * ux + s2 * W / 2 * vx, cy + s1 * L / 2 * uy + s2 * W / 2 * vy)
            for s1, s2 in ((1, 1), (-1, 1), (-1, -1), (1, -1))]


def draw(name, seeds, L, W, deg, tag, roi=290, scale=2.0):
    img = cv2.imread(os.path.join(OUT, name + '.png'))
    cx, cy = center_px(name)
    r = int(roi / MPP)
    x0, y0 = int(cx - r), int(cy - r)
    sub = img[y0:y0 + 2 * r, x0:x0 + 2 * r].copy()
    lab = cv2.cvtColor(sub, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l = cv2.createCLAHE(clipLimit=2.6, tileGridSize=(8, 8)).apply(l)
    sub = cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)
    for i, (mx0, my0) in enumerate(seeds, 1):
        pts = rect_pts(mx0, my0, L, W, deg)
        pxy = np.array([[int(r + mx / MPP), int(r - my / MPP)] for mx, my in pts], np.int32)
        cv2.polylines(sub, [pxy], True, (0, 255, 255), 2)
        c = pxy.mean(axis=0).astype(int)
        cv2.putText(sub, str(i), (c[0] - 7, c[1] + 5), cv2.FONT_HERSHEY_SIMPLEX,
                    0.5, (0, 0, 0), 3, cv2.LINE_AA)
        cv2.putText(sub, str(i), (c[0] - 7, c[1] + 5), cv2.FONT_HERSHEY_SIMPLEX,
                    0.5, (0, 255, 255), 1, cv2.LINE_AA)
    sub = cv2.resize(sub, None, fx=scale, fy=scale, interpolation=cv2.INTER_LANCZOS4)
    p = os.path.join(OUT, '%s_%s.png' % (name, tag))
    cv2.imwrite(p, sub)
    print(p, sub.shape)


if __name__ == '__main__':
    draw('huijingyuan', HJY, HJY_L, HJY_W, HJY_D, 'v3')
