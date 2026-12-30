# -*- coding: utf-8 -*-
"""粗检测实验：Otsu 亮度分割 + 形状过滤 + 最小外接矩形，用于目视评估可行性。"""
import cv2
import numpy as np
import os

OUT = r'D:/_wb_tmp/sat'

for key, f in (('hjy', 'huijingyuan.png'), ('jlf', 'jinlanfu.png')):
    img = cv2.imread(os.path.join(OUT, f))
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    V = hsv[:, :, 2]
    # 归一化拉伸亮度
    Vn = cv2.normalize(V, None, 0, 255, cv2.NORM_MINMAX)
    clahe = cv2.createCLAHE(clipLimit=3.0, tileGridSize=(8, 8))
    Ve = clahe.apply(V)
    cv2.imwrite(os.path.join(OUT, key + '_V.png'), Ve)

    # Otsu
    thr, m = cv2.threshold(Ve, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))

    n, lab, stats, cents = cv2.connectedComponentsWithStats(m, 8)
    vis = img.copy()
    keep = 0
    for i in range(1, n):
        a = stats[i, cv2.CC_STAT_AREA]
        if a < 150 or a > 12000:
            continue
        pts = np.column_stack(np.where(lab == i))[:, ::-1].astype(np.int32)
        (cx, cy), (w, h), ang = cv2.minAreaRect(pts)
        if min(w, h) < 8 or max(w, h) / max(min(w, h), 1e-6) < 1.5:
            continue
        keep += 1
        box = cv2.boxPoints(((cx, cy), (w, h), ang)).astype(np.int32)
        cv2.polylines(vis, [box], True, (0, 255, 255), 2)
    cv2.imwrite(os.path.join(OUT, key + '_otsu.png'), vis)
    print('%s: otsu thr=%.0f 候选矩形=%d' % (key, thr, keep))
