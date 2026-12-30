# -*- coding: utf-8 -*-
"""生成高可读性的米制网格分块图（网格坐标 = 相对小区中心的东/北偏移，米）。"""
import json, math, os
import cv2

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


def make(name, tag, mx0, my0, w_m, h_m, scale=3.0):
    img = cv2.imread(os.path.join(OUT, name + '.png'))
    hgt, wid = img.shape[:2]
    cx, cy = center_px(name)
    px0 = cx + (mx0 - w_m / 2) / MPP
    px1 = cx + (mx0 + w_m / 2) / MPP
    py0 = cy - (my0 + h_m / 2) / MPP
    py1 = cy - (my0 - h_m / 2) / MPP
    px0, px1 = max(0, int(px0)), min(wid, int(px1))
    py0, py1 = max(0, int(py0)), min(hgt, int(py1))
    crop = img[py0:py1, px0:px1].copy()
    crop = cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_LANCZOS4)
    lab = cv2.cvtColor(crop, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l = cv2.createCLAHE(clipLimit=2.4, tileGridSize=(8, 8)).apply(l)
    crop = cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)

    h, w = crop.shape[:2]
    mleft = (px0 - cx) * MPP
    mtop = -(py0 - cy) * MPP

    def X(mx):
        return int((mx - mleft) / MPP * scale)

    def Y(my):
        return int((mtop - my) / MPP * scale)

    # 10m 细线
    for mx in range(int(math.floor(mleft / 10) * 10), int(mleft + w_m) + 10, 10):
        x = X(mx)
        if 0 <= x < w:
            cv2.line(crop, (x, 0), (x, h), (90, 110, 120), 1)
    for my in range(int(math.floor((mtop - (h / scale) * MPP) / 10) * 10), int(mtop) + 10, 10):
        y = Y(my)
        if 0 <= y < h:
            cv2.line(crop, (0, y), (w, y), (90, 110, 120), 1)
    # 50m 主格 + 大字标注
    for mx in range(int(math.floor(mleft / 50) * 50), int(mleft + w_m) + 50, 50):
        x = X(mx)
        if 0 <= x < w:
            cv2.line(crop, (x, 0), (x, h), (0, 60, 255), 2)
            cv2.putText(crop, '%d' % mx, (x + 3, 22), cv2.FONT_HERSHEY_SIMPLEX,
                        0.62, (0, 0, 0), 4, cv2.LINE_AA)
            cv2.putText(crop, '%d' % mx, (x + 3, 22), cv2.FONT_HERSHEY_SIMPLEX,
                        0.62, (60, 255, 255), 2, cv2.LINE_AA)
    for my in range(int(math.floor((mtop - (h / scale) * MPP) / 50) * 50), int(mtop) + 50, 50):
        y = Y(my)
        if 0 <= y < h:
            cv2.line(crop, (0, y), (w, y), (0, 60, 255), 2)
            cv2.putText(crop, '%d' % my, (3, y - 5), cv2.FONT_HERSHEY_SIMPLEX,
                        0.62, (0, 0, 0), 4, cv2.LINE_AA)
            cv2.putText(crop, '%d' % my, (3, y - 5), cv2.FONT_HERSHEY_SIMPLEX,
                        0.62, (60, 255, 255), 2, cv2.LINE_AA)
    # 中心十字（小区起点）
    if 0 <= X(0) < w and 0 <= Y(0) < h:
        cv2.drawMarker(crop, (X(0), Y(0)), (255, 255, 0), cv2.MARKER_CROSS, 26, 3)
    p = os.path.join(OUT, '%s_%s.png' % (name, tag))
    cv2.imwrite(p, crop)
    print(p, crop.shape)


if __name__ == '__main__':
    # 惠景园：楼群约 mx[-320,250] my[-190,280]，分 4 块
    make('huijingyuan', 'W1', -180, 140, 300, 250)
    make('huijingyuan', 'W2', 110, 140, 300, 250)
    make('huijingyuan', 'W3', -180, -100, 300, 250)
    make('huijingyuan', 'W4', 110, -100, 300, 250)
    # 锦澜府
    make('jinlanfu', 'W1', -160, 120, 300, 250)
    make('jinlanfu', 'W2', 120, 120, 300, 250)
    make('jinlanfu', 'W3', -160, -120, 300, 250)
    make('jinlanfu', 'W4', 120, -120, 300, 250)
