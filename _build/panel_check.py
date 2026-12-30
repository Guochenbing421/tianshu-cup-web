# -*- coding: utf-8 -*-
"""楼栋标注分块校验图：把当前楼栋列表按象限分块放大，带编号与米制网格。"""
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
    th = math.radians(deg)
    ux, uy = math.cos(th), math.sin(th)
    vx, vy = -uy, ux
    return [(cx + s1 * L / 2 * ux + s2 * W / 2 * vx, cy + s1 * L / 2 * uy + s2 * W / 2 * vy)
            for s1, s2 in ((1, 1), (-1, 1), (-1, -1), (1, -1))]


def panel(name, items, tag, mx0, my0, w_m, h_m, scale):
    img = cv2.imread(os.path.join(OUT, name + '.png'))
    cx, cy = center_px(name)
    px0 = cx + (mx0 - w_m / 2) / MPP
    px1 = cx + (mx0 + w_m / 2) / MPP
    py0 = cy - (my0 + h_m / 2) / MPP
    py1 = cy - (my0 - h_m / 2) / MPP
    px0, px1 = max(0, int(px0)), min(img.shape[1], int(px1))
    py0, py1 = max(0, int(py0)), min(img.shape[0], int(py1))
    sub = img[py0:py1, px0:px1].copy()
    lab = cv2.cvtColor(sub, cv2.COLOR_BGR2LAB)
    l, a, b = cv2.split(lab)
    l = cv2.createCLAHE(clipLimit=2.8, tileGridSize=(8, 8)).apply(l)
    sub = cv2.cvtColor(cv2.merge([l, a, b]), cv2.COLOR_LAB2BGR)
    sub = cv2.resize(sub, None, fx=scale, fy=scale, interpolation=cv2.INTER_LANCZOS4)
    h, w = sub.shape[:2]

    def X(mx):
        return int((cx + mx / MPP - px0) * scale)

    def Y(my):
        return int((cy - my / MPP - py0) * scale)

    # 25m 网格
    for mx in range(-400, 401, 25):
        x = X(mx)
        if 0 <= x < w:
            major = mx % 50 == 0
            cv2.line(sub, (x, 0), (x, h), (0, 60, 255) if major else (140, 170, 190), 2 if major else 1)
            if major:
                cv2.putText(sub, '%d' % mx, (x + 2, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 3, cv2.LINE_AA)
                cv2.putText(sub, '%d' % mx, (x + 2, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (60, 255, 255), 1, cv2.LINE_AA)
    for my in range(-400, 401, 25):
        y = Y(my)
        if 0 <= y < h:
            major = my % 50 == 0
            cv2.line(sub, (0, y), (w, y), (0, 60, 255) if major else (140, 170, 190), 2 if major else 1)
            if major:
                cv2.putText(sub, '%d' % my, (2, y - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 3, cv2.LINE_AA)
                cv2.putText(sub, '%d' % my, (2, y - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (60, 255, 255), 1, cv2.LINE_AA)
    for it in items:
        pts = rect_pts(it['cx'], it['cy'], it['L'], it['W'], it['deg'])
        pxy = np.array([[X(mx), Y(my)] for mx, my in pts], np.int32)
        cv2.polylines(sub, [pxy], True, (0, 255, 255), 2)
        c = pxy.mean(axis=0).astype(int)
        cv2.putText(sub, str(it['id']), (c[0] - 8, c[1] + 6), cv2.FONT_HERSHEY_SIMPLEX,
                    0.6, (0, 0, 0), 4, cv2.LINE_AA)
        cv2.putText(sub, str(it['id']), (c[0] - 8, c[1] + 6), cv2.FONT_HERSHEY_SIMPLEX,
                    0.6, (0, 255, 255), 2, cv2.LINE_AA)
    p = os.path.join(OUT, '%s_%s.png' % (name, tag))
    cv2.imwrite(p, sub)
    print(p, sub.shape)


if __name__ == '__main__':
    items = json.load(open(os.path.join(OUT, 'huijingyuan_refined.json')))
    print(len(items), 'items')
    panel('huijingyuan', items, 'Q1', -120, 0, 260, 200, 3.4)
    panel('huijingyuan', items, 'Q2', 110, 0, 260, 200, 3.4)
    panel('huijingyuan', items, 'Q3', -120, -140, 260, 180, 3.4)
    panel('huijingyuan', items, 'Q4', 110, -140, 260, 180, 3.4)
