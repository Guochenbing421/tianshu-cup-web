# -*- coding: utf-8 -*-
"""边缘闭合填充法：Canny -> 膨胀闭运算 -> 填充包围区域 -> 连通域 -> 形状过滤。"""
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


def run(name, roi_m=250):
    img = cv2.imread(os.path.join(OUT, name + '.png'))
    cx, cy = center_px(name)
    r = int(roi_m / MPP)
    x0, y0 = int(cx - r), int(cy - r)
    sub = img[y0:y0 + 2 * r, x0:x0 + 2 * r]
    gray = cv2.cvtColor(sub, cv2.COLOR_BGR2GRAY)
    gray = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8)).apply(gray)
    gray = cv2.GaussianBlur(gray, (3, 3), 0)
    edges = cv2.Canny(gray, 40, 110)
    # 连接断裂边缘
    k = np.ones((3, 3), np.uint8)
    e = cv2.dilate(edges, k, iterations=2)
    e = cv2.morphologyEx(e, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    # 取反后找连通域 = 被边缘围起来的块
    inv = cv2.bitwise_not(e)
    n, lab, stats, cents = cv2.connectedComponentsWithStats(inv, 4)
    M2 = MPP * MPP
    vis = sub.copy()
    items = []
    idx = 0
    for i in range(1, n):
        a = stats[i, cv2.CC_STAT_AREA]
        am = a * M2
        if am < 130 or am > 1500:
            continue
        w = stats[i, cv2.CC_STAT_WIDTH]
        h = stats[i, cv2.CC_STAT_HEIGHT]
        if min(w, h) < 6:
            continue
        pts = np.column_stack(np.where(lab == i))[:, ::-1].astype(np.int32)
        (rcx, rcy), (rw, rh), ang = cv2.minAreaRect(pts)
        lw, sw = max(rw, rh) * MPP, min(rw, rh) * MPP
        if lw / max(sw, 0.1) < 1.6 or sw < 7 or lw < 22:
            continue
        idx += 1
        mx = (x0 + rcx - cx) * MPP
        my = -(y0 + rcy - cy) * MPP
        items.append((idx, mx, my, lw, sw, ang))
        box = cv2.boxPoints(((rcx, rcy), (rw, rh), ang)).astype(np.int32)
        cv2.polylines(vis, [box], True, (0, 255, 255), 2)
        cv2.putText(vis, str(idx), (int(rcx) - 7, int(rcy) + 5),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 3, cv2.LINE_AA)
        cv2.putText(vis, str(idx), (int(rcx) - 7, int(rcy) + 5),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
    cv2.imwrite(os.path.join(OUT, name + '_edge.png'), vis)
    print('%s: %d 个候选' % (name, len(items)))
    for it in sorted(items, key=lambda t: (-t[2], t[1])):
        print('  #%2d cx=%7.1f cy=%7.1f 长=%5.1f 宽=%4.1f 角=%6.1f' % it)


if __name__ == '__main__':
    run('huijingyuan')
    run('jinlanfu')
