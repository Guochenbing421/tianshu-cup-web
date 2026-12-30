# -*- coding: utf-8 -*-
"""候选楼栋检测：橙棕屋顶掩膜 -> 连通域 -> 最小外接矩形 -> 编号标注图。

输出：
  {name}_cand.png   影像 + 编号候选框
  {name}_cand.json  候选列表（相对小区中心的米坐标：cx, cy 东/北，w/h 长宽，ang 角度）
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


def detect(name, roi_m, rg_min, l_min, min_area_m2, max_area_m2, ar_min, color):
    img = cv2.imread(os.path.join(OUT, name + '.png'))
    cx, cy = center_px(name)
    r = int(roi_m / MPP)
    x0, y0 = int(cx - r), int(cy - r)
    sub = img[y0:y0 + 2 * r, x0:x0 + 2 * r]
    b, g, rr = cv2.split(sub.astype(np.int16))
    rg = rr - g
    lab = cv2.cvtColor(sub, cv2.COLOR_BGR2LAB)
    L = lab[:, :, 0].astype(np.int16)

    m = ((rg > rg_min) & (L > l_min)).astype(np.uint8) * 255
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    cv2.imwrite(os.path.join(OUT, name + '_cmask.png'), m)

    n, lab_img, stats, cents = cv2.connectedComponentsWithStats(m, 8)
    px_m2 = MPP * MPP
    items = []
    vis = sub.copy()
    idx = 0
    for i in range(1, n):
        a = stats[i, cv2.CC_STAT_AREA]
        am = a * px_m2
        if am < min_area_m2 or am > max_area_m2:
            continue
        pts = np.column_stack(np.where(lab_img == i))[:, ::-1].astype(np.int32)
        (rcx, rcy), (w, h), ang = cv2.minAreaRect(pts)
        if min(w, h) * MPP < 5 or max(w, h) / max(min(w, h), 1e-6) < ar_min:
            continue
        idx += 1
        # 转成相对小区中心的米坐标（东/北）
        mx = (x0 + rcx - cx) * MPP
        my = -(y0 + rcy - cy) * MPP
        items.append({'id': idx, 'cx': round(mx, 1), 'cy': round(my, 1),
                      'w': round(max(w, h) * MPP, 1), 'h': round(min(w, h) * MPP, 1),
                      'ang': round(ang, 1), 'area': round(am, 0)})
        box = cv2.boxPoints(((rcx, rcy), (w, h), ang)).astype(np.int32)
        cv2.polylines(vis, [box], True, color, 2)
        cv2.putText(vis, str(idx), (int(rcx) - 8, int(rcy) + 5),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 0, 0), 4, cv2.LINE_AA)
        cv2.putText(vis, str(idx), (int(rcx) - 8, int(rcy) + 5),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.55, (255, 255, 255), 2, cv2.LINE_AA)
    cv2.imwrite(os.path.join(OUT, name + '_cand.png'), vis)
    json.dump(items, open(os.path.join(OUT, name + '_cand.json'), 'w'), indent=1)
    print('%s 候选 %d 个' % (name, len(items)))
    return items


if __name__ == '__main__':
    detect('huijingyuan', 260, 4, 78, 120, 2600, 1.45, (0, 255, 255))
    detect('jinlanfu', 240, 4, 78, 120, 2600, 1.45, (0, 255, 255))
