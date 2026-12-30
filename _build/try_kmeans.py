# -*- coding: utf-8 -*-
"""K-means 聚类探索：输出各颜色簇的掩膜与均值，便于挑选"屋顶"簇。"""
import json, math, os
import cv2
import numpy as np

OUT = r'D:/_wb_tmp/sat'
MPP = 0.5418
N = 2 ** 18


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


def run(name, half_m, k=6):
    img = cv2.imread(os.path.join(OUT, name + '.png'))
    cx, cy = center_px(name)
    r = int(half_m / MPP)
    x0, y0 = int(cx - r), int(cy - r)
    roi = img[y0:y0 + 2 * r, x0:x0 + 2 * r].copy()
    lab = cv2.cvtColor(roi, cv2.COLOR_BGR2LAB)
    data = lab.reshape(-1, 3).astype(np.float32)
    crit = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 20, 1.0)
    _, labels, centers = cv2.kmeans(data, k, None, crit, 5, cv2.KMEANS_PP_CENTERS)
    labels = labels.reshape(roi.shape[:2])
    print('===', name, 'ROI', roi.shape)
    for i in range(k):
        m = (labels == i)
        cnt = int(m.sum())
        bgr = roi[m].mean(axis=0)
        L, a, b = centers[i]
        print('  cluster %d  px=%7d (%4.1f%%)  BGR=(%3.0f,%3.0f,%3.0f)  L=%.0f a=%.0f b=%.0f'
              % (i, cnt, 100.0 * cnt / m.size, bgr[0], bgr[1], bgr[2], L, a, b))
        vis = roi.copy()
        vis[m] = (0.25 * vis[m] + 0.75 * np.array([0, 255, 0])).astype(np.uint8)
        cv2.imwrite(os.path.join(OUT, '%s_c%d.png' % (name, i)), vis)
    cv2.imwrite(os.path.join(OUT, name + '_roi.png'), roi)


if __name__ == '__main__':
    run('huijingyuan', 190, 6)
    run('jinlanfu', 170, 6)
