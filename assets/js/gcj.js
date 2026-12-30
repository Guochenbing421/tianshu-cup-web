/* =========================================================
   坐标纠偏：WGS84(我们分析用的坐标) <-> GCJ-02(高德/腾讯底图)
   <-> BD-09(百度底图)
   底图瓦片都是加密坐标系，矢量数据是 WGS84，直接叠加会整体偏移
   300~500 m，所以显示前统一转到 GCJ-02。
   ========================================================= */
(function (global) {
  var PI = Math.PI;
  var A = 6378245.0;              // 克拉索夫斯基椭球长半轴
  var EE = 0.00669342162296594323;
  var X_PI = PI * 3000.0 / 180.0;

  function outOfChina(lng, lat) {
    return !(lng > 73.66 && lng < 135.05 && lat > 3.86 && lat < 53.55);
  }

  function tLat(x, y) {
    var r = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    r += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
    r += (20.0 * Math.sin(y * PI) + 40.0 * Math.sin(y / 3.0 * PI)) * 2.0 / 3.0;
    r += (160.0 * Math.sin(y / 12.0 * PI) + 320 * Math.sin(y * PI / 30.0)) * 2.0 / 3.0;
    return r;
  }

  function tLng(x, y) {
    var r = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    r += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
    r += (20.0 * Math.sin(x * PI) + 40.0 * Math.sin(x / 3.0 * PI)) * 2.0 / 3.0;
    r += (150.0 * Math.sin(x / 12.0 * PI) + 300.0 * Math.sin(x / 30.0 * PI)) * 2.0 / 3.0;
    return r;
  }

  /** WGS84 -> GCJ-02，输入/输出都是 Leaflet 的 [lat, lng] */
  function wgs2gcj(lat, lng) {
    if (outOfChina(lng, lat)) return [lat, lng];
    var dLat = tLat(lng - 105.0, lat - 35.0);
    var dLng = tLng(lng - 105.0, lat - 35.0);
    var radLat = lat / 180.0 * PI;
    var magic = Math.sin(radLat);
    magic = 1 - EE * magic * magic;
    var sqrtMagic = Math.sqrt(magic);
    dLat = (dLat * 180.0) / ((A * (1 - EE)) / (magic * sqrtMagic) * PI);
    dLng = (dLng * 180.0) / (A / sqrtMagic * Math.cos(radLat) * PI);
    return [lat + dLat, lng + dLng];
  }

  /** GCJ-02 -> WGS84（反解，迭代一次足够） */
  function gcj2wgs(lat, lng) {
    var g = wgs2gcj(lat, lng);
    return [lat * 2 - g[0], lng * 2 - g[1]];
  }

  /** GCJ-02 -> BD-09 */
  function gcj2bd(lat, lng) {
    var z = Math.sqrt(lng * lng + lat * lat) + 0.00002 * Math.sin(lat * X_PI);
    var t = Math.atan2(lat, lng) + 0.000003 * Math.cos(lng * X_PI);
    return [z * Math.sin(t) + 0.006, z * Math.cos(t) + 0.0065];
  }

  /** BD-09 -> GCJ-02 */
  function bd2gcj(lat, lng) {
    var x = lng - 0.0065, y = lat - 0.006;
    var z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * X_PI);
    var t = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI);
    return [z * Math.sin(t), z * Math.cos(t)];
  }

  /** 递归转换 GeoJSON 坐标数组 */
  function transformCoords(coords, fn) {
    if (typeof coords[0] === 'number') {
      var p = fn(coords[1], coords[0]);
      return [p[1], p[0]];
    }
    var out = new Array(coords.length);
    for (var i = 0; i < coords.length; i++) out[i] = transformCoords(coords[i], fn);
    return out;
  }

  /** 就地（返回新对象）转换整个 FeatureCollection */
  function transformGeoJSON(gj, fn) {
    return {
      type: gj.type,
      features: gj.features.map(function (f) {
        return {
          type: 'Feature',
          properties: f.properties,
          geometry: { type: f.geometry.type, coordinates: transformCoords(f.geometry.coordinates, fn) }
        };
      })
    };
  }

  global.Geo = {
    wgs2gcj: wgs2gcj,
    gcj2wgs: gcj2wgs,
    gcj2bd: gcj2bd,
    bd2gcj: bd2gcj,
    transformGeoJSON: transformGeoJSON,
    /** 当前底图是 GCJ-02，显示前统一走这里 */
    toMap: function (lat, lng) { return wgs2gcj(lat, lng); }
  };
})(window);
