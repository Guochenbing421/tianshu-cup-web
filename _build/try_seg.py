# -*- coding: utf-8 -*-
"""楼栋足迹提取实验：颜色掩膜 -> 形态学 -> 连通域 -> 最小外接矩形。
仅用于目视校验，不直接产出成果。
"""
import cv2
import numpy as np
import os

OUT = r'D:/_wb_tmp/sat'


def save_mask(name, mask, path):
    cv2.imwrite(path, mask)


# ---------- 惠景园：橙棕色坡屋顶 ----------
img = cv2.imread(os.path.join(OUT, 'huijingyuan.png'))
hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
# 橙棕：H 8~35, S>50, V>55
m = cv2.inRange(hsv, np.array([8, 50, 55]), np.array([35, 255, 255]))
m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
save_mask('hjy', m, os.path.join(OUT, 'mask_hjy.png'))
vis = img.copy()
vis[m > 0] = (0.35 * vis[m > 0] + 0.65 * np.array([0, 255, 0])).astype(np.uint8)
cv2.imwrite(os.path.join(OUT, 'mask_hjy_vis.png'), vis)

# ---------- 锦澜府：亮灰白屋顶 ----------
img2 = cv2.imread(os.path.join(OUT, 'jinlanfu.png'))
hsv2 = cv2.cvtColor(img2, cv2.COLOR_BGR2HSV)
m2 = cv2.inRange(hsv2, np.array([0, 0, 135]), np.array([180, 70, 255]))
m2 = cv2.morphologyEx(m2, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
m2 = cv2.morphologyEx(m2, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
save_mask('jlf', m2, os.path.join(OUT, 'mask_jlf.png'))
vis2 = img2.copy()
vis2[m2 > 0] = (0.35 * vis2[m2 > 0] + 0.65 * np.array([0, 255, 0])).astype(np.uint8)
cv2.imwrite(os.path.join(OUT, 'mask_jlf_vis.png'), vis2)

print('hjy mask px=%d  jlf mask px=%d' % (int((m > 0).sum()), int((m2 > 0).sum())))
