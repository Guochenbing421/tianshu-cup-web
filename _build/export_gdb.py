# -*- coding: utf-8 -*-
"""Export ArcGIS layers -> raw JSON (projected coords) for web conversion.
Output dir must be pure-ASCII (arcpy on Chinese paths fails silently)."""
import arcpy, io, json, os

OUT = r'D:\_wb_tmp\webexport'
if not os.path.isdir(OUT):
    os.makedirs(OUT)
GDB = r'D:\天枢杯\数据库\天枢杯.gdb'


def rings_of(shp):
    rings = []
    if shp.type == 'point':
        return [[shp.firstPoint.X, shp.firstPoint.Y]]
    for i in range(shp.partCount):
        part = shp.getPart(i)
        ring = []
        prev = None
        for p in part:
            if p is None:
                if len(ring) > 2:
                    rings.append(ring)
                ring = []
                continue
            ring.append([p.X, p.Y])
        if len(ring) > 2:
            rings.append(ring)
    return rings


def dump(fc, fields, keymap):
    p = os.path.join(GDB, fc)
    out = []
    with arcpy.da.SearchCursor(p, ['SHAPE@'] + fields) as cur:
        for row in cur:
            rec = {}
            for k, v in zip(keymap, row[1:]):
                if isinstance(v, float):
                    v = round(v, 4)
                rec[k] = v
            rec['rings'] = rings_of(row[0])
            out.append(rec)
    return out


data = {}
for name, fc in [('std3', 'Isochrone_Std3'), ('elder3', 'Isochrone_Elder3'),
                 ('std15', 'Isochrone_Std15'), ('elder15', 'Isochrone_Elder15')]:
    data[name] = dump(fc, ['FacilityID', 'FromBreak', 'ToBreak'], ['fid', 'from', 'to'])
    print(name, len(data[name]))

data['origins'] = dump('community_gate_clean_XYTableToPoint',
                       [u'社区名称', u'小区名称', u'小区地址', u'经度', u'纬度'],
                       ['community', 'name', 'addr', 'lon', 'lat'])
print('origins', len(data['origins']))

f = io.open(os.path.join(OUT, 'iso.json'), 'w', encoding='utf-8')
f.write(json.dumps(data, ensure_ascii=False))
f.close()
print('written', os.path.getsize(os.path.join(OUT, 'iso.json')))
