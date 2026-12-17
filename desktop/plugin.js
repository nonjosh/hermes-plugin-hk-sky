/**
 * HK Sky — a Hermes desktop plugin that puts a "香港天氣與天文奇觀" pane in the
 * right sidebar: live Hong Kong weather from the Observatory open-data API, a
 * live all-sky chart (Hipparcos stars, constellation lines, planets, moon and
 * meteor-shower radiants) and the coming astronomical events.
 *
 * Loaded by the Hermes desktop app from <hermes home>/desktop-plugins/hk-sky/plugin.js.
 * Plain ESM (no JSX syntax): UI is jsx() calls. Only @hermes/plugin-sdk, react
 * and react/jsx-runtime are imported. No backend needed — weather is fetched
 * straight from data.weather.gov.hk (CORS *), astronomy is computed locally.
 */

import { useQuery } from '@hermes/plugin-sdk'
import { useEffect, useMemo, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const ID = 'hk-sky'

// ───────────────────────────── astronomy core ─────────────────────────────
// Low-precision positions after Paul Schlyter, "How to compute planetary positions".

const RAD = Math.PI / 180
const DEG = 180 / Math.PI
const HK = { lat: 22.302, lon: 114.174 }
const TZ = 'Asia/Hong_Kong'

function norm360(a) {
  a = a % 360
  return a < 0 ? a + 360 : a
}
function norm180(a) {
  a = norm360(a)
  return a > 180 ? a - 360 : a
}
function daysSinceEpoch(ms) {
  return ms / 86400000 + 2440587.5 - 2451543.5
}
function msFromD(d) {
  return (d + 10956) * 86400000
}
function gmstDeg(ms) {
  const jd = ms / 86400000 + 2440587.5
  const T = (jd - 2451545.0) / 36525
  return norm360(
    280.46061837 + 360.98564736629 * (jd - 2451545) + 0.000387933 * T * T - (T * T * T) / 38710000
  )
}
function obliquity(d) {
  return 23.4393 - 3.563e-7 * d
}
function eclToEqu(lon, lat, d) {
  const e = obliquity(d) * RAD
  const l = lon * RAD
  const b = lat * RAD
  const x = Math.cos(b) * Math.cos(l)
  const y = Math.cos(b) * Math.sin(l)
  const z = Math.sin(b)
  const y2 = y * Math.cos(e) - z * Math.sin(e)
  const z2 = y * Math.sin(e) + z * Math.cos(e)
  return { ra: norm360(Math.atan2(y2, x) * DEG), dec: Math.asin(z2) * DEG }
}
function radecToAltAz(ra, dec, latDeg, lstDeg) {
  const H = (lstDeg - ra) * RAD
  const lat = latDeg * RAD
  const decR = dec * RAD
  const alt =
    Math.asin(
      Math.max(-1, Math.min(1, Math.sin(decR) * Math.sin(lat) + Math.cos(decR) * Math.cos(lat) * Math.cos(H)))
    ) * DEG
  const az = norm360(
    Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat) - Math.tan(decR) * Math.cos(lat)) * DEG + 180
  )
  return { alt, az }
}
function lstDeg(ms) {
  return norm360(gmstDeg(ms) + HK.lon)
}

function sunPos(d) {
  const w = 282.9404 + 4.70935e-5 * d
  const e = 0.016709 - 1.151e-9 * d
  const M = norm360(356.047 + 0.9856002585 * d)
  const E = M + DEG * e * Math.sin(M * RAD) * (1 + e * Math.cos(M * RAD))
  const xv = Math.cos(E * RAD) - e
  const yv = Math.sin(E * RAD) * Math.sqrt(1 - e * e)
  const v = Math.atan2(yv, xv) * DEG
  const r = Math.hypot(xv, yv)
  const lon = norm360(v + w)
  const equ = eclToEqu(lon, 0, d)
  return { lon, r, ra: equ.ra, dec: equ.dec, w, e, M }
}

function moonPos(d) {
  const s = sunPos(d)
  const N = 125.1228 - 0.0529538083 * d
  const i = 5.1454
  const w = 318.0634 + 0.1643573223 * d
  const a = 60.2666
  const e = 0.0549
  const M = norm360(115.3654 + 13.0649929509 * d)
  let E = M + DEG * e * Math.sin(M * RAD) * (1 + e * Math.cos(M * RAD))
  for (let k = 0; k < 3; k++) {
    E = E - (E - DEG * e * Math.sin(E * RAD) - M) / (1 - e * Math.cos(E * RAD))
  }
  const xv = a * (Math.cos(E * RAD) - e)
  const yv = a * Math.sqrt(1 - e * e) * Math.sin(E * RAD)
  const v = Math.atan2(yv, xv) * DEG
  const r = Math.hypot(xv, yv)
  const vw = (v + w) * RAD
  const Nr = N * RAD
  const ir = i * RAD
  const xh = r * (Math.cos(Nr) * Math.cos(vw) - Math.sin(Nr) * Math.sin(vw) * Math.cos(ir))
  const yh = r * (Math.sin(Nr) * Math.cos(vw) + Math.cos(Nr) * Math.sin(vw) * Math.cos(ir))
  const zh = r * Math.sin(vw) * Math.sin(ir)
  let lon = Math.atan2(yh, xh) * DEG
  let lat = Math.atan2(zh, Math.hypot(xh, yh)) * DEG
  const Ls = norm360(s.M + s.w)
  const Lm = norm360(M + w + N)
  const D = norm360(Lm - Ls) * RAD
  const F = norm360(Lm - N) * RAD
  const Mm = M * RAD
  const Ms = s.M * RAD
  lon +=
    -1.274 * Math.sin(Mm - 2 * D) +
    0.658 * Math.sin(2 * D) -
    0.186 * Math.sin(Ms) -
    0.059 * Math.sin(2 * Mm - 2 * D) -
    0.057 * Math.sin(Mm - 2 * D + Ms) +
    0.053 * Math.sin(Mm + 2 * D) +
    0.046 * Math.sin(2 * D - Ms) +
    0.041 * Math.sin(Mm - Ms) -
    0.035 * Math.sin(D) -
    0.031 * Math.sin(Mm + Ms) -
    0.015 * Math.sin(2 * F - 2 * D) +
    0.011 * Math.sin(Mm - 4 * D)
  lat +=
    -0.173 * Math.sin(F - 2 * D) -
    0.055 * Math.sin(Mm - F - 2 * D) -
    0.046 * Math.sin(Mm + F - 2 * D) +
    0.033 * Math.sin(F + 2 * D) +
    0.017 * Math.sin(2 * Mm + F)
  lon = norm360(lon)
  const equ = eclToEqu(lon, lat, d)
  return { lon, lat, dist: r, ra: equ.ra, dec: equ.dec }
}

function moonIllum(sun, moon) {
  const decS = sun.dec * RAD
  const decM = moon.dec * RAD
  const dRa = (sun.ra - moon.ra) * RAD
  const cosElong = Math.max(
    -1,
    Math.min(1, Math.sin(decS) * Math.sin(decM) + Math.cos(decS) * Math.cos(decM) * Math.cos(dRa))
  )
  const AU_ER = 23454.8
  const r = sun.r
  const delta = moon.dist / AU_ER
  const cosI = (delta - r * cosElong) / Math.sqrt(r * r + delta * delta - 2 * r * delta * cosElong)
  const illum = Math.max(0, Math.min(1, (1 + cosI) / 2))
  const waxing = norm360(moon.lon - sun.lon) < 180
  return { illum, waxing, cosElong }
}

const PLANETS = [
  { key: 'mercury', zh: '水星', N: [48.3313, 3.24587e-5], i: [7.0047, 5.0e-8], w: [29.1241, 1.01444e-5], a: [0.387098, 0], e: [0.205635, 5.59e-10], M: [168.6562, 4.0923344368] },
  { key: 'venus', zh: '金星', N: [76.6799, 2.4659e-5], i: [3.3946, 2.75e-8], w: [54.891, 1.38374e-5], a: [0.72333, 0], e: [0.006773, -1.302e-9], M: [48.0052, 1.6021302244] },
  { key: 'mars', zh: '火星', N: [49.5574, 2.11081e-5], i: [1.8497, -1.78e-8], w: [286.5016, 2.92961e-5], a: [1.523688, 0], e: [0.093405, 2.516e-9], M: [18.6021, 0.5240207766] },
  { key: 'jupiter', zh: '木星', N: [100.4542, 2.76854e-5], i: [1.303, -1.557e-7], w: [273.8777, 1.64505e-5], a: [5.20256, 0], e: [0.048498, 4.469e-9], M: [19.895, 0.0830853001] },
  { key: 'saturn', zh: '土星', N: [113.6634, 2.3898e-5], i: [2.4886, -1.081e-7], w: [339.3939, 2.97661e-5], a: [9.55475, 0], e: [0.055546, -9.499e-9], M: [316.967, 0.0334442282] }
]
const PLANET_RADIUS = { mercury: 2.4, venus: 3.6, mars: 2.8, jupiter: 3.4, saturn: 3.0 }

function planetHelio(p, d) {
  const N = norm360(p.N[0] + p.N[1] * d)
  const i = p.i[0] + p.i[1] * d
  const w = p.w[0] + p.w[1] * d
  const a = p.a[0] + p.a[1] * d
  const e = p.e[0] + p.e[1] * d
  const M = norm360(p.M[0] + p.M[1] * d)
  let E = M + DEG * e * Math.sin(M * RAD) * (1 + e * Math.cos(M * RAD))
  for (let k = 0; k < 3; k++) E = E - (E - DEG * e * Math.sin(E * RAD) - M) / (1 - e * Math.cos(E * RAD))
  const xv = a * (Math.cos(E * RAD) - e)
  const yv = a * Math.sqrt(1 - e * e) * Math.sin(E * RAD)
  const v = Math.atan2(yv, xv) * DEG
  const r = Math.hypot(xv, yv)
  const vw = (v + w) * RAD
  const Nr = N * RAD
  const ir = i * RAD
  const xh = r * (Math.cos(Nr) * Math.cos(vw) - Math.sin(Nr) * Math.sin(vw) * Math.cos(ir))
  const yh = r * (Math.sin(Nr) * Math.cos(vw) + Math.cos(Nr) * Math.sin(vw) * Math.cos(ir))
  const zh = r * Math.sin(vw) * Math.sin(ir)
  return { xh, yh, zh, r, M }
}
function planetPos(p, d) {
  const s = sunPos(d)
  const h = planetHelio(p, d)
  const xs = s.r * Math.cos(s.lon * RAD)
  const ys = s.r * Math.sin(s.lon * RAD)
  const xg = h.xh + xs
  const yg = h.yh + ys
  const zg = h.zh
  const lon = norm360(Math.atan2(yg, xg) * DEG)
  const lat = Math.atan2(zg, Math.hypot(xg, yg)) * DEG
  const dist = Math.sqrt(xg * xg + yg * yg + zg * zg)
  const equ = eclToEqu(lon, lat, d)
  return { lon, lat, dist, ra: equ.ra, dec: equ.dec }
}

function hktDayStart(ms) {
  return Math.floor((ms + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000
}
function sunAltAt(ms) {
  const d = daysSinceEpoch(ms)
  const s = sunPos(d)
  return radecToAltAz(s.ra, s.dec, HK.lat, lstDeg(ms)).alt
}
function moonAltAzAt(ms) {
  const d = daysSinceEpoch(ms)
  const m = moonPos(d)
  const la = radecToAltAz(m.ra, m.dec, HK.lat, lstDeg(ms))
  const hp = Math.asin(1 / m.dist) * DEG
  return { alt: la.alt - hp * Math.cos(la.alt * RAD), az: la.az }
}
function findRiseSet(altFn, dayStartMs, threshold) {
  const STEP = 120000
  let prevT = dayStartMs
  let prev = altFn(prevT) - threshold
  let rise = null
  let set = null
  for (let t = dayStartMs + STEP; t <= dayStartMs + 86400000; t += STEP) {
    const cur = altFn(t) - threshold
    if (rise == null && prev <= 0 && cur > 0) rise = prevT + (STEP * -prev) / (cur - prev)
    if (set == null && prev > 0 && cur <= 0) set = prevT + (STEP * prev) / (prev - cur)
    prev = cur
    prevT = t
  }
  return { rise, set }
}

const MOON_PHASES = [
  { deg: 0, zh: '新月' },
  { deg: 90, zh: '上弦月' },
  { deg: 180, zh: '滿月' },
  { deg: 270, zh: '下弦月' }
]
function moonElongAt(d) {
  return norm360(moonPos(d).lon - sunPos(d).lon)
}
function nextMoonPhases(ms, count) {
  let d = daysSinceEpoch(ms)
  let e = moonElongAt(d)
  let unwrapped = e
  const out = []
  const step = 0.25
  for (let i = 0; i < 800 && out.length < count; i++) {
    const nd = d + step
    const ne = moonElongAt(nd)
    const nextUnwrapped = unwrapped + norm180(ne - e)
    const k0 = Math.floor(unwrapped / 90 + 1e-9)
    const k1 = Math.floor(nextUnwrapped / 90)
    if (k1 > k0) {
      const target = k1 * 90
      let lo = d
      let hi = nd
      for (let j = 0; j < 30; j++) {
        const mid = (lo + hi) / 2
        const fm = norm180(moonElongAt(mid) - (target % 360))
        if (fm < 0) lo = mid
        else hi = mid
      }
      const rootD = (lo + hi) / 2
      const idx = ((k1 % 4) + 4) % 4
      out.push({ zh: MOON_PHASES[idx].zh, ms: msFromD(rootD), deg: MOON_PHASES[idx].deg })
    }
    d = nd
    e = ne
    unwrapped = nextUnwrapped
  }
  return out
}

const SHOWERS = [
  { zh: '象限儀座流星雨', start: [12, 28], end: [1, 12], peak: [1, 4], ra: 230, dec: 49, zhr: 110 },
  { zh: '天琴座流星雨', start: [4, 14], end: [4, 30], peak: [4, 22], ra: 271, dec: 34, zhr: 18 },
  { zh: '寶瓶座η流星雨', start: [4, 19], end: [5, 28], peak: [5, 6], ra: 338, dec: -1, zhr: 50 },
  { zh: '南寶瓶座δ流星雨', start: [7, 12], end: [8, 23], peak: [7, 30], ra: 340, dec: -16, zhr: 25 },
  { zh: '英仙座流星雨', start: [7, 17], end: [8, 24], peak: [8, 12], ra: 48, dec: 58, zhr: 100 },
  { zh: '天龍座流星雨', start: [10, 6], end: [10, 10], peak: [10, 8], ra: 262, dec: 54, zhr: 10 },
  { zh: '獵戶座流星雨', start: [10, 2], end: [11, 7], peak: [10, 21], ra: 95, dec: 16, zhr: 20 },
  { zh: '獅子座流星雨', start: [11, 6], end: [11, 30], peak: [11, 17], ra: 152, dec: 22, zhr: 15 },
  { zh: '雙子座流星雨', start: [12, 4], end: [12, 17], peak: [12, 14], ra: 112, dec: 33, zhr: 150 },
  { zh: '小熊座流星雨', start: [12, 17], end: [12, 26], peak: [12, 22], ra: 217, dec: 76, zhr: 10 }
]
function dayOfYear(y, m, d) {
  return Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86400000) + 1
}
function showerInfo(sh, nowMs) {
  const now = new Date(nowMs + 8 * 3600000)
  const y = now.getUTCFullYear()
  const todayDoy = dayOfYear(y, now.getUTCMonth() + 1, now.getUTCDate())
  const s0 = dayOfYear(y, sh.start[0], sh.start[1])
  const e0 = dayOfYear(y, sh.end[0], sh.end[1])
  const active = s0 <= e0 ? todayDoy >= s0 && todayDoy <= e0 : todayDoy >= s0 || todayDoy <= e0
  let peakMs = null
  for (const yy of [y - 1, y, y + 1]) {
    const p = Date.UTC(yy, sh.peak[0] - 1, sh.peak[1], 4) // 12:00 HKT
    if (peakMs == null || Math.abs(p - nowMs) < Math.abs(peakMs - nowMs)) peakMs = p
  }
  const YEAR_MS = 365.2425 * 86400000
  let nextPeakMs = peakMs
  if (nextPeakMs < nowMs - 6 * 3600000) nextPeakMs += YEAR_MS
  const atNoon = (pair, yy) => Date.UTC(yy, pair[0] - 1, pair[1], 4)
  let startMs = atNoon(sh.start, y)
  if (startMs > nowMs + 180 * 86400000) startMs = atNoon(sh.start, y - 1)
  if (startMs < nowMs - 180 * 86400000) startMs = atNoon(sh.start, y + 1)
  let endMs = atNoon(sh.end, y)
  if (endMs < startMs) endMs = atNoon(sh.end, y + 1)
  return { zh: sh.zh, startMs, endMs, peakMs, nextPeakMs, ra: sh.ra, dec: sh.dec, zhr: sh.zhr, active }
}
function meteorShowers(nowMs) {
  const list = SHOWERS.map(s => showerInfo(s, nowMs))
  return {
    active: list.filter(s => s.active),
    upcoming: list.slice().sort((a, b) => a.nextPeakMs - b.nextPeakMs)
  }
}

const DIRS = ['北', '東北', '東', '東南', '南', '西南', '西', '西北']
function dirName(az) {
  return DIRS[Math.round(norm360(az) / 45) % 8]
}

function computeSky(ms) {
  const d = daysSinceEpoch(ms)
  const lst = lstDeg(ms)
  const sun = sunPos(d)
  const sunAA = radecToAltAz(sun.ra, sun.dec, HK.lat, lst)
  const moon = moonPos(d)
  const moonAA = moonAltAzAt(ms)
  const illum = moonIllum(sun, moon)
  const moonOut = { ra: moon.ra, dec: moon.dec, alt: moonAA.alt, az: moonAA.az, illum: illum.illum, waxing: illum.waxing }
  const planets = PLANETS.map(p => {
    const pos = planetPos(p, d)
    const aa = radecToAltAz(pos.ra, pos.dec, HK.lat, lst)
    return { key: p.key, zh: p.zh, ra: pos.ra, dec: pos.dec, alt: aa.alt, az: aa.az }
  })
  const dayStart = hktDayStart(ms)
  const sunRS = findRiseSet(sunAltAt, dayStart, -0.833)
  const moonRS = findRiseSet(t => moonAltAzAt(t).alt, dayStart, -0.3)
  const showers = meteorShowers(ms)
  const nowHkt = new Date(ms + 8 * 3600000)
  const nowDayMin = nowHkt.getUTCHours() * 60 + nowHkt.getUTCMinutes()
  const nightMs = nowDayMin < 21 * 60 ? dayStart + 21 * 3600000 : ms
  const nightPlanets = []
  for (const p of PLANETS) {
    const pos = planetPos(p, daysSinceEpoch(nightMs))
    const aa = radecToAltAz(pos.ra, pos.dec, HK.lat, lstDeg(nightMs))
    if (aa.alt > 8) nightPlanets.push({ key: p.key, zh: p.zh, alt: aa.alt, az: aa.az, dir: dirName(aa.az) })
  }
  nightPlanets.sort((a, b) => b.alt - a.alt)
  for (const sh of showers.active) {
    const aa = radecToAltAz(sh.ra, sh.dec, HK.lat, lst)
    sh.alt = aa.alt
    sh.az = aa.az
    sh.dir = dirName(aa.az)
    let best = -90
    for (let h = 19; h <= 30; h++) {
      const a = radecToAltAz(sh.ra, sh.dec, HK.lat, lstDeg(dayStart + h * 3600000)).alt
      if (a > best) best = a
    }
    sh.nightMaxAlt = best
  }
  const phases = nextMoonPhases(ms, 4)
  const phaseName =
    illum.illum < 0.03
      ? '新月'
      : illum.illum > 0.97
        ? '滿月'
        : illum.waxing
          ? illum.illum < 0.47
            ? '娥眉月'
            : '盈凸月'
          : illum.illum > 0.53
            ? '虧凸月'
            : '殘月'
  return {
    now: ms,
    lst,
    sun: { ra: sun.ra, dec: sun.dec, alt: sunAA.alt, az: sunAA.az, rise: sunRS.rise, set: sunRS.set },
    moon: { ...moonOut, rise: moonRS.rise, set: moonRS.set, phaseName },
    planets,
    nightPlanets,
    nightMs,
    showers,
    phases
  }
}

// ───────────────────────────── weather (HKO) ─────────────────────────────

const HKO_API = 'https://data.weather.gov.hk/weatherAPI/opendata/weather.php'

// Live webcam stills on the Observatory's own site (updated every 5 minutes).
const HKO_CAMS = [
  { key: 'cp1', zh: '中環碼頭', stn: 'cp1' },
  { key: 'hko', zh: '尖沙咀', stn: 'hko' },
  { key: 'vpa', zh: '山頂', stn: 'vpa' }
]
function hkoCamUrl(cam, bust) {
  return (
    'https://www.hko.gov.hk/wxinfo/aws/hko_mica/' +
    cam.stn +
    '/latest_' +
    cam.stn.toUpperCase() +
    '.jpg?v=' +
    bust
  )
}

async function fetchJson(url, timeoutMs) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs || 12000)
  try {
    const res = await fetch(url, { signal: ctl.signal, cache: 'no-store' })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

async function fetchHkoWeather() {
  const [rhr, flw, fnd] = await Promise.all([
    fetchJson(HKO_API + '?dataType=rhrread&lang=tc'),
    fetchJson(HKO_API + '?dataType=flw&lang=tc'),
    fetchJson(HKO_API + '?dataType=fnd&lang=tc').catch(() => null)
  ])
  const temps = (rhr.temperature && rhr.temperature.data) || []
  const t = temps.find(x => x.place === '香港天文台') || temps.find(x => x.place === '京士柏') || temps[0] || null
  const hum = ((rhr.humidity && rhr.humidity.data) || [])[0] || null
  const uv = (rhr.uvindex && rhr.uvindex.data && rhr.uvindex.data[0]) || null
  const days = ((fnd && fnd.weatherForecast) || []).slice(0, 3).map(d => ({
    date: d.forecastDate,
    week: d.week,
    weather: d.forecastWeather,
    maxT: d.forecastMaxtemp ? d.forecastMaxtemp.value : null,
    minT: d.forecastMintemp ? d.forecastMintemp.value : null,
    icon: d.ForecastIcon,
    psr: d.PSR || ''
  }))
  const iconCode = Array.isArray(rhr.icon) && rhr.icon.length ? rhr.icon[0] : days[0] ? days[0].icon : null
  return {
    temp: t ? t.value : null,
    unit: t && t.unit === 'C' ? '°C' : t ? t.unit : '',
    place: t ? t.place : '',
    humidity: hum ? hum.value : null,
    uv: uv ? uv.value : null,
    uvDesc: uv ? uv.desc : '',
    uvPeriod: (rhr.uvindex && rhr.uvindex.recordDesc) || '',
    warning: rhr.warningMessage || '',
    forecast: flw.forecastDesc || '',
    outlook: flw.outlook || '',
    period: flw.forecastPeriod || '本港地區天氣預測',
    general: (fnd && fnd.generalSituation) || flw.generalSituation || '',
    iconCode,
    days,
    updateTime: rhr.updateTime || flw.updateTime || null,
    fetchedAt: Date.now()
  }
}

// Wikipedia / Commons lead image for an astronomy topic; falls back to a
// curated Commons URL when the API is rate-limited or offline.
function wikiPhotoUrl(title) {
  return (
    'https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1' +
    '&prop=pageimages&piprop=thumbnail%7Cname&pithumbsize=800&titles=' +
    encodeURIComponent(title)
  )
}
async function fetchWikiPhoto(title, fallbackUrl) {
  try {
    const data = await fetchJson(wikiPhotoUrl(title), 9000)
    const pages = (data && data.query && data.query.pages) || {}
    for (const key of Object.keys(pages)) {
      const p = pages[key]
      const thumb = p && p.thumbnail && p.thumbnail.source
      if (thumb) {
        return {
          url: thumb.split('?')[0],
          page: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(title),
          title
        }
      }
    }
  } catch {
    // fall through to the curated photo
  }
  return fallbackUrl ? { url: fallbackUrl, page: 'https://commons.wikimedia.org/', title } : null
}

// ───────────────────────────── formatting ─────────────────────────────

function fmtTime(ms) {
  if (!ms) return '—'
  try {
    return new Intl.DateTimeFormat('zh-HK', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms))
  } catch {
    return new Date(ms).toLocaleTimeString()
  }
}
function fmtTime12(ms) {
  if (!ms) return '—'
  try {
    return new Intl.DateTimeFormat('zh-HK', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(ms))
  } catch {
    return fmtTime(ms)
  }
}
function fmtDate(ms, withTime) {
  if (!ms) return '—'
  try {
    return new Intl.DateTimeFormat('zh-HK', {
      timeZone: TZ,
      month: 'numeric',
      day: 'numeric',
      ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {})
    }).format(new Date(ms))
  } catch {
    return new Date(ms).toLocaleDateString()
  }
}
function fmtMDShort(ms) {
  if (!ms) return '—'
  try {
    return new Intl.DateTimeFormat('zh-HK', { timeZone: TZ, month: 'numeric', day: 'numeric' }).format(new Date(ms))
  } catch {
    return ''
  }
}
function fmtFullDate(ms) {
  if (!ms) return '—'
  try {
    return new Intl.DateTimeFormat('zh-HK', { timeZone: TZ, month: 'long', day: 'numeric' }).format(new Date(ms))
  } catch {
    return fmtDate(ms)
  }
}
function hktParts(ms) {
  const d = new Date(ms + 8 * 3600000)
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    h: d.getUTCHours(),
    min: d.getUTCMinutes(),
    wd: d.getUTCDay()
  }
}
function fmtHourLabel(ms) {
  const p = hktParts(ms)
  return (p.h < 10 ? '0' : '') + p.h + ':00'
}
function hktDayKey(ms) {
  return Math.floor((ms + 8 * 3600000) / 86400000)
}
function relDay(ms) {
  const diff = hktDayKey(ms) - hktDayKey(Date.now())
  if (diff === 0) return '今日'
  if (diff === 1) return '明日'
  if (diff === -1) return '昨日'
  return diff > 0 ? diff + ' 日後' : -diff + ' 日前'
}
function fmtDuration(ms) {
  if (!ms || ms <= 0) return '—'
  const mins = Math.round(ms / 60000)
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? h + ' 小時 ' + (m < 10 ? '0' : '') + m + ' 分' : m + ' 分'
}
function fmtForecastDay(dateStr) {
  if (!dateStr || dateStr.length < 8) return ''
  const m = parseInt(dateStr.slice(4, 6), 10)
  const d = parseInt(dateStr.slice(6, 8), 10)
  return m + '月' + d + '日'
}
function fmtWeekday(week) {
  return week || ''
}

// ───────────────────────── weather heuristics ─────────────────────────

function iconKind(code) {
  if (code == null) return 'partly'
  if ([50, 51, 52].includes(code)) return 'sun'
  if ([70, 71, 72, 73, 74, 75, 77].includes(code)) return 'moon-clear'
  if ([53, 54].includes(code)) return 'showers'
  if ([60, 76].includes(code)) return 'cloudy'
  if (code === 61) return 'overcast'
  if ([62, 63, 64].includes(code)) return 'rain'
  if (code === 65) return 'storm'
  if ([83, 84, 85].includes(code)) return 'fog'
  if ([80, 81, 82, 90, 91, 92, 93].includes(code)) return 'wind'
  return 'partly'
}

function starVerdict(text) {
  const t = text || ''
  if (/雷|雨|風暴|霧|潮濕/.test(t)) return { label: '幾乎無望', level: 0 }
  if (/密雲|陰/.test(t)) return { label: '欠佳', level: 1 }
  if (/多雲/.test(t)) return { label: '一般', level: 2 }
  if (/晴|陽光|明朗|乾燥/.test(t)) return { label: '良好', level: 3 }
  return { label: '一般', level: 2 }
}
function verdictColor(level) {
  return level >= 3
    ? 'var(--ui-green)'
    : level === 2
      ? 'var(--ui-yellow)'
      : level === 1
        ? 'var(--ui-orange)'
        : 'var(--ui-red)'
}
function verdictSentence(level) {
  if (level >= 3) return '夜晚良好'
  if (level === 2) return '夜晚一般'
  if (level === 1) return '夜晚欠佳'
  return '夜晚幾乎無望'
}

// ───────────────────────────── sky chart drawing ─────────────────────────────
// ───────────────────────────── UI ─────────────────────────────

let openUrl = null

const CARD = {
  background: 'var(--ui-bg-card)',
  border: '1px solid var(--ui-stroke-secondary)',
  borderRadius: '10px',
  padding: '10px 11px',
  minWidth: 0,
  boxSizing: 'border-box'
}
const SMALL_BTN = {
  padding: '3px 8px',
  borderRadius: '6px',
  border: '1px solid var(--ui-stroke-secondary)',
  background: 'var(--ui-bg-secondary)',
  color: 'var(--ui-text-secondary)',
  fontSize: '0.7rem',
  fontFamily: 'inherit',
  cursor: 'pointer',
  flex: 'none'
}
const DIM = { color: 'var(--ui-text-secondary)' }
const FAINT = { color: 'var(--ui-text-tertiary)' }
const SECTION_TITLE = { fontSize: '0.98rem', fontWeight: 700, letterSpacing: '-0.01em' }
const SECTION_SUB = { fontSize: '0.68rem', lineHeight: 1.55, color: 'var(--ui-text-tertiary)', margin: '3px 0 7px' }

function Icon({ name, size = 14, color }) {
  const c = color || 'currentColor'
  const base = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    style: { display: 'inline-block', verticalAlign: 'middle', flex: 'none' }
  }
  if (name === 'camera')
    return jsx('svg', {
      ...base,
      children: [
        jsx('path', { key: 'a', d: 'M4 8h3l1.5-2h7L17 8h3a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z', stroke: c, strokeWidth: 1.6, strokeLinejoin: 'round' }),
        jsx('circle', { key: 'b', cx: 12, cy: 13, r: 3.1, stroke: c, strokeWidth: 1.6 })
      ]
    })
  if (name === 'drop')
    return jsx('svg', { ...base, children: jsx('path', { d: 'M12 3.5s5.8 6.2 5.8 10a5.8 5.8 0 11-11.6 0c0-3.8 5.8-10 5.8-10z', stroke: c, strokeWidth: 1.5, strokeLinejoin: 'round' }) })
  if (name === 'sun')
    return jsx('svg', {
      ...base,
      children: [
        jsx('circle', { key: 'c', cx: 12, cy: 12, r: 3.8, fill: c }),
        ...[0, 1, 2, 3, 4, 5, 6, 7].map(i => {
          const a = (i * Math.PI) / 4
          return jsx('line', { key: 'r' + i, x1: 12 + Math.cos(a) * 6, y1: 12 + Math.sin(a) * 6, x2: 12 + Math.cos(a) * 9, y2: 12 + Math.sin(a) * 9, stroke: c, strokeWidth: 1.6, strokeLinecap: 'round' })
        })
      ]
    })
  if (name === 'moon')
    return jsx('svg', { ...base, children: jsx('path', { d: 'M15.5 3.5a8.5 8.5 0 107 13.6A7.4 7.4 0 0112.6 5a7.4 7.4 0 012.9-1.5z', fill: c }) })
  if (name === 'sunrise' || name === 'sunset') {
    const down = name === 'sunset'
    return jsx('svg', {
      ...base,
      children: [
        jsx('path', { key: 'sun', d: 'M7 18a5 5 0 0110 0', stroke: c, strokeWidth: 1.6, strokeLinecap: 'round' }),
        jsx('path', { key: 'h', d: 'M3 18h18', stroke: c, strokeWidth: 1.6, strokeLinecap: 'round' }),
        jsx('path', { key: 'a1', d: 'M12 2.5v4', stroke: c, strokeWidth: 1.6, strokeLinecap: 'round' }),
        jsx('path', { key: 'a2', d: down ? 'M9.8 4.7L12 6.9l2.2-2.2' : 'M9.8 4.5L12 2.3l2.2 2.2', stroke: c, strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        jsx('path', { key: 'r1', d: 'M4.8 13.2l1.8 1', stroke: c, strokeWidth: 1.4, strokeLinecap: 'round' }),
        jsx('path', { key: 'r2', d: 'M19.2 13.2l-1.8 1', stroke: c, strokeWidth: 1.4, strokeLinecap: 'round' })
      ]
    })
  }
  if (name === 'moonrise' || name === 'moonset') {
    const down = name === 'moonset'
    return jsx('svg', {
      ...base,
      children: [
        jsx('path', { key: 'm', d: 'M14.5 7.5a4.6 4.6 0 10-4.6 6.8 4 4 0 014.6-6.8z', stroke: c, strokeWidth: 1.5, strokeLinejoin: 'round' }),
        jsx('path', { key: 'h', d: 'M3 18h18', stroke: c, strokeWidth: 1.6, strokeLinecap: 'round' }),
        jsx('path', { key: 'a1', d: 'M12 2.5v4', stroke: c, strokeWidth: 1.6, strokeLinecap: 'round' }),
        jsx('path', { key: 'a2', d: down ? 'M9.8 4.7L12 6.9l2.2-2.2' : 'M9.8 4.5L12 2.3l2.2 2.2', stroke: c, strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' })
      ]
    })
  }
  if (name === 'chevron')
    return jsx('svg', { ...base, children: jsx('path', { d: 'M6 9l6 6 6-6', stroke: c, strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }) })
  return null
}

function WeatherGlyph({ code, size = 46 }) {
  const kind = iconKind(code)
  const sunC = 'var(--ui-yellow)'
  const cloudC = 'var(--ui-text-primary)'
  const rainC = 'var(--ui-accent)'
  const base = { width: size, height: size, viewBox: '0 0 48 48', fill: 'none', style: { display: 'block', flex: 'none' } }
  const cloudPath = 'M15 35h18.5a6.5 6.5 0 001.4-12.85A9.5 9.5 0 0016.6 19.1 7.7 7.7 0 0015 35z'
  const sun = (cx, cy, r, ray) =>
    [
      jsx('circle', { key: 's', cx, cy, r, fill: sunC }),
      ...[0, 1, 2, 3, 4, 5, 6, 7].map(i => {
        const a = (i * Math.PI) / 4
        return jsx('line', { key: 'r' + i, x1: cx + Math.cos(a) * (r + 2.6), y1: cy + Math.sin(a) * (r + 2.6), x2: cx + Math.cos(a) * (r + 2.6 + ray), y2: cy + Math.sin(a) * (r + 2.6 + ray), stroke: sunC, strokeWidth: 2, strokeLinecap: 'round' })
      })
    ]
  const cloud = (dx, dy, sc, op) => jsx('path', { d: cloudPath, fill: cloudC, opacity: op, transform: 'translate(' + dx + ' ' + dy + ') scale(' + sc + ')' })
  const drops = (n, y0) => [...Array(n)].map((_, i) => jsx('line', { key: 'd' + i, x1: 17 + i * 7, y1: y0, x2: 15 + i * 7, y2: y0 + 5, stroke: rainC, strokeWidth: 2, strokeLinecap: 'round' }))
  let children
  if (kind === 'sun') children = sun(24, 24, 7, 4.2)
  else if (kind === 'moon-clear') children = [jsx('path', { key: 'm', d: 'M28 11a13 13 0 100 26 11.5 11.5 0 010-26z', fill: sunC })]
  else if (kind === 'partly') children = [...sun(17, 17, 5, 3)] .concat([cloud(1, 7, 1, 0.95)])
  else if (kind === 'showers') children = [...sun(14, 15, 4.4, 2.6), cloud(1, 5, 0.95, 0.95), ...drops(2, 37)]
  else if (kind === 'cloudy') children = [cloud(-4, 1, 0.8, 0.55), cloud(0, 7, 1, 0.95)]
  else if (kind === 'overcast') children = [cloud(-3, 1, 0.86, 0.5), cloud(1, 7, 1, 0.82)]
  else if (kind === 'rain') children = [cloud(0, 1, 1, 0.95), ...drops(3, 37)]
  else if (kind === 'storm')
    children = [cloud(0, 0, 1, 0.95), jsx('path', { key: 'b', d: 'M26 32l-6 9h5l-2 7 9-10h-5z', fill: sunC }), ...drops(2, 38)]
  else if (kind === 'fog')
    children = [
      cloud(0, -2, 0.9, 0.55),
      ...[0, 1, 2].map(i => jsx('line', { key: 'f' + i, x1: 12 + i * 3, y1: 35 + i * 4, x2: 36 - i * 3, y2: 35 + i * 4, stroke: cloudC, strokeOpacity: 0.6, strokeWidth: 2, strokeLinecap: 'round' }))
    ]
  else if (kind === 'wind')
    children = [
      jsx('path', { key: 'w1', d: 'M7 18h19a4 4 0 10-4-4', stroke: cloudC, strokeWidth: 2, strokeLinecap: 'round' }),
      jsx('path', { key: 'w2', d: 'M7 25h25a4 4 0 11-4 4', stroke: cloudC, strokeWidth: 2, strokeLinecap: 'round', strokeOpacity: 0.85 }),
      jsx('path', { key: 'w3', d: 'M10 32h13', stroke: cloudC, strokeWidth: 2, strokeLinecap: 'round', strokeOpacity: 0.55 })
    ]
  else children = [...sun(17, 17, 5, 3), cloud(1, 7, 1, 0.95)]
  return jsx('svg', { ...base, children })
}

function Dot({ color, ring }) {
  return jsx('span', {
    style: {
      display: 'inline-block',
      width: '8px',
      height: '8px',
      borderRadius: '50%',
      background: color,
      border: ring ? '1px solid var(--ui-stroke-secondary)' : 'none',
      marginRight: '4px',
      verticalAlign: 'middle',
      flex: 'none'
    }
  })
}

function arcPoint(t) {
  const u = 1 - t
  return [u * u * 16 + 2 * u * t * 80 + t * t * 144, u * u * 78 + 2 * u * t * 4 + t * t * 78]
}

function moonLitPath(f) {
  const r = 8
  const k = Math.max(0.01, Math.abs(2 * f - 1) * r)
  const sweep = f >= 0.5 ? 1 : 0
  return 'M0 ' + -r + ' A ' + r + ' ' + r + ' 0 0 1 0 ' + r + ' A ' + k + ' ' + r + ' 0 0 ' + sweep + ' 0 ' + -r + ' Z'
}

function RiseSetItem({ icon, label, value, align }) {
  return jsxs('div', {
    style: { display: 'flex', alignItems: 'center', gap: '5px', flex: 1, justifyContent: align === 'right' ? 'flex-end' : 'flex-start', minWidth: 0 },
    children: [
      icon,
      jsxs('div', { style: { textAlign: align === 'right' ? 'right' : 'left', minWidth: 0 }, children: [
        jsx('div', { style: { fontSize: '0.62rem', color: 'var(--ui-text-tertiary)', lineHeight: 1.2 }, children: label }),
        jsx('div', { style: { fontSize: '0.82rem', fontWeight: 650, lineHeight: 1.25 }, children: value })
      ] })
    ]
  })
}

function SunCard({ sky }) {
  const now = sky.now
  const rise = sky.sun.rise
  const set = sky.sun.set
  const up = sky.sun.alt > -0.833
  const dayLen = rise && set ? set - rise : null
  let frac = 0
  if (rise && set) frac = Math.max(0, Math.min(1, (now - rise) / (set - rise)))
  if (!up) frac = now < (rise || 0) ? 0 : 1
  const t = frac
  const pt = arcPoint(t)
  const sx = up ? pt[0] : frac === 0 ? 16 : 144
  const sy = up ? pt[1] : 88
  const rays = []
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    rays.push(jsx('line', { key: 'r' + i, x1: sx + Math.cos(a) * 7.5, y1: sy + Math.sin(a) * 7.5, x2: sx + Math.cos(a) * 10.5, y2: sy + Math.sin(a) * 10.5, stroke: 'var(--ui-yellow)', strokeWidth: 1.5, strokeLinecap: 'round', opacity: up ? 1 : 0.5 }))
  }
  return jsxs('div', {
    style: { background: 'var(--ui-bg-card)', border: '1px solid var(--ui-stroke-secondary)', borderRadius: '10px', overflow: 'hidden', minWidth: 0, display: 'flex', flexDirection: 'column' },
    children: [
      jsxs('div', { style: { display: 'flex', alignItems: 'center', gap: '5px', padding: '6px 9px', fontSize: '0.72rem', fontWeight: 650 }, children: [
        jsx(Icon, { name: 'sun', size: 13, color: 'var(--ui-yellow)' }),
        '日出日落'
      ] }),
      jsxs('svg', {
        viewBox: '0 0 160 96',
        width: '100%',
        style: { display: 'block' },
        children: [
          jsx('defs', { children: jsx('linearGradient', { id: 'hks-sun-sky', x1: 0, y1: 0, x2: 0, y2: 1, children: [
            jsx('stop', { offset: '0%', stopColor: 'var(--ui-accent)', stopOpacity: 0.55 }),
            jsx('stop', { offset: '62%', stopColor: 'var(--ui-accent)', stopOpacity: 0.22 }),
            jsx('stop', { offset: '100%', stopColor: 'var(--ui-yellow)', stopOpacity: 0.4 })
          ] }) }),
          jsx('rect', { x: 0, y: 0, width: 160, height: 96, fill: 'url(#hks-sun-sky)' }),
          jsx('ellipse', { cx: 44, cy: 25, rx: 13, ry: 5, fill: 'var(--ui-text-primary)', opacity: 0.5 }),
          jsx('ellipse', { cx: 58, cy: 22, rx: 8, ry: 4.5, fill: 'var(--ui-text-primary)', opacity: 0.5 }),
          jsx('ellipse', { cx: 112, cy: 21, rx: 10, ry: 4, fill: 'var(--ui-text-primary)', opacity: 0.45 }),
          jsx('path', { d: 'M0 82 Q 30 70 62 79 T 160 76 L160 96 L0 96 Z', fill: 'var(--ui-green)', opacity: 0.55 }),
          jsx('rect', { x: 0, y: 78, width: 160, height: 18, fill: 'var(--ui-green)', opacity: 0.5 }),
          jsx('path', { d: 'M16 78 Q 80 4 144 78', fill: 'none', stroke: 'var(--ui-text-primary)', strokeOpacity: 0.4, strokeWidth: 1.5, strokeDasharray: '3 4' }),
          jsx('path', { d: 'M16 78 Q 80 4 144 78', fill: 'none', stroke: 'var(--ui-yellow)', strokeWidth: 2.4, strokeLinecap: 'round', pathLength: 1, strokeDasharray: Math.max(0.02, t).toFixed(4) + ' 1', opacity: up ? 1 : 0.55 }),
          jsxs('g', { children: [
            jsx('circle', { cx: sx, cy: sy, r: 5.6, fill: 'var(--ui-yellow)', opacity: up ? 1 : 0.6 }),
            ...rays
          ] })
        ]
      }),
      jsx('div', { style: { textAlign: 'center', fontSize: '0.6rem', color: 'var(--ui-text-secondary)', padding: '5px 4px 4px', lineHeight: 1.4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }, children: up ? '太陽喺天上，日長 ' + fmtDuration(dayLen) : '太陽喺地平線下，日出 ' + fmtTime(rise) }),
      jsxs('div', { style: { display: 'flex', gap: '4px', padding: '6px 8px 8px', borderTop: '1px solid var(--ui-stroke-quaternary)' }, children: [
        jsx(RiseSetItem, { icon: jsx(Icon, { name: 'sunrise', size: 15, color: 'var(--ui-yellow)' }), label: '日出', value: fmtTime(rise) }),
        jsx(RiseSetItem, { icon: jsx(Icon, { name: 'sunset', size: 15, color: 'var(--ui-yellow)' }), label: '日落', value: fmtTime(set), align: 'right' })
      ] })
    ]
  })
}

function MoonCard({ sky }) {
  const now = sky.now
  const rise = sky.moon.rise
  const set = sky.moon.set
  const up = sky.moon.alt > -0.3
  const pct = Math.round(sky.moon.illum * 100)
  let frac = 0
  if (rise && set) frac = Math.max(0, Math.min(1, (now - rise) / (set - rise)))
  if (!up) frac = now < (rise || 0) ? 0 : 1
  const pt = arcPoint(frac)
  const mx = up ? pt[0] : frac === 0 ? 22 : 138
  const my = up ? pt[1] : 86
  const stars = [
    [22, 18, 0.9], [48, 30, 0.7], [74, 14, 0.8], [96, 34, 0.6], [126, 16, 0.9], [142, 40, 0.7],
    [36, 44, 0.6], [108, 56, 0.6], [60, 54, 0.55], [132, 62, 0.55], [18, 60, 0.5], [84, 46, 0.5]
  ].map((s, i) => jsx('circle', { cx: s[0], cy: s[1], r: s[2], fill: 'var(--ui-text-primary)', opacity: 0.65 }))
  return jsxs('div', {
    style: { background: 'var(--ui-bg-card)', border: '1px solid var(--ui-stroke-secondary)', borderRadius: '10px', overflow: 'hidden', minWidth: 0, display: 'flex', flexDirection: 'column' },
    children: [
      jsxs('div', { style: { display: 'flex', alignItems: 'center', gap: '5px', padding: '6px 9px', fontSize: '0.72rem', fontWeight: 650 }, children: [
        jsx(Icon, { name: 'moon', size: 13, color: 'var(--ui-yellow)' }),
        '月出月落',
        jsx('span', { style: { marginLeft: 'auto', fontSize: '0.64rem', fontWeight: 500, color: 'var(--ui-text-tertiary)' }, children: '光度 ' + pct + '%' })
      ] }),
      jsxs('svg', {
        viewBox: '0 0 160 96',
        width: '100%',
        style: { display: 'block' },
        children: [
          jsx('defs', { children: jsx('linearGradient', { id: 'hks-moon-sky', x1: 0, y1: 0, x2: 0, y2: 1, children: [
            jsx('stop', { offset: '0%', stopColor: 'var(--ui-bg-secondary)', stopOpacity: 0.9 }),
            jsx('stop', { offset: '100%', stopColor: 'var(--ui-bg-tertiary)', stopOpacity: 0.55 })
          ] }) }),
          jsx('rect', { x: 0, y: 0, width: 160, height: 96, fill: 'url(#hks-moon-sky)' }),
          ...stars,
          jsx('rect', { x: 0, y: 78, width: 160, height: 18, fill: 'var(--ui-bg-card)', opacity: 0.75 }),
          jsx('line', { x1: 0, y1: 78, x2: 160, y2: 78, stroke: 'var(--ui-stroke-secondary)', strokeWidth: 1 }),
          jsx('path', { d: 'M16 78 Q 80 4 144 78', fill: 'none', stroke: 'var(--ui-text-primary)', strokeOpacity: 0.5, strokeWidth: 1.4, strokeDasharray: '2 4', strokeLinecap: 'round' }),
          jsxs('g', {
            transform: 'translate(' + mx + ' ' + my + ') scale(' + (sky.moon.waxing ? 1 : -1) + ' 1)',
            opacity: up ? 1 : 0.85,
            children: [
              jsx('circle', { cx: 0, cy: 0, r: 8.4, fill: 'var(--ui-bg-tertiary)' }),
              jsx('path', { d: moonLitPath(sky.moon.illum), fill: 'var(--ui-yellow)' }),
              jsx('circle', { cx: 0, cy: 0, r: 8.4, fill: 'none', stroke: 'var(--ui-yellow)', strokeOpacity: 0.35, strokeWidth: 0.8 })
            ]
          })
        ]
      }),
      jsx('div', { style: { textAlign: 'center', fontSize: '0.63rem', color: 'var(--ui-text-secondary)', padding: '5px 6px 4px', lineHeight: 1.4 }, children: up ? '月亮喺天上，光度 ' + pct + '%' : '月亮喺地平線下' }),
      jsxs('div', { style: { display: 'flex', gap: '4px', padding: '6px 8px 8px', borderTop: '1px solid var(--ui-stroke-quaternary)' }, children: [
        jsx(RiseSetItem, { icon: jsx(Icon, { name: 'moonrise', size: 15, color: 'var(--ui-yellow)' }), label: '月出', value: fmtTime(rise) }),
        jsx(RiseSetItem, { icon: jsx(Icon, { name: 'moonset', size: 15, color: 'var(--ui-yellow)' }), label: '月落', value: fmtTime(set), align: 'right' })
      ] })
    ]
  })
}

// ───────────────────────────── sky chart ─────────────────────────────
function drawMoon(ctx, x, y, r, illum, waxing, litColor, darkColor) {
  const f = Math.max(0, Math.min(1, illum))
  const side = waxing ? 1 : -1
  ctx.save()
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.clip()
  ctx.fillStyle = darkColor
  ctx.globalAlpha = 0.85
  ctx.fillRect(x - r, y - r, 2 * r, 2 * r)
  ctx.globalAlpha = 1
  ctx.save()
  ctx.translate(x, 0)
  ctx.scale(side, 1)
  ctx.translate(-x, 0)
  ctx.fillStyle = litColor
  ctx.beginPath()
  ctx.arc(x, y, r, -Math.PI / 2, Math.PI / 2, false)
  const k = Math.abs(2 * f - 1) * r
  if (f >= 0.5) ctx.ellipse(x, y, k, r, 0, Math.PI / 2, Math.PI * 1.5, false)
  else ctx.ellipse(x, y, k, r, 0, Math.PI / 2, -Math.PI / 2, true)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
  ctx.restore()
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.strokeStyle = litColor
  ctx.globalAlpha = 0.5
  ctx.lineWidth = 0.8
  ctx.stroke()
  ctx.globalAlpha = 1
}

function drawSky(ctx, w, h, sky, canvas) {
  const cs = getComputedStyle(canvas)
  const cssVar = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback
  const cPrimary = cssVar('--ui-text-primary', cs.color || '')
  const cSecondary = cssVar('--ui-text-secondary', cPrimary)
  const cTertiary = cssVar('--ui-text-tertiary', cSecondary)
  const cStroke = cssVar('--ui-stroke-secondary', cTertiary)
  const cYellow = cssVar('--ui-yellow', cPrimary)
  const cRed = cssVar('--ui-red', cPrimary)
  const cHalo = cssVar('--ui-bg-card', cPrimary)
  const fontFamily = cs.fontFamily || 'system-ui, sans-serif'

  ctx.clearRect(0, 0, w, h)

  const pad = 14
  const R = Math.max(40, Math.min(w, h) / 2 - pad)
  const cx = w / 2
  const cy = h / 2
  const lat = HK.lat
  const lst = sky.lst
  const toScreen = aa => {
    const rr = ((90 - aa.alt) / 90) * R
    const a = aa.az * RAD
    return [cx - rr * Math.sin(a), cy - rr * Math.cos(a)]
  }
  const proj = (ra, dec) => {
    const aa = radecToAltAz(ra, dec, lat, lst)
    if (aa.alt < 0) return null
    const p = toScreen(aa)
    p.alt = aa.alt
    p.az = aa.az
    return p
  }

  // horizon + altitude rings
  ctx.strokeStyle = cStroke
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.arc(cx, cy, R, 0, Math.PI * 2)
  ctx.stroke()
  ctx.save()
  ctx.globalAlpha = 0.35
  ctx.setLineDash([2, 4])
  for (const altRing of [30, 60]) {
    ctx.beginPath()
    ctx.arc(cx, cy, R * ((90 - altRing) / 90), 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.restore()

  // constellation lines
  ctx.strokeStyle = cTertiary
  ctx.globalAlpha = 0.34
  ctx.lineWidth = 0.8
  ctx.beginPath()
  for (const poly of CATALOG.lines) {
    let prev = null
    for (const pt of poly) {
      const p = proj(pt[0], pt[1])
      if (p && prev) {
        ctx.moveTo(prev[0], prev[1])
        ctx.lineTo(p[0], p[1])
      }
      prev = p
    }
  }
  ctx.stroke()
  ctx.globalAlpha = 1

  // stars, bucketed by brightness alpha
  const buckets = [[], [], []]
  for (const s of CATALOG.stars) {
    const p = proj(s[0], s[1])
    if (!p) continue
    buckets[s[2] < 2 ? 0 : s[2] < 4 ? 1 : 2].push(p, s[2])
  }
  const alphas = [1, 0.82, 0.58]
  ctx.fillStyle = cPrimary
  for (let bi = 0; bi < 3; bi++) {
    const b = buckets[bi]
    if (!b.length) continue
    ctx.globalAlpha = alphas[bi]
    ctx.beginPath()
    for (let j = 0; j < b.length; j += 2) {
      const p = b[j]
      const mag = b[j + 1]
      const rr = Math.max(0.55, (6.0 - mag) * 0.33)
      ctx.moveTo(p[0] + rr, p[1])
      ctx.arc(p[0], p[1], rr, 0, Math.PI * 2)
    }
    ctx.fill()
  }
  ctx.globalAlpha = 1

  const labels = []
  let hasRadiant = false

  // constellation names — only the highest few, to keep a 340px pane readable
  const consCands = []
  for (const c of CATALOG.constellations) {
    const aa = radecToAltAz(c[0], c[1], lat, lst)
    if (aa.alt < 22) continue
    consCands.push({ aa, c })
  }
  consCands.sort((a, b) => b.aa.alt - a.aa.alt)
  for (const cand of consCands.slice(0, 7)) {
    const p = toScreen(cand.aa)
    labels.push({ x: p[0], y: p[1], text: cand.c[2], color: cTertiary, size: 9.5, weight: 500, prio: 1, kind: 'const' })
  }
  // bright star names
  for (const n of CATALOG.names) {
    const aa = radecToAltAz(n[0], n[1], lat, lst)
    if (aa.alt < 4) continue
    const p = toScreen(aa)
    labels.push({ x: p[0], y: p[1], text: n[2], color: cSecondary, size: 10.5, weight: 600, prio: 3, mag: n[3] == null ? 9 : n[3], kind: 'star' })
  }
  // planets
  for (const pl of sky.planets) {
    if (pl.alt <= 0) continue
    const p = toScreen(pl)
    const pr = PLANET_RADIUS[pl.key] || 2.8
    ctx.fillStyle = cYellow
    ctx.globalAlpha = 0.22
    ctx.beginPath()
    ctx.arc(p[0], p[1], pr + 3.2, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.beginPath()
    ctx.arc(p[0], p[1], pr, 0, Math.PI * 2)
    ctx.fill()
    labels.push({ x: p[0], y: p[1], text: pl.zh, color: cYellow, size: 11.5, weight: 650, prio: 5, kind: 'marker' })
  }
  // moon
  const moon = sky.moon
  if (moon.alt > 0) {
    const p = toScreen(moon)
    drawMoon(ctx, p[0], p[1], 6.5, moon.illum, moon.waxing, cYellow, cStroke)
    labels.push({ x: p[0], y: p[1], text: '月亮', color: cYellow, size: 11.5, weight: 650, prio: 6, kind: 'marker' })
  }
  // meteor shower radiants
  for (const sh of sky.showers.active) {
    if (sh.alt <= 0) continue
    const p = toScreen(sh)
    hasRadiant = true
    ctx.strokeStyle = cRed
    ctx.fillStyle = cRed
    ctx.lineWidth = 1.6
    ctx.globalAlpha = 0.9
    ctx.beginPath()
    ctx.arc(p[0], p[1], 1.6, 0, Math.PI * 2)
    ctx.fill()
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 4
      const dx = Math.cos(a) * 5
      const dy = Math.sin(a) * 5
      ctx.beginPath()
      ctx.moveTo(p[0] - dx, p[1] - dy)
      ctx.lineTo(p[0] + dx, p[1] + dy)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    labels.push({ x: p[0], y: p[1], text: '輻射點', color: cRed, size: 11, weight: 650, prio: 7, kind: 'marker' })
  }

  // cardinal points
  ctx.fillStyle = cSecondary
  ctx.font = '600 11px ' + fontFamily
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('北', cx, cy - R - 8)
  ctx.fillText('南', cx, cy + R + 8)
  ctx.fillText('東', cx - R - 9, cy)
  ctx.fillText('西', cx + R + 9, cy)

  // labels with simple collision avoidance
  labels.sort((a, b) => b.prio - a.prio || (a.mag || 9) - (b.mag || 9))
  const placed = []
  const overlaps = r =>
    placed.some(b => !(r.x > b.x + b.w + 2 || r.x + r.w + 2 < b.x || r.y > b.y + b.h + 1 || r.y + r.h + 1 < b.y))
  for (const lb of labels) {
    ctx.font = (lb.weight || 500) + ' ' + lb.size + 'px ' + fontFamily
    const tw = ctx.measureText(lb.text).width
    const th = lb.size + 2
    const tries =
      lb.kind === 'const'
        ? [[-tw / 2, -th / 2], [-tw / 2, -th / 2 - 10], [-tw / 2, -th / 2 + 10]]
        : [[6, -th / 2], [-tw - 6, -th / 2], [-tw / 2, -th - 3], [-tw / 2, 3], [6, -th - 3], [-tw - 6, -th - 3], [6, 3], [-tw - 6, 3]]
    let rect = null
    for (const [dx, dy] of tries) {
      const r = { x: lb.x + dx, y: lb.y + dy, w: tw, h: th }
      if (r.x < 2 || r.x + r.w > w - 2 || r.y < 2 || r.y + r.h > h - 2) continue
      if (overlaps(r)) continue
      rect = r
      break
    }
    if (!rect) continue
    placed.push(rect)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    if (lb.kind !== 'const') {
      ctx.strokeStyle = cHalo
      ctx.lineWidth = 3
      ctx.lineJoin = 'round'
      ctx.strokeText(lb.text, rect.x, rect.y + th / 2)
    }
    ctx.fillStyle = lb.color
    ctx.fillText(lb.text, rect.x, rect.y + th / 2)
  }

  // thin mask over cardinal gaps is unnecessary; chart done
  return hasRadiant
}



// ───────────────────────────── hour plan & events ─────────────────────────────

function chartBase(nowMs) {
  const p = hktParts(nowMs)
  const ds = hktDayStart(nowMs)
  return p.h < 7 ? ds - 86400000 + 17 * 3600000 : ds + 17 * 3600000
}
function defaultSliderIdx(nowMs) {
  const p = hktParts(nowMs)
  if (p.h >= 17) return Math.max(0, Math.min(14, Math.round(p.h - 17 + p.min / 60)))
  if (p.h < 7) return Math.max(0, Math.min(14, Math.round(p.h + 7 + p.min / 60)))
  return 5 // 22:00
}
function visibleHighlights(sky, chartMs) {
  const lst = lstDeg(chartMs)
  const stars = []
  for (const n of CATALOG.names) {
    const aa = radecToAltAz(n[0], n[1], HK.lat, lst)
    if (aa.alt > 8) stars.push({ zh: n[2], mag: n[3] == null ? 9 : n[3] })
  }
  stars.sort((a, b) => a.mag - b.mag)
  const out = stars.slice(0, 9).map(s => s.zh)
  for (const p of sky.planets) if (p.alt > 8) out.push(p.zh)
  if (sky.moon.alt > 8) out.push('月亮')
  return out
}

const SHOWER_META = {
  '象限儀座流星雨': {
    en: 'Quadrantids',
    wiki: 'Quadrantids',
    photo: 'https://commons.wikimedia.org/wiki/Special:FilePath/QUADRANTID%20meteor%20on%20January%203%202009.jpg?width=800',
    desc: '母體係小行星 2003 EH1。峰值好短而集中，通常喺 1 月 3 至 4 日之間；輻射點喺牧夫座方向，下半夜升得較高。'
  },
  '天琴座流星雨': {
    en: 'Lyrids',
    wiki: 'Lyrids',
    photo: 'https://upload.wikimedia.org/wikipedia/commons/3/36/Lyrid_meteor_shower_radiant_point.jpeg',
    desc: '母體係 C/1861 G1 Thatcher 彗星，活躍期 4 月 14 至 30 日；輻射點喺天琴座，流星速度中等。'
  },
  '寶瓶座η流星雨': {
    en: 'Eta Aquariids',
    wiki: 'Eta Aquariids',
    photo: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/9d/Meteor_shower_in_the_Chilean_Desert_%28annotated%29_%28potw2227b%29.jpg/960px-Meteor_shower_in_the_Chilean_Desert_%28annotated%29_%28potw2227b%29.jpg',
    desc: '母體係哈雷彗星，活躍期 4 月 19 日至 5 月 28 日；香港緯度較低，輻射點喺黎明前先升上地平線。'
  },
  '南寶瓶座δ流星雨': {
    en: 'Southern Delta Aquariids',
    wiki: 'Southern Delta Aquariids',
    photo: 'https://commons.wikimedia.org/wiki/Special:FilePath/Under%20the%20summer%20stars%20(54671841582).jpg?width=800',
    desc: '母體係 96P/Machholz 彗星，活躍期 7 月 12 日至 8 月 23 日；高峰期同英仙座流星雨前夕重疊。'
  },
  '英仙座流星雨': {
    en: 'Perseids',
    wiki: 'Perseids',
    photo: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e4/Perseid_Meteor_Shower_at_Mojave_National_Preserve_%2851374983157%29_%28cropped%29.jpg/960px-Perseid_Meteor_Shower_at_Mojave_National_Preserve_%2851374983157%29_%28cropped%29.jpg',
    desc: '母體係 Swift–Tuttle 彗星，活躍期 7 月 17 日至 8 月 24 日；係每年最受歡迎嘅流星雨之一。'
  },
  '天龍座流星雨': {
    en: 'Draconids',
    wiki: 'Draconids',
    photo: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d7/Draconids_1933%2C_F._Quenisset.jpg/960px-Draconids_1933%2C_F._Quenisset.jpg',
    desc: '母體係 21P/Giacobini–Zinner 彗星，活躍期 10 月 6 至 10 日；流量變化好大，個別年份會爆發。'
  },
  '獵戶座流星雨': {
    en: 'Orionids',
    wiki: 'Orionids',
    photo: 'https://commons.wikimedia.org/wiki/Special:FilePath/Orionid%20Meteor%20Shower%20Composite%20(50521737888).jpg?width=800',
    desc: '母體係哈雷彗星，活躍期 10 月 2 日至 11 月 7 日；輻射點喺獵戶座，後半夜較容易睇。'
  },
  '獅子座流星雨': {
    en: 'Leonids',
    wiki: 'Leonids',
    photo: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a7/Leonid_Meteor.jpg/960px-Leonid_Meteor.jpg',
    desc: '母體係 55P/Tempel–Tuttle 彗星，活躍期 11 月 6 至 30 日；歷史上出現過流星暴。'
  },
  '雙子座流星雨': {
    en: 'Geminids',
    wiki: 'Geminids',
    photo: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0d/Geminids.jpg/960px-Geminids.jpg',
    desc: '母體係小行星 3200 Phaethon，活躍期 12 月 4 至 17 日；ZHR 高，係全年最穩定嘅流星雨。'
  },
  '小熊座流星雨': {
    en: 'Ursids',
    wiki: '',
    page: 'https://commons.wikimedia.org/wiki/File:Ursids_meteor_shower_over_a_saguaro_in_Arizona,_US.jpg',
    photo: 'https://commons.wikimedia.org/wiki/Special:FilePath/Ursids%20meteor%20shower%20over%20a%20saguaro%20in%20Arizona%2C%20US.jpg?width=800',
    desc: '母體係 8P/Tuttle 彗星，活躍期 12 月 17 至 26 日；輻射點喺小熊座，香港位於北半球較易睇。'
  }
}

function moonPhaseAt(ms) {
  const d = daysSinceEpoch(ms)
  return moonIllum(sunPos(d), moonPos(d))
}

function buildEvents(sky, weather) {
  const now = Date.now()
  const out = []
  const upcoming = sky.showers.upcoming
  const act = sky.showers.active[0] || null
  const picked = []
  if (act) picked.push({ ...act, isActive: true })
  for (const s of upcoming) {
    if (picked.length >= 2) break
    if (!picked.find(p => p.zh === s.zh)) picked.push({ ...s, isActive: false })
  }
  for (const sh of picked) {
    const meta = SHOWER_META[sh.zh] || { en: 'Meteor shower', wiki: 'Meteor shower', photo: '', desc: '' }
    const peak = sh.isActive ? sh.peakMs : sh.nextPeakMs
    const days = Math.max(0, Math.ceil((sh.nextPeakMs - now) / 86400000))
    const pm = moonPhaseAt(peak)
    const ppct = Math.round(pm.illum * 100)
    const moonNote =
      ppct < 20
        ? '月光干擾輕微（照亮約 ' + ppct + '%）'
        : ppct < 55
          ? '月光有少少影響（照亮約 ' + ppct + '%）'
          : '月光干擾較大（照亮約 ' + ppct + '%）'
    const pk = hktParts(peak)
    const peakKey = pk.y * 10000 + pk.m * 100 + pk.d
    const fday = weather && weather.days ? weather.days.find(d => parseInt(d.date, 10) === peakKey) : null
    out.push({
      kind: 'shower',
      key: 'sh-' + sh.zh,
      title: sh.zh,
      en: meta.en,
      badge: sh.isActive ? '活躍中' : days <= 0 ? '今晚' : '仲有 ' + days + ' 日',
      subtitle: '峰值 ' + fmtFullDate(peak) + (sh.isActive ? '（活躍期內）' : ''),
      rows: [
        ['活躍期', fmtMDShort(sh.startMs) + ' 至 ' + fmtMDShort(sh.endMs)],
        ['最佳時段', '峰值夜深夜至黎明前（輻射點升得最高嗰陣）'],
        ['流量', 'ZHR 約 ' + sh.zhr + ' 顆/小時'],
        ['月光', moonNote],
        ['高峰晚天氣', fday ? starVerdict(fday.weather).label + '（' + fday.weather + '）' : '距離太遠，天氣預報未覆蓋到嗰晚']
      ],
      desc: meta.desc,
      wiki: meta.wiki,
      photo: meta.photo,
      page: meta.page || 'https://en.wikipedia.org/wiki/' + encodeURIComponent(meta.wiki),
      source: '資料來源：IMO 流星雨曆 · 相片：Wikimedia Commons'
    })
  }
  const full = sky.phases.find(p => p.zh === '滿月')
  const newM = sky.phases.find(p => p.zh === '新月')
  if (full) {
    const days = Math.max(0, Math.ceil((full.ms - now) / 86400000))
    out.push({
      kind: 'moon',
      key: 'moon-full',
      title: '滿月',
      en: 'Full Moon',
      badge: days <= 0 ? '今晚' : '仲有 ' + days + ' 日',
      subtitle: fmtFullDate(full.ms) + '（' + relDay(full.ms) + '）',
      rows: [
        ['時間', fmtDate(full.ms, true) + ' HKT'],
        ['最佳時段', '黃昏月出至深夜（成晚可見）'],
        ['看點', '月面光度 100%，肉眼已經好光；長焦可以影月面細節']
      ],
      desc: '滿月前後月球正面完全被陽光照亮，係最好認嘅天體；不過月光會蓋過暗星，想睇銀河就要避開滿月嗰幾晚。',
      wiki: 'Full moon',
      photo: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/4/4a/FullMoon2020.jpg/960px-FullMoon2020.jpg',
      page: 'https://en.wikipedia.org/wiki/Full_moon',
      source: '天文計算 · 相片：Wikimedia Commons'
    })
  }
  if (newM) {
    const days = Math.max(0, Math.ceil((newM.ms - now) / 86400000))
    out.push({
      kind: 'moon',
      key: 'moon-new',
      title: '新月',
      en: 'New Moon',
      badge: days <= 0 ? '今晚' : '仲有 ' + days + ' 日',
      subtitle: fmtFullDate(newM.ms) + '（' + relDay(newM.ms) + '）',
      rows: [
        ['時間', fmtDate(newM.ms, true) + ' HKT'],
        ['最佳時段', '成晚（冇月光影響）'],
        ['看點', '夜空最暗，最適合睇暗星同影銀河']
      ],
      desc: '新月前後月球位於地球同太陽之間，整晚冇月光干擾，係觀星同影星空最好嘅時段。',
      wiki: 'New moon',
      photo: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/d/dd/New_Moon.jpg/960px-New_Moon.jpg',
      page: 'https://en.wikipedia.org/wiki/New_moon',
      source: '天文計算 · 相片：Wikimedia Commons'
    })
  }
  return out
}

function EventPhoto({ ev }) {
  const [failed, setFailed] = useState(false)
  const { data } = useQuery({
    queryKey: [ID, 'photo', ev.wiki || ev.title],
    queryFn: () => (ev.wiki ? fetchWikiPhoto(ev.wiki, ev.photo) : Promise.resolve(null)),
    staleTime: 60 * 60 * 1000,
    retry: 0
  })
  const src = (data && data.url) || ev.photo
  const page = (data && data.page) || ev.page
  useEffect(() => {
    setFailed(false)
  }, [src])
  const clickable = !!(page && openUrl)
  return jsxs('div', {
    onClick: () => {
      if (clickable) openUrl(page)
    },
    style: {
      position: 'relative',
      height: '136px',
      overflow: 'hidden',
      cursor: clickable ? 'pointer' : 'default',
      background: 'linear-gradient(135deg, var(--ui-bg-tertiary), var(--ui-bg-card))'
    },
    children: [
      src && !failed
        ? jsx('img', {
            src,
            alt: ev.title,
            onError: () => setFailed(true),
            style: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', display: 'block' }
          })
        : null,
      jsx('div', { style: { position: 'absolute', inset: 0, background: 'linear-gradient(to top, var(--ui-bg-card) 2%, color-mix(in srgb, var(--ui-bg-card) 48%, transparent) 46%, transparent 82%)' } }),
      jsxs('div', { style: { position: 'absolute', left: '10px', right: '10px', bottom: '8px', display: 'flex', alignItems: 'flex-end', gap: '8px' }, children: [
        jsxs('div', { style: { flex: 1, minWidth: 0 }, children: [
          jsxs('div', { style: { fontSize: '0.92rem', fontWeight: 700, lineHeight: 1.25 }, children: [
            ev.title,
            ev.en ? jsx('span', { style: { fontSize: '0.66rem', fontWeight: 500, color: 'var(--ui-text-secondary)' }, children: '（' + ev.en + '）' }) : null
          ] }),
          jsx('div', { style: { fontSize: '0.65rem', color: 'var(--ui-text-secondary)', marginTop: '1px' }, children: ev.subtitle })
        ] }),
        jsx('span', { style: { flex: 'none', padding: '2px 8px', borderRadius: '999px', background: 'var(--ui-yellow)', color: 'var(--ui-bg-card)', fontSize: '0.65rem', fontWeight: 700, whiteSpace: 'nowrap' }, children: ev.badge })
      ] })
    ]
  })
}

function EventCard({ ev }) {
  return jsxs('article', {
    style: { background: 'var(--ui-bg-card)', border: '1px solid var(--ui-stroke-secondary)', borderRadius: '12px', overflow: 'hidden' },
    children: [
      jsx(EventPhoto, { ev }),
      jsxs('div', { style: { padding: '8px 11px 10px' }, children: [
        jsx('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' }, children: ev.rows.map(row =>
          jsxs('div', { style: { display: 'flex', gap: '6px', fontSize: '0.72rem', lineHeight: 1.5 }, children: [
            jsx('span', { style: { flex: 'none', width: '5.4em', whiteSpace: 'nowrap', color: 'var(--ui-text-tertiary)' }, children: row[0] }),
            jsx('span', { style: { flex: 1, minWidth: 0, color: 'var(--ui-text-secondary)' }, children: row[1] })
          ] }, row[0])
        ) }),
        ev.desc ? jsx('div', { style: { marginTop: '6px', fontSize: '0.73rem', lineHeight: 1.55, ...DIM }, children: ev.desc }) : null,
        jsx('div', { style: { marginTop: '6px', fontSize: '0.62rem', ...FAINT }, children: ev.source })
      ] })
    ]
  })
}

function ForecastStrip({ weather }) {
  if (!weather || !weather.days || !weather.days.length) return null
  return jsxs('section', {
    children: [
      jsx('div', { style: SECTION_TITLE, children: '未來三日天氣預報' }),
      jsx('div', { style: SECTION_SUB, children: '天文台預報，連同每晚的觀星判決' }),
      jsx('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: '6px' }, children: weather.days.map(d => {
        const v = starVerdict(d.weather)
        return jsxs('div', {
          key: d.date,
          style: { ...CARD, padding: '8px 6px', textAlign: 'center' },
          children: [
            jsx('div', { style: { fontSize: '0.76rem', fontWeight: 700 }, children: fmtForecastDay(d.date) }),
            jsx('div', { style: { fontSize: '0.62rem', ...FAINT, marginBottom: '3px' }, children: d.week }),
            jsx('div', { style: { display: 'flex', justifyContent: 'center', margin: '1px 0' }, children: jsx(WeatherGlyph, { code: d.icon, size: 30 }) }),
            jsx('div', { style: { fontSize: '0.8rem', fontWeight: 650 }, children: d.minT + '°–' + d.maxT + '°' }),
            jsx('div', { style: { fontSize: '0.64rem', ...DIM, lineHeight: 1.35, marginTop: '2px', minHeight: '4em', wordBreak: 'keep-all', overflowWrap: 'anywhere' }, children: d.weather }),
            d.psr ? jsx('div', { style: { fontSize: '0.62rem', ...FAINT, marginTop: '2px' }, children: '雨：' + d.psr }) : null,
            jsx('div', { style: { fontSize: '0.62rem', fontWeight: 600, color: verdictColor(v.level), marginTop: '2px' }, children: verdictSentence(v.level) })
          ]
        })
      }) })
    ]
  })
}

function SkyChart({ sky }) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  const drawRef = useRef(() => {})

  drawRef.current = () => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return
    const w = wrap.clientWidth
    if (!w) return
    const h = Math.round(w * 0.98)
    const dpr = Math.min(2.5, window.devicePixelRatio || 1)
    const pw = Math.round(w * dpr)
    const ph = Math.round(h * dpr)
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw
      canvas.height = ph
      canvas.style.height = h + 'px'
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawSky(ctx, w, h, sky, canvas)
  }

  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    let raf = 0
    const schedule = () => {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        drawRef.current()
      })
    }
    schedule()
    const ro = new ResizeObserver(schedule)
    ro.observe(wrap)
    return () => {
      ro.disconnect()
      if (raf) cancelAnimationFrame(raf)
    }
  }, [])

  useEffect(() => {
    drawRef.current()
  }, [sky])

  return jsx('div', {
    ref: wrapRef,
    style: { position: 'relative', width: '100%', minWidth: 0 },
    children: jsx('canvas', { ref: canvasRef, style: { width: '100%', display: 'block' } })
  })
}

function buildMeteorText(sky) {
  const active = sky.showers.active
  if (active.length) {
    const sh = active[0]
    const dKey = hktDayKey(sh.peakMs) - hktDayKey(Date.now())
    const peakBit =
      dKey === 0
        ? '今晚就係峰值'
        : dKey > 0
          ? '峰值喺' + fmtDate(sh.peakMs) + '（' + dKey + ' 日後）'
          : '峰值已過（' + fmtDate(sh.peakMs) + '，' + -dKey + ' 日前）'
    const nowBit =
      sh.alt > 0
        ? '輻射點而家喺' + sh.dir + '約 ' + Math.round(sh.alt) + '°'
        : '輻射點而家喺地平線下，入夜後最高約 ' + Math.round(Math.max(0, sh.nightMaxAlt)) + '°'
    const markBit = sh.alt > 0 ? '輻射點已喺圖中標示。' : '拖時間滑桿去入夜時段就會見到紅色輻射點標記。'
    return (
      '今晚有' +
      sh.zh +
      '喺活躍期內（' +
      fmtMDShort(sh.startMs) +
      '–' +
      fmtMDShort(sh.endMs) +
      '），' +
      nowBit +
      '，' +
      peakBit +
      '，ZHR 約\u00a0' +
      sh.zhr +
      '。' +
      markBit +
      '流星會由嗰一點附近向四方劃出，唔使死盯住輻射點，望住佢周圍一大片天就得。'
    )
  }
  const next = sky.showers.upcoming[0]
  if (next) {
    const days = Math.max(0, Math.round((next.nextPeakMs - Date.now()) / 86400000))
    return (
      '目前冇流星雨喺活躍期內。下一個係' +
      next.zh +
      '（' +
      fmtMDShort(next.nextPeakMs) +
      ' 峰值，約 ' +
      days +
      ' 日後，ZHR 約\u00a0' +
      next.zhr +
      '）。'
    )
  }
  return ''
}

function SkyPane() {
  const [tick, setTick] = useState(0)
  const [showForecast, setShowForecast] = useState(false)
  const [camKey, setCamKey] = useState('cp1')
  const [photoOk, setPhotoOk] = useState(true)
  const [chartOpen, setChartOpen] = useState(true)
  const [sliderIdx, setSliderIdx] = useState(() => defaultSliderIdx(Date.now()))
  const chartAutoDone = useRef(false)
  const chartTouched = useRef(false)

  useEffect(() => {
    const id = setInterval(() => setTick(t => t + 1), 60000)
    return () => clearInterval(id)
  }, [])

  const { data: weather, error: weatherError, isLoading: weatherLoading, isFetching, refetch, dataUpdatedAt } = useQuery({
    queryKey: [ID, 'hko-weather'],
    queryFn: fetchHkoWeather,
    refetchInterval: 10 * 60 * 1000,
    staleTime: 5 * 60 * 1000,
    retry: 1
  })

  const now = Date.now()
  const sky = useMemo(() => computeSky(now), [tick, dataUpdatedAt])
  const chartMs = chartBase(now) + sliderIdx * 3600000
  const chartSky = useMemo(() => computeSky(chartMs), [chartMs, tick])
  const events = useMemo(() => buildEvents(sky, weather), [sky, weather])

  // Auto-collapse the star chart on load when tonight's sky is hard to observe
  // (rain / overcast). Runs once, and never overrides a manual toggle.
  useEffect(() => {
    if (chartAutoDone.current || chartTouched.current) return
    if (!weather) return
    chartAutoDone.current = true
    const d0 = weather.days && weather.days[0]
    const txt = (d0 && d0.weather) || weather.forecast || ''
    if (starVerdict(txt).level <= 1) setChartOpen(false)
  }, [weather])


  const cam = HKO_CAMS.find(c => c.key === camKey) || HKO_CAMS[0]
  const bust = Math.floor(((weather && weather.fetchedAt) || now) / 300000)
  const heroSrc = hkoCamUrl(cam, bust)
  const forecastDay = weather && weather.days && weather.days[0]
  const tonightText = (forecastDay && forecastDay.weather) || (weather && weather.forecast) || ''
  const verdict = starVerdict(tonightText)
  const activeShower = chartSky.showers.active[0] || null
  const meteorText = buildMeteorText(sky)
  const moonPct = Math.round(chartSky.moon.illum * 100)
  const hl = visibleHighlights(chartSky, chartMs)
  const explainBase =
    '星空成晚會慢慢由東向西轉：' +
    fmtHourLabel(chartMs) +
    ' 嗰陣，圖左邊（東邊）啱啱升起嘅星，之後會行上天頂附近，天光前就落到西邊。拖動上面條時間滑桿，由日落逐個鐘拖到日出，就睇到邊個部份幾時出現。'

  const sliderStyle =
    '.hks-slider{-webkit-appearance:none;appearance:none;width:100%;height:6px;border-radius:999px;outline:none;cursor:pointer;' +
    'background:linear-gradient(to right,var(--ui-yellow) var(--pct),var(--ui-stroke-secondary) var(--pct))}' +
    '.hks-slider::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:15px;height:15px;border-radius:50%;' +
    'background:var(--ui-yellow);border:2px solid var(--ui-bg-card);box-shadow:0 0 0 1px var(--ui-yellow);cursor:pointer}' +
    '.hks-root > *{flex-shrink:0}'

  return jsxs('div', {
    className: 'hks-root',
    style: {
      height: '100%',
      overflowY: 'auto',
      boxSizing: 'border-box',
      padding: '10px 10px 22px',
      color: 'var(--ui-text-primary)',
      display: 'flex',
      flexDirection: 'column',
      gap: '13px'
    },
    children: [
      jsx('style', { children: sliderStyle }),

      // header
      jsxs('div', {
        style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
        children: [
          jsxs('div', {
            style: { minWidth: 0 },
            children: [
              jsx('div', { style: { fontSize: '0.92rem', fontWeight: 700, letterSpacing: '-0.01em' }, children: '香港天氣與天文奇觀' }),
              jsx('div', {
                style: { fontSize: '0.64rem', color: 'var(--ui-text-tertiary)', marginTop: '2px' },
                children:
                  (weather && weather.updateTime
                    ? '天文台 ' + fmtTime(Date.parse(weather.updateTime)) + ' 更新'
                    : '香港天文台') + ' · Hipparcos J2000 星圖'
              })
            ]
          }),
          jsx('button', {
            type: 'button',
            onClick: () => {
              setPhotoOk(true)
              refetch()
            },
            disabled: isFetching,
            style: { ...SMALL_BTN, display: 'flex', alignItems: 'center', gap: '4px' },
            children: isFetching ? '更新中…' : '↻ 更新'
          })
        ]
      }),

      // weather hero with live HKO photo
      jsxs('section', {
        style: { ...CARD, padding: 0, overflow: 'hidden' },
        children: [
          jsxs('div', {
            style: {
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'flex-end',
              background: 'linear-gradient(160deg, var(--ui-bg-tertiary), var(--ui-bg-card))'
            },
            children: [
              photoOk
                ? jsx('img', {
                    src: heroSrc,
                    alt: '香港天文台即時天氣相片',
                    onError: () => setPhotoOk(false),
                    style: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }
                  })
                : null,
              jsx('div', { style: { position: 'absolute', inset: 0, background: 'linear-gradient(to top, var(--ui-bg-card) 0%, color-mix(in srgb, var(--ui-bg-card) 55%, transparent) 44%, transparent 80%)' } }),
              jsxs('div', {
                style: {
                  position: 'absolute',
                  top: '8px',
                  right: '8px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '3px 8px',
                  borderRadius: '999px',
                  background: 'color-mix(in srgb, var(--ui-bg-card) 82%, transparent)',
                  color: 'var(--ui-text-secondary)',
                  fontSize: '0.6rem',
                  backdropFilter: 'blur(4px)',
                  maxWidth: '90%'
                },
                children: [
                  jsx(Icon, { name: 'camera', size: 11 }),
                  jsx('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, children: '天文台即時相片 · ' + cam.zh + ' ' + (weather ? fmtTime12(weather.fetchedAt) : '') })
                ]
              }),
              jsxs('div', {
                style: { position: 'relative', padding: '70px 12px 8px' },
                children: [
                  jsx('div', { style: { fontSize: '0.84rem', fontWeight: 650, marginBottom: '2px' }, children: '現時天氣' }),
                  jsxs('div', {
                    style: { display: 'flex', alignItems: 'center', gap: '9px' },
                    children: [
                      jsx(WeatherGlyph, { code: weather ? weather.iconCode : null, size: 44 }),
                      jsx('span', {
                        style: { fontSize: '2rem', fontWeight: 700, lineHeight: 1, letterSpacing: '-0.02em' },
                        children: weather && weather.temp != null ? weather.temp + weather.unit : '—'
                      }),
                      jsxs('div', {
                        style: { marginLeft: 'auto', display: 'flex', flexDirection: 'column', gap: '3px', fontSize: '0.67rem', color: 'var(--ui-text-primary)', textAlign: 'right' },
                        children: [
                          weather && weather.humidity != null
                            ? jsxs('span', { style: { display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'flex-end' }, children: [
                                jsx(Icon, { name: 'drop', size: 12 }),
                                '相對濕度 ' + weather.humidity + '%'
                              ] })
                            : null,
                          weather && weather.uv != null
                            ? jsxs('span', { style: { display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'flex-end' }, children: [
                                jsx(Icon, { name: 'sun', size: 12, color: 'var(--ui-yellow)' }),
                                '紫外線指數 ' + weather.uv + (weather.uvDesc ? '（' + weather.uvDesc + '）' : '')
                              ] })
                            : null
                        ]
                      })
                    ]
                  })
                ]
              })
            ]
          }),
          jsxs('div', {
            style: { padding: '9px 11px 11px' },
            children: [
              jsx('div', {
                style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' },
                children: HKO_CAMS.map(c => {
                  const sel = c.key === camKey
                  return jsx('button', {
                    type: 'button',
                    onClick: () => {
                      setCamKey(c.key)
                      setPhotoOk(true)
                    },
                    style: {
                      padding: '4px 11px',
                      borderRadius: '999px',
                      border: sel ? '1px solid var(--ui-yellow)' : '1px solid var(--ui-stroke-secondary)',
                      background: sel ? 'var(--ui-yellow)' : 'transparent',
                      color: sel ? 'var(--ui-bg-card)' : 'var(--ui-text-secondary)',
                      fontSize: '0.7rem',
                      fontWeight: sel ? 700 : 500,
                      fontFamily: 'inherit',
                      cursor: 'pointer'
                    },
                    children: c.zh
                  })
                })
              }),
              weather && weather.warning
                ? jsx('div', {
                    style: { marginBottom: '7px', padding: '4px 8px', borderRadius: '6px', border: '1px solid var(--ui-orange)', color: 'var(--ui-orange)', fontSize: '0.74rem', fontWeight: 600 },
                    children: weather.warning
                  })
                : null,
              weather && weather.forecast
                ? jsxs('div', { style: { fontSize: '0.79rem', lineHeight: 1.55, color: 'var(--ui-text-primary)' }, children: [
                    jsx('div', { children: weather.forecast }),
                    weather.outlook
                      ? jsx('div', {
                          style: {
                            marginTop: '4px',
                            fontSize: '0.73rem',
                            ...DIM,
                            display: showForecast ? 'block' : '-webkit-box',
                            WebkitLineClamp: showForecast ? 'unset' : 2,
                            WebkitBoxOrient: 'vertical',
                            overflow: 'hidden'
                          },
                          children: '展望：' + weather.outlook
                        })
                      : null,
                    weather.outlook
                      ? jsx('button', {
                          type: 'button',
                          onClick: () => setShowForecast(v => !v),
                          style: { marginTop: '3px', padding: 0, border: 'none', background: 'none', color: 'var(--ui-accent)', fontSize: '0.72rem', fontFamily: 'inherit', cursor: 'pointer' },
                          children: showForecast ? '收起' : '更多'
                        })
                      : null
                  ] })
                : null,
              weatherLoading && !weather
                ? jsx('div', { style: { fontSize: '0.76rem', ...DIM }, children: '載入天氣資料…' })
                : null,
              weatherError && !weather
                ? jsx('div', { style: { fontSize: '0.74rem', color: 'var(--ui-orange)' }, children: '天氣資料暫時攞唔到：' + (weatherError.message || String(weatherError)) })
                : null,
              jsx('div', { style: { marginTop: '6px', fontSize: '0.64rem', ...FAINT }, children: '香港天文台現時天氣報告（data.weather.gov.hk）' })
            ]
          })
        ]
      }),

      // 今日日月出落
      jsxs('section', {
        children: [
          jsx('div', { style: SECTION_TITLE, children: '今日日月出落' }),
          jsx('div', { style: SECTION_SUB, children: '太陽同月亮今日喺香港升起同落下嘅時間，圖中位置係而家喺天上面行到邊（天文計算，約數）。' }),
          jsxs('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0,1fr))', gap: '8px' }, children: [
            jsx(SunCard, { sky }),
            jsx(MoonCard, { sky })
          ] })
        ]
      }),

      // three-day forecast
      jsx(ForecastStrip, { weather }),

      // 今晚星圖
      jsxs('section', {
        children: [
          jsxs('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }, children: [
            jsx('div', { style: SECTION_TITLE, children: '今晚星圖' }),
            jsx('button', {
              type: 'button',
              onClick: () => {
                chartTouched.current = true
                setChartOpen(o => !o)
              },
              style: { ...SMALL_BTN, borderRadius: '999px', padding: '4px 10px' },
              children: chartOpen ? '收起星圖 ↑' : '展開星圖 ↓'
            })
          ] }),
          jsx('div', { style: SECTION_SUB, children:
            '今晚 ' + fmtHourLabel(chartMs) + ' 香港上空預計會見到嘅星空（天文計算，約數）：圓心係天頂，圓邊係地平線，面向南面抬頭望，左邊係東、右邊係西。今晚觀星判決：' +
            verdict.label + (tonightText ? '（' + tonightText.replace(/[。.\s]+$/, '') + '）' : '') + '。'
          }),
          !chartOpen && verdict.level <= 1
            ? jsx('div', { style: { fontSize: '0.68rem', lineHeight: 1.5, color: verdictColor(verdict.level), marginBottom: '2px' }, children: '今晚觀星條件麻麻，星圖已自動收起；想睇都可以撳「展開星圖」。' })
            : null,
          chartOpen
            ? jsxs('div', { style: { display: 'flex', flexDirection: 'column', gap: '7px' }, children: [
                jsxs('div', { style: { ...CARD, padding: '9px 10px' }, children: [
                  jsxs('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '5px' }, children: [
                    jsx('span', { style: { fontSize: '0.68rem', color: 'var(--ui-text-secondary)' }, children: '時間（逐個鐘）' }),
                    jsx('span', { style: { fontSize: '0.88rem', fontWeight: 700 }, children: fmtHourLabel(chartMs) })
                  ] }),
                  jsx('input', {
                    type: 'range',
                    min: 0,
                    max: 14,
                    step: 1,
                    value: sliderIdx,
                    onChange: e => setSliderIdx(Number(e.target.value)),
                    className: 'hks-slider',
                    'aria-label': '星圖時間',
                    style: { '--pct': Math.round((sliderIdx / 14) * 100) + '%' }
                  }),
                  jsxs('div', { style: { display: 'flex', justifyContent: 'space-between', marginTop: '5px', fontSize: '0.62rem', ...FAINT }, children: [
                    jsx('span', { children: '17:00 起 · 日落 ' + fmtTime(sky.sun.set) }),
                    jsx('span', { children: '日出 ' + fmtTime(sky.sun.rise) + ' · 07:00 止' })
                  ] }),
                  jsxs('div', { style: { marginTop: '6px', fontSize: '0.69rem', lineHeight: 1.55, ...DIM }, children: [
                    jsx('div', { children: explainBase }),
                    hl.length
                      ? jsxs('div', { style: { marginTop: '3px' }, children: [
                          jsx('span', { children: '呢個時間有得認嘅亮星同天體：' }),
                          ...hl.map((name, i) => jsxs('span', { key: name, style: { whiteSpace: 'nowrap' }, children: [name, i < hl.length - 1 ? '、' : '。'] }))
                        ] })
                      : null
                  ] })
                ] }),
                jsxs('div', { style: { ...CARD, padding: '8px 8px 6px' }, children: [
                  jsx(SkyChart, { sky: chartSky }),
                  jsxs('div', {
                    style: { display: 'flex', flexWrap: 'wrap', gap: '4px 10px', padding: '4px 4px 2px', fontSize: '0.7rem', ...DIM },
                    children: [
                      jsxs('span', { children: [jsx(Dot, { color: 'var(--ui-text-primary)' }), '恆星（點愈大愈光）'] }),
                      jsxs('span', { children: [jsx(Dot, { color: 'var(--ui-yellow)' }), '行星'] }),
                      jsxs('span', { children: [jsx(Dot, { color: 'var(--ui-yellow)', ring: true }), '月亮（光度 ' + moonPct + '%' + (chartSky.moon.alt <= 0 ? '，地平線下' : '') + '）'] }),
                      activeShower
                        ? jsxs('span', { children: [jsx(Dot, { color: 'var(--ui-red)' }), activeShower.zh + '輻射點' + (activeShower.alt <= 0 ? '（地平線下）' : '')] })
                        : null
                    ]
                  })
                ] }),
                meteorText
                  ? jsx('div', { style: { fontSize: '0.77rem', lineHeight: 1.6, ...DIM }, children: meteorText })
                  : null
              ] })
            : null
        ]
      }),

      // 天文現象 with related photos
      jsxs('section', {
        children: [
          jsx('div', { style: SECTION_TITLE, children: '天文現象' }),
          jsx('div', { style: SECTION_SUB, children: '每張卡頂部係該天文現象嘅相關相片（即時向 Wikipedia／Wikimedia 攞圖，攞唔到就用預設相）；今晚處於活躍期內嘅事件會標示「活躍中」。' }),
          jsx('div', { style: { display: 'flex', flexDirection: 'column', gap: '9px' }, children: events.map(ev => jsx(EventCard, { ev, key: ev.key })) }),
          jsx('div', {
            style: { marginTop: '7px', fontSize: '0.68rem', lineHeight: 1.55, ...FAINT },
            children:
              '今晚 21:00 前後肉眼可見行星：' +
              (sky.nightPlanets.length
                ? sky.nightPlanets.map(p => p.zh + '（' + p.dir + ' ' + Math.round(p.alt) + '°）').join('、')
                : '冇') +
              '。相片版權屬原作者，點擊相片可開啟來源頁面。'
          })
        ]
      }),

      // footnote
      jsx('div', {
        style: { fontSize: '0.66rem', lineHeight: 1.5, ...FAINT },
        children:
          '星星位置來自 Hipparcos 星表 (J2000)，行星同月亮用低精度天文算法計算，誤差約半度以內；光污染嚴重嘅市區，實際見到的星會比圖中少。天氣資料來自香港天文台開放數據。'
      })
    ]
  })
}

export default {
  id: ID,
  name: 'HK Weather & Sky',
  description: '香港天氣與天文奇觀：HKO 即時天氣＋即時天氣相片、日月出落、逐小時星圖、流星雨同月相相片卡。',
  register(ctx) {
    openUrl = url => {
      try {
        if (ctx.os && ctx.os.openExternal) ctx.os.openExternal(url)
      } catch {
        // ignore
      }
    }
    ctx.register({
      id: 'hk-sky-pane',
      area: 'panes',
      title: '天文天氣',
      order: 15,
      data: {
        placement: 'right',
        width: '340px',
        uncloseable: true
      },
      render: () => jsx(SkyPane, {})
    })
  }
}

// ── embedded star catalog (generated from D3-Celestial Hipparcos data) ──
const CATALOG = {"stars":[[101.29,-16.72,-1.44],[95.99,-52.7,-0.62],[213.92,19.18,-0.05],[219.9,-60.83,-0.01],[279.23,38.78,0.03],[79.17,46.0,0.08],[78.63,-8.2,0.18],[114.83,5.22,0.4],[24.43,-57.24,0.45],[88.79,7.41,0.45],[210.96,-60.37,0.61],[297.7,8.87,0.76],[186.65,-63.1,0.77],[68.98,16.51,0.87],[201.3,-11.16,0.98],[247.35,-26.43,1.06],[116.33,28.03,1.16],[344.41,-29.62,1.17],[191.93,-59.69,1.25],[310.36,45.28,1.25],[219.9,-60.84,1.35],[152.09,11.97,1.36],[104.66,-28.97,1.5],[113.65,31.89,1.58],[187.79,-57.11,1.59],[263.4,-37.1,1.62],[81.28,6.35,1.64],[81.57,28.61,1.65],[138.3,-69.72,1.67],[84.05,-1.2,1.69],[332.06,-46.96,1.73],[85.19,-1.94,1.74],[122.38,-47.34,1.75],[193.51,55.96,1.76],[51.08,49.86,1.79],[276.04,-34.38,1.79],[165.93,61.75,1.81],[107.1,-26.39,1.83],[206.89,49.31,1.85],[125.63,-59.51,1.86],[264.33,-43.0,1.86],[89.88,44.95,1.9],[252.17,-69.03,1.91],[99.43,16.4,1.93],[131.18,-54.71,1.93],[306.41,-56.74,1.94],[37.95,89.26,1.97],[95.67,-17.96,1.98],[141.9,-8.66,1.99],[31.79,23.46,2.01],[154.99,19.84,2.01],[10.9,-17.99,2.04],[283.82,-26.3,2.05],[211.67,-36.37,2.06],[2.1,29.09,2.07],[17.43,35.62,2.07],[86.94,-9.67,2.07],[222.68,74.16,2.07],[340.67,-46.88,2.07],[263.73,12.56,2.08],[47.04,40.96,2.09],[30.97,42.33,2.1],[177.26,14.57,2.14],[14.18,60.72,2.15],[190.38,-48.96,2.2],[120.9,-40.0,2.21],[139.27,-59.28,2.21],[233.67,26.71,2.22],[137.0,-43.43,2.23],[200.98,54.93,2.23],[305.56,40.26,2.23],[10.13,56.54,2.24],[269.15,51.49,2.24],[83.0,-0.3,2.25],[2.29,59.15,2.28],[204.97,-53.47,2.29],[240.08,-22.62,2.29],[252.54,-34.29,2.29],[220.48,-47.39,2.3],[218.88,-42.16,2.33],[165.46,56.38,2.34],[221.25,27.07,2.35],[326.05,9.88,2.38],[265.62,-39.03,2.39],[6.57,-42.31,2.4],[178.46,53.69,2.41],[257.59,-15.72,2.43],[345.94,28.08,2.44],[111.02,-29.3,2.45],[319.64,62.59,2.45],[140.53,-55.01,2.47],[311.55,33.97,2.48],[346.19,15.21,2.49],[45.57,4.09,2.54],[249.29,-10.57,2.54],[208.88,-47.29,2.55],[168.53,20.52,2.56],[241.36,-19.81,2.56],[83.18,-17.82,2.58],[182.09,-50.72,2.58],[183.95,-17.54,2.58],[285.65,-29.88,2.6],[229.25,-9.38,2.61],[236.07,6.43,2.63],[28.66,20.81,2.64],[84.91,-34.07,2.65],[89.93,37.21,2.65],[188.6,-23.4,2.65],[21.45,60.24,2.66],[208.67,18.4,2.68],[224.63,-43.13,2.68],[74.25,33.17,2.69],[161.69,-49.42,2.69],[189.3,-69.14,2.69],[262.69,-37.3,2.7],[109.29,-37.1,2.71],[275.25,-29.83,2.72],[296.56,10.61,2.72],[243.59,-3.69,2.73],[246.0,61.51,2.73],[160.74,-64.39,2.74],[190.42,-1.45,2.74],[83.86,-5.91,2.75],[200.15,-36.71,2.75],[222.72,-16.04,2.75],[265.87,4.57,2.76],[76.96,-5.09,2.78],[247.56,21.49,2.78],[258.66,14.39,2.78],[183.79,-58.75,2.79],[262.61,52.3,2.79],[233.79,-41.17,2.8],[82.06,-20.76,2.81],[250.32,31.6,2.81],[6.44,-77.25,2.82],[248.97,-28.22,2.82],[276.99,-25.42,2.82],[3.31,15.18,2.83],[121.89,-24.3,2.83],[238.79,-63.43,2.83],[58.53,31.88,2.84],[261.32,-55.53,2.84],[262.96,-49.88,2.84],[56.87,24.11,2.85],[195.54,10.96,2.85],[326.76,-16.13,2.85],[29.69,-61.57,2.86],[296.24,45.13,2.86],[95.74,22.51,2.87],[229.73,-68.68,2.87],[334.63,-60.26,2.87],[44.57,-40.3,2.88],[287.44,-21.02,2.88],[111.79,8.29,2.89],[194.01,38.32,2.89],[239.71,-26.11,2.89],[59.46,40.01,2.9],[245.3,-25.59,2.9],[322.89,-5.57,2.9],[46.2,53.51,2.91],[146.78,-65.07,2.92],[340.75,30.22,2.93],[102.48,-50.61,2.94],[187.47,-16.52,2.94],[331.45,-0.32,2.95],[59.51,-13.51,2.97],[84.41,21.14,2.97],[146.46,23.77,2.97],[271.45,-30.42,2.98],[199.73,-23.17,2.99],[266.9,-40.13,2.99],[286.35,13.86,2.99],[32.39,34.99,3],[167.42,44.5,3],[230.18,71.83,3],[252.97,-38.05,3],[328.48,-37.36,3],[55.73,47.79,3.01],[95.08,-30.06,3.02],[105.76,-23.83,3.02],[182.53,-22.62,3.02],[75.49,43.82,3.03],[191.57,-68.11,3.04],[218.02,38.31,3.04],[292.68,27.96,3.05],[305.25,-14.78,3.05],[100.98,25.13,3.06],[155.58,41.5,3.06],[288.14,67.66,3.07],[274.41,-36.76,3.1],[133.85,5.95,3.11],[162.41,-16.19,3.11],[173.95,-63.02,3.11],[309.39,-47.29,3.11],[87.74,-35.77,3.12],[134.8,48.04,3.12],[254.66,-55.99,3.12],[258.76,24.84,3.12],[224.79,-42.1,3.13],[140.26,34.39,3.14],[142.81,-57.03,3.16],[258.76,36.81,3.16],[99.44,-43.2,3.17],[143.21,51.68,3.17],[257.2,65.71,3.17],[281.41,-26.99,3.17],[76.63,41.23,3.18],[220.63,-64.98,3.18],[72.46,6.96,3.19],[76.37,-22.37,3.19],[254.42,9.38,3.19],[267.46,-37.04,3.19],[318.23,30.23,3.21],[354.84,77.63,3.21],[230.34,-40.65,3.22],[244.58,-4.69,3.23],[275.33,-2.9,3.23],[322.17,70.56,3.23],[102.05,-61.94,3.24],[302.83,-0.82,3.24],[112.31,-43.3,3.25],[211.59,-26.68,3.25],[226.02,-25.28,3.25],[284.74,32.69,3.25],[56.81,-74.24,3.26],[9.83,30.86,3.27],[260.5,-25.0,3.27],[343.66,-15.82,3.27],[78.23,-16.21,3.29],[153.43,-70.04,3.29],[231.23,58.97,3.29],[68.5,-55.05,3.3],[158.01,-61.69,3.3],[93.72,22.51,3.31],[261.35,-56.38,3.31],[16.52,-46.72,3.32],[46.29,38.84,3.32],[183.86,57.03,3.32],[258.04,-43.24,3.32],[269.76,-9.77,3.32],[286.74,-27.67,3.32],[63.61,-62.47,3.33],[168.56,15.43,3.33],[117.32,-24.86,3.34],[28.6,63.67,3.35],[81.12,-2.4,3.35],[101.32,12.9,3.35],[127.57,60.72,3.35],[291.37,3.11,3.36],[230.67,-44.69,3.37],[131.69,6.42,3.38],[203.67,-0.6,3.38],[83.78,9.93,3.39],[154.27,-61.33,3.39],[193.9,3.4,3.39],[332.71,58.2,3.39],[67.17,15.87,3.4],[22.09,-43.32,3.41],[60.17,12.49,3.41],[207.38,-41.69,3.41],[228.07,-52.1,3.41],[311.32,61.84,3.41],[340.37,10.83,3.41],[28.27,29.58,3.42],[240.03,-38.4,3.42],[266.61,27.72,3.42],[311.24,-66.2,3.42],[137.74,-58.97,3.43],[154.17,23.42,3.43],[286.56,-4.88,3.43],[154.27,42.91,3.45],[12.28,57.82,3.46],[17.15,-10.18,3.46],[119.19,-52.98,3.46],[228.88,33.31,3.46],[40.83,3.24,3.47],[207.4,-42.47,3.47],[151.83,16.76,3.48],[250.72,38.92,3.48],[26.02,-15.94,3.49],[105.43,-27.93,3.49],[169.62,33.09,3.49],[225.49,40.39,3.49],[276.74,-45.97,3.49],[342.14,-51.32,3.49],[102.46,-32.51,3.5],[110.03,21.98,3.5],[342.42,66.2,3.5],[299.69,19.49,3.51],[342.5,24.6,3.51],[55.81,-9.76,3.52],[145.29,9.89,3.52],[149.22,-54.57,3.52],[282.52,33.36,3.52],[284.43,-21.11,3.52],[332.55,6.2,3.52],[67.15,19.18,3.53],[124.13,9.19,3.53],[173.25,-31.86,3.54],[237.41,-3.43,3.54],[264.4,-15.4,3.54],[64.47,-33.8,3.55],[86.74,-14.82,3.55],[214.85,-46.06,3.55],[275.26,72.73,3.55],[302.18,-66.18,3.55],[4.86,-8.82,3.56],[34.13,-51.51,3.56],[169.84,-14.78,3.56],[253.08,-38.02,3.56],[116.11,24.4,3.57],[135.91,47.16,3.57],[217.96,30.37,3.57],[230.45,-36.26,3.57],[109.52,16.54,3.58],[304.51,-12.54,3.58],[24.5,48.63,3.59],[79.4,-6.84,3.59],[86.12,-22.45,3.59],[177.67,1.76,3.59],[185.34,-60.4,3.59],[21.01,-8.18,3.6],[103.2,33.96,3.6],[130.07,-52.92,3.6],[142.68,-40.47,3.6],[234.26,-28.14,3.6],[262.77,-60.68,3.6],[42.5,27.26,3.61],[51.2,9.03,3.61],[152.65,-12.35,3.61],[195.57,-71.55,3.61],[266.43,-64.72,3.61],[22.87,15.35,3.62],[57.29,24.05,3.62],[116.31,-37.97,3.62],[253.65,-42.36,3.62],[345.48,42.33,3.62],[176.4,-66.73,3.63],[309.39,14.6,3.64],[64.95,15.63,3.65],[142.88,63.06,3.65],[236.55,15.42,3.65],[271.66,-50.09,3.65],[337.21,-0.02,3.65],[231.96,29.11,3.66],[234.66,-29.78,3.66],[211.1,64.38,3.67],[313.7,-58.45,3.67],[72.8,5.61,3.68],[130.9,-33.19,3.68],[296.85,18.53,3.68],[347.36,-21.17,3.68],[9.24,53.9,3.69],[28.99,-51.61,3.69],[75.62,41.08,3.69],[146.31,-62.51,3.69],[176.51,47.78,3.69],[325.02,-16.66,3.69],[49.88,-21.76,3.7],[269.44,29.25,3.7],[349.29,3.28,3.7],[73.56,2.44,3.71],[89.1,-14.17,3.71],[118.05,-40.58,3.71],[237.7,4.48,3.71],[271.84,9.56,3.71],[298.83,6.41,3.71],[53.23,-9.46,3.72],[56.22,24.11,3.72],[89.88,54.28,3.72],[316.23,43.93,3.72],[51.79,9.73,3.73],[221.56,1.89,3.73],[268.38,56.87,3.73],[325.37,-77.39,3.73],[343.15,-7.58,3.73],[27.87,-10.34,3.74],[245.48,19.15,3.74],[318.7,38.05,3.74],[136.04,-47.1,3.75],[266.97,2.71,3.75],[83.41,-62.49,3.76],[87.83,-20.88,3.76],[97.2,-7.03,3.76],[286.17,-21.74,3.76],[292.43,51.73,3.76],[337.82,50.28,3.76],[42.67,55.9,3.77],[56.3,42.58,3.77],[65.73,17.54,3.77],[84.69,-2.6,3.77],[126.43,-66.14,3.77],[130.16,-46.65,3.77],[252.45,-59.04,3.77],[309.91,15.91,3.77],[321.67,-22.41,3.77],[331.75,25.35,3.77],[107.19,-70.5,3.78],[111.43,27.8,3.78],[147.75,59.04,3.78],[163.37,-58.85,3.78],[220.29,13.73,3.78],[311.92,-9.5,3.78],[47.37,44.86,3.79],[163.33,34.21,3.79],[169.55,31.53,3.79],[48.02,-28.99,3.8],[114.71,-26.8,3.8],[233.7,10.54,3.8],[289.28,53.37,3.8],[303.41,46.74,3.8],[68.89,-30.56,3.81],[156.97,-58.74,3.81],[235.69,26.3,3.81],[354.39,46.46,3.81],[30.51,2.76,3.82],[139.71,36.8,3.82],[172.85,69.33,3.82],[247.73,1.98,3.82],[264.87,46.01,3.82],[156.52,-16.84,3.83],[209.57,-42.1,3.83],[221.97,-79.04,3.83],[56.05,-64.81,3.84],[56.08,32.29,3.84],[67.14,15.96,3.84],[133.76,-60.64,3.84],[158.2,9.31,3.84],[159.33,-48.23,3.84],[188.12,-72.13,3.84],[271.89,28.76,3.84],[273.44,-21.06,3.84],[297.04,70.27,3.84],[63.5,-42.29,3.85],[86.82,-51.07,3.85],[95.53,-33.44,3.85],[153.68,-42.12,3.85],[188.37,69.79,3.85],[189.43,-48.54,3.85],[239.11,15.66,3.85],[275.92,21.77,3.85],[278.8,-8.24,3.85],[14.19,38.5,3.86],[69.55,-14.3,3.86],[82.8,-35.47,3.86],[243.86,-63.69,3.86],[248.36,-78.9,3.86],[269.06,37.25,3.86],[335.41,-1.39,3.86],[56.46,24.37,3.87],[131.51,-46.04,3.87],[209.67,-44.8,3.87],[220.77,-5.66,3.87],[239.22,-29.21,3.87],[298.12,1.01,3.87],[2.35,-45.75,3.88],[28.38,19.29,3.88],[148.19,26.01,3.88],[227.98,-48.74,3.88],[347.59,-45.25,3.88],[44.11,-8.9,3.89],[103.53,-24.18,3.89],[138.59,2.31,3.89],[184.98,-0.67,3.89],[299.08,35.08,3.89],[144.96,-1.14,3.9],[170.25,-54.49,3.9],[202.76,-39.41,3.9],[60.79,5.99,3.91],[126.42,-3.91,3.91],[187.01,-50.23,3.91],[226.28,-47.05,3.91],[233.88,-14.79,3.91],[244.94,46.31,3.91],[255.07,30.93,3.92],[290.42,-17.85,3.92],[318.96,5.25,3.92],[6.55,-43.68,3.93],[22.81,-49.07,3.93],[43.56,52.76,3.93],[69.08,-3.35,3.93],[115.46,-72.61,3.93],[167.15,-58.98,3.93],[241.7,-20.67,3.93],[270.16,2.93,3.93],[17.1,-55.25,3.94],[115.31,-9.55,3.94],[115.95,-28.95,3.94],[131.17,18.15,3.94],[314.29,41.17,3.94],[30.86,72.42,3.95],[99.17,-19.26,3.95],[62.17,47.71,3.96],[89.79,-42.82,3.96],[135.16,41.78,3.96],[137.82,-62.32,3.96],[290.66,-44.46,3.96],[290.97,-40.62,3.96],[303.87,47.71,3.96],[350.74,-20.1,3.96],[66.01,-34.02,3.97],[87.87,39.15,3.97],[109.21,-67.96,3.97],[130.03,-35.31,3.97],[182.91,-52.37,3.97],[237.74,-33.63,3.97],[300.15,-72.91,3.97],[337.32,-43.5,3.97],[341.63,23.57,3.97],[59.74,35.79,3.98],[323.5,45.59,3.98],[30.0,-21.08,3.99],[93.71,-6.27,3.99],[156.1,-74.03,3.99],[201.31,54.99,3.99],[349.36,-58.24,3.99],[135.61,-66.4,4],[170.98,10.53,4],[243.0,-19.46,4],[25.92,50.69,4.01],[71.38,-3.25,4.01],[106.03,20.57,4.01],[108.7,-26.77,4.01],[220.49,-37.79,4.01],[240.47,58.57,4.01],[244.96,-50.16,4.01],[280.76,-71.43,4.01],[307.35,30.37,4.01],[132.63,-27.71,4.02],[182.1,-24.73,4.02],[284.91,15.07,4.02],[285.42,-5.74,4.02],[34.33,33.85,4.03],[75.85,60.44,4.03],[131.67,28.76,4.03],[193.65,-57.18,4.03],[271.36,2.5,4.03],[308.3,11.3,4.03],[359.83,6.86,4.03],[62.97,-6.84,4.04],[176.46,6.53,4.04],[216.3,51.85,4.04],[338.84,-0.12,4.04],[47.27,49.61,4.05],[124.63,-76.92,4.05],[131.1,-42.65,4.05],[170.28,6.03,4.05],[207.37,15.8,4.05],[215.14,-37.89,4.05],[219.47,-49.43,4.05],[342.4,-13.59,4.05],[74.09,13.51,4.06],[113.98,26.9,4.06],[171.22,-17.68,4.06],[184.39,-67.96,4.06],[184.61,-64.0,4.06],[220.91,-35.17,4.06],[254.9,-53.16,4.06],[214.0,-6.0,4.07],[227.21,-45.28,4.07],[229.38,-58.8,4.07],[337.29,58.42,4.07],[11.83,24.27,4.08],[35.44,-68.66,4.08],[39.87,0.33,4.08],[45.6,-23.62,4.08],[103.55,-12.04,4.08],[143.61,-59.23,4.08],[164.94,-18.3,4.08],[283.83,43.95,4.08],[316.49,-17.23,4.08],[320.52,19.8,4.08],[84.23,9.29,4.09],[237.18,18.14,4.09],[24.2,41.41,4.1],[41.05,49.23,4.1],[117.31,-46.37,4.1],[277.21,-49.07,4.1],[287.51,-39.34,4.1],[40.17,-39.86,4.11],[105.94,-15.63,4.11],[129.41,-42.99,4.11],[147.87,-14.85,4.11],[158.87,-78.61,4.11],[176.63,-61.18,4.11],[234.18,-66.32,4.11],[287.37,-37.9,4.11],[345.22,-52.75,4.11],[39.9,-68.27,4.12],[63.72,48.41,4.12],[90.6,9.65,4.12],[181.3,8.73,4.12],[298.82,-41.87,4.12],[312.96,-26.92,4.12],[337.44,-43.75,4.12],[80.99,-7.81,4.13],[97.24,20.21,4.13],[238.46,-16.73,4.13],[311.52,-25.27,4.13],[341.51,-81.38,4.13],[354.99,5.63,4.13],[52.72,12.94,4.14],[56.58,23.95,4.14],[129.41,5.7,4.14],[181.72,-64.61,4.14],[233.23,31.36,4.14],[239.4,26.88,4.14],[326.16,25.64,4.14],[333.99,37.75,4.14],[107.97,-0.49,4.15],[260.92,37.15,4.15],[355.1,44.33,4.15],[91.03,23.26,4.16],[112.28,31.78,4.16],[241.09,-11.37,4.16],[261.59,-24.18,4.16],[8.25,62.93,4.17],[57.36,-36.2,4.17],[334.21,-7.78,4.17],[213.22,-10.27,4.18],[214.1,46.09,4.18],[249.09,-35.26,4.18],[333.76,57.04,4.18],[340.16,-27.04,4.18],[207.36,-34.45,4.19],[281.42,20.55,4.19],[82.7,5.95,4.2],[119.21,-22.88,4.2],[156.97,36.71,4.2],[248.53,42.44,4.2],[341.67,12.17,4.2],[343.99,-32.54,4.2],[52.27,59.94,4.21],[66.34,22.29,4.21],[251.49,82.04,4.21],[307.4,62.99,4.21],[321.61,-65.37,4.21],[42.65,38.32,4.22],[56.71,-23.25,4.22],[118.33,-48.1,4.22],[241.65,-36.8,4.22],[246.76,-18.46,4.22],[275.19,71.34,4.22],[281.79,-4.75,4.22],[283.05,-62.19,4.22],[283.63,36.9,4.22],[311.42,30.72,4.22],[319.35,39.39,4.22],[348.58,-6.05,4.22],[5.02,-64.87,4.23],[115.83,28.88,4.23],[197.97,27.88,4.23],[206.42,-33.04,4.23],[210.41,1.54,4.23],[242.19,44.93,4.23],[250.77,-77.52,4.23],[286.6,-37.06,4.23],[325.88,58.78,4.23],[326.7,49.31,4.23],[17.19,86.26,4.24],[36.75,-47.7,4.24],[41.03,-13.86,4.24],[184.59,-79.31,4.24],[188.44,41.36,4.24],[247.85,-34.7,4.24],[265.35,-12.88,4.24],[348.97,-9.09,4.24],[18.94,-68.88,4.25],[61.65,50.35,4.25],[68.91,10.16,4.25],[69.17,41.26,4.25],[77.29,-8.75,4.25],[125.71,43.19,4.25],[193.36,-40.18,4.25],[216.88,75.7,4.25],[326.36,61.12,4.25],[17.38,47.24,4.26],[26.35,9.16,4.26],[49.98,-43.07,4.26],[53.45,-21.63,4.26],[64.01,-51.49,4.26],[73.51,66.34,4.26],[134.62,11.86,4.26],[264.14,-38.64,4.26],[270.38,21.6,4.26],[330.95,64.63,4.26],[15.74,7.89,4.27],[41.24,10.11,4.27],[63.88,8.89,4.27],[69.54,12.51,4.27],[70.56,22.96,4.27],[196.73,-49.91,4.27],[229.63,-47.88,4.27],[290.8,-44.8,4.27],[311.66,16.12,4.27],[351.99,6.38,4.27],[66.58,22.81,4.28],[144.27,81.33,4.28],[156.79,-31.07,4.28],[261.84,-29.87,4.28],[303.35,56.57,4.28],[320.56,-16.83,4.28],[332.5,33.18,4.28],[346.72,-43.52,4.28],[54.22,0.4,4.29],[79.89,-13.18,4.29],[159.83,-55.6,4.29],[178.23,-33.91,4.29],[236.01,77.79,4.29],[247.78,-16.61,4.29],[331.61,-13.87,4.29],[337.88,-32.35,4.29],[354.53,43.27,4.29],[14.65,-29.36,4.3],[37.04,8.46,4.3],[56.3,24.47,4.3],[57.15,-37.62,4.3],[66.37,17.93,4.3],[89.98,45.94,4.3],[130.81,3.4,4.3],[163.9,24.75,4.3],[174.24,-0.82,4.3],[177.42,-63.79,4.3],[188.02,-16.2,4.3],[215.08,-56.39,4.3],[304.41,-12.51,4.3],[130.15,-59.76,4.31],[216.73,-83.67,4.31],[231.12,37.38,4.31],[241.85,-20.87,4.31],[309.58,-1.11,4.31],[54.12,48.19,4.32],[70.11,-19.67,4.32],[83.05,18.59,4.32],[93.84,29.5,4.32],[131.59,-13.55,4.32],[142.93,22.97,4.32],[180.76,-63.31,4.32],[197.5,17.53,4.32],[207.96,-32.99,4.32],[222.91,-43.58,4.32],[260.21,-12.85,4.32],[112.04,8.93,4.33],[193.28,-48.94,4.33],[216.55,-45.38,4.33],[258.84,-26.6,4.33],[272.15,-63.67,4.33],[274.97,36.06,4.33],[9.22,33.72,4.34],[9.64,29.31,4.34],[17.78,55.15,4.34],[86.19,-65.74,4.34],[97.96,-23.42,4.34],[125.16,-77.48,4.34],[139.05,-57.54,4.34],[144.21,-49.35,4.34],[210.43,-45.6,4.34],[234.51,-42.57,4.34],[261.63,4.14,4.34],[281.19,37.61,4.34],[281.76,18.18,4.34],[326.13,17.35,4.34],[337.38,47.71,4.34],[47.91,19.73,4.35],[72.65,8.9,4.35],[98.74,-52.98,4.35],[104.32,58.42,4.35],[121.98,-68.62,4.35],[132.11,5.84,4.35],[186.73,28.27,4.35],[229.46,-30.15,4.35],[263.05,86.59,4.35],[275.81,-61.49,4.35],[289.09,38.13,4.35],[326.24,-33.03,4.35],[7.89,-62.96,4.36],[10.84,-57.46,4.36],[33.25,8.85,4.36],[52.64,48.0,4.36],[61.17,22.08,4.36],[73.22,-5.45,4.36],[78.31,-12.94,4.36],[89.38,-35.28,4.36],[104.03,-17.05,4.36],[122.15,-2.98,4.36],[211.51,-41.18,4.36],[294.18,-1.29,4.36],[0.49,-6.01,4.37],[94.14,-35.14,4.37],[109.68,-24.95,4.37],[165.04,-42.23,4.37],[272.19,20.81,4.37],[299.93,-35.28,4.37],[197.49,-5.54,4.38],[302.22,77.71,4.38],[351.51,-20.64,4.38],[353.24,-37.82,4.38],[28.41,-46.3,4.39],[57.38,65.53,4.39],[83.71,9.49,4.39],[88.6,20.28,4.39],[95.94,4.59,4.39],[120.57,2.33,4.39],[151.98,10.0,4.39],[225.73,2.09,4.39],[253.5,10.17,4.39],[260.25,-21.11,4.39],[295.02,18.01,4.39],[295.26,17.48,4.39],[319.97,-53.45,4.39],[14.3,23.42,4.4],[117.02,-25.94,4.4],[122.26,-19.25,4.4],[284.24,-67.23,4.4],[329.48,-54.99,4.4],[102.46,-53.62,4.41],[107.78,30.25,4.41],[215.76,-39.51,4.41],[262.68,26.11,4.41],[269.63,30.19,4.41],[319.48,34.9,4.41],[346.97,75.39,4.41],[349.48,-9.18,4.41],[349.71,-32.53,4.41],[91.89,14.77,4.42],[99.47,-18.24,4.42],[108.38,-44.64,4.42],[108.56,-26.35,4.42],[123.51,-40.35,4.42],[165.58,20.18,4.42],[222.57,-27.96,4.42],[236.61,7.35,4.42],[270.44,1.31,4.42],[335.89,52.23,4.42],[351.34,23.4,4.42],[56.54,-12.1,4.43],[63.82,-7.65,4.43],[74.32,53.75,4.43],[288.44,39.15,4.43],[300.66,-27.71,4.43],[305.97,32.19,4.43],[310.86,15.07,4.43],[311.93,-5.03,4.43],[3.66,-18.93,4.44],[12.17,7.59,4.44],[64.12,-59.3,4.44],[70.14,-41.86,4.44],[94.91,59.01,4.44],[113.51,-22.3,4.44],[122.84,-39.62,4.44],[124.64,-36.66,4.44],[218.15,-50.46,4.44],[292.18,24.66,4.44],[25.36,5.49,4.45],[42.27,-32.41,4.45],[78.07,-11.87,4.45],[92.98,14.21,4.45],[129.69,3.34,4.45],[135.02,-41.25,4.45],[158.9,-57.56,4.45],[161.45,-80.54,4.45],[169.17,-3.65,4.45],[248.03,-21.47,4.45],[288.89,73.36,4.45],[293.52,7.38,4.45],[37.27,67.4,4.46],[58.57,-2.95,4.46],[78.32,2.86,4.46],[137.22,51.6,4.46],[167.91,-22.83,4.46],[182.02,-50.66,4.46],[246.8,-47.55,4.46],[343.13,-32.88,4.46],[41.28,-18.57,4.47],[50.08,29.05,4.47],[74.64,1.71,4.47],[97.04,-32.58,4.47],[98.23,7.33,4.47],[119.56,-49.24,4.47],[136.29,-72.6,4.47],[141.16,26.18,4.47],[143.71,52.05,4.47],[177.79,-45.17,4.47],[218.67,29.75,4.47],[224.3,-4.35,4.47],[318.62,10.01,4.47],[331.53,-39.54,4.47],[11.18,48.28,4.48],[60.22,-62.16,4.48],[66.59,15.62,4.48],[101.97,2.41,4.48],[151.98,-0.37,4.48],[230.84,-59.32,4.48],[246.03,-20.04,4.48],[345.97,3.82,4.48],[346.67,-23.74,4.48],[30.49,70.91,4.49],[68.38,-29.77,4.49],[101.0,13.23,4.49],[108.14,-46.76,4.49],[118.16,-38.86,4.49],[151.86,35.24,4.49],[220.18,16.42,4.49],[294.11,50.22,4.49],[316.78,-25.01,4.49],[326.04,28.74,4.49],[355.51,1.78,4.49],[355.68,-14.54,4.49],[359.98,-65.58,4.49],[84.8,4.12,4.5],[87.46,-56.17,4.5],[131.68,-56.77,4.5],[155.23,-56.04,4.5],[177.0,20.22,4.5],[206.82,17.46,4.5],[303.94,27.81,4.5],[317.4,-11.37,4.5],[322.18,-21.81,4.5],[332.1,-32.99,4.5],[333.47,39.71,4.5],[340.13,44.28,4.5],[4.58,36.79,4.51],[17.92,30.09,4.51],[87.29,39.18,4.51],[142.31,-35.95,4.51],[144.84,-61.33,4.51],[235.39,19.67,4.51],[300.7,67.87,4.51],[311.01,-51.92,4.51],[324.27,-19.47,4.51],[336.83,-64.97,4.51],[358.6,57.5,4.51],[41.98,29.25,4.52],[200.66,-60.99,4.52],[201.0,-64.54,4.52],[214.78,-13.37,4.52],[226.11,26.95,4.52],[272.81,-45.95,4.52],[290.43,-15.96,4.52],[311.34,57.58,4.52],[322.49,23.64,4.52],[337.62,43.12,4.52],[7.89,-62.97,4.53],[12.45,41.08,4.53],[90.01,-3.07,4.53],[114.34,-34.97,4.53],[213.37,51.79,4.53],[261.66,-5.09,4.53],[266.89,-27.83,4.53],[311.85,36.49,4.53],[348.14,49.41,4.53],[79.54,33.37,4.54],[98.76,-22.96,4.54],[143.0,-1.18,4.54],[143.56,36.4,4.54],[143.62,69.83,4.54],[222.85,19.1,4.54],[228.06,-19.79,4.54],[230.79,-36.86,4.54],[299.24,-27.17,4.54],[346.75,9.41,4.54],[352.29,12.76,4.54],[0.94,-17.34,4.55],[52.48,58.88,4.55],[76.1,-35.48,4.55],[105.02,76.98,4.55],[112.45,12.01,4.55],[148.03,54.06,4.55],[233.97,-44.96,4.55],[245.16,-24.17,4.55],[272.02,-28.46,4.55],[325.48,71.31,4.55],[335.26,46.54,4.55],[336.13,49.48,4.55],[42.88,35.06,4.56],[59.69,-61.4,4.56],[88.33,27.61,4.56],[136.63,38.45,4.56],[168.8,23.1,4.56],[216.53,-45.22,4.56],[263.92,-46.51,4.56],[313.03,27.1,4.56],[316.65,47.65,4.56],[54.27,-40.27,4.57],[246.35,14.03,4.57],[246.4,-23.45,4.57],[265.48,72.15,4.57],[283.69,22.65,4.57],[287.09,-40.5,4.57],[298.37,24.08,4.57],[83.85,-4.84,4.58],[147.92,-46.55,4.58],[160.88,-60.57,4.58],[198.07,-59.92,4.58],[207.86,64.72,4.58],[243.08,-27.93,4.58],[264.46,-8.12,4.58],[350.16,23.74,4.58],[10.33,-46.09,4.59],[55.71,-37.31,4.59],[57.59,71.33,4.59],[81.71,3.1,4.59],[130.05,64.33,4.59],[142.29,-2.77,4.59],[154.9,-55.03,4.59],[168.15,-60.32,4.59],[237.4,26.07,4.59],[238.4,-25.33,4.59],[281.09,39.61,4.59],[294.18,-24.88,4.59],[357.23,-28.13,4.59],[64.56,50.3,4.6],[151.28,-13.06,4.6],[164.18,-37.14,4.6],[221.31,16.96,4.6],[231.33,-38.73,4.6],[238.17,42.45,4.6],[290.17,65.71,4.6],[1.33,-5.71,4.61],[4.27,38.68,4.61],[28.39,3.19,4.61],[47.82,39.61,4.61],[111.68,49.21,4.61],[119.97,-18.4,4.61],[233.54,-10.06,4.61],[308.48,35.25,4.61],[14.17,59.18,4.62],[59.98,-24.02,4.62],[75.77,21.59,4.62],[82.98,-7.3,4.62],[137.01,-25.86,4.62],[166.25,7.34,4.62],[166.64,-62.42,4.62],[173.69,-54.26,4.62],[191.59,-56.49,4.62],[193.66,-59.15,4.62],[246.95,-8.37,4.62],[270.12,-3.69,4.62],[278.38,-42.31,4.62],[284.05,4.2,4.62],[44.8,21.34,4.63],[115.88,-28.41,4.63],[118.27,-49.61,4.63],[130.92,-7.23,4.63],[138.94,-37.41,4.63],[189.97,-39.99,4.63],[205.18,54.68,4.63],[224.4,65.93,4.63],[237.74,-25.75,4.63],[240.88,-57.78,4.63],[277.84,-62.28,4.63],[282.8,59.39,4.63],[359.44,25.14,4.63],[58.43,-24.61,4.64],[73.72,10.15,4.64],[90.98,20.14,4.64],[206.66,-51.43,4.64],[234.84,36.64,4.64],[235.3,-44.66,4.64],[252.46,-10.78,4.64],[259.42,37.29,4.64],[271.83,8.73,4.64],[291.63,0.34,4.64],[308.83,14.67,4.64],[339.34,51.55,4.64],[346.05,50.05,4.64],[40.86,27.71,4.65],[68.46,14.84,4.65],[76.14,15.4,4.65],[88.53,-63.09,4.65],[109.58,-36.73,4.65],[112.68,-30.96,4.65],[113.85,-28.37,4.65],[156.85,-57.64,4.65],[180.22,6.61,4.65],[240.8,-49.23,4.65],[17.86,21.03,4.66],[27.4,-10.69,4.66],[100.24,9.9,4.66],[103.91,-20.14,4.66],[109.15,-27.88,4.66],[130.82,21.47,4.66],[136.41,-70.54,4.66],[163.49,43.19,4.66],[189.81,-8.0,4.66],[190.65,-48.81,4.66],[234.94,-34.41,4.66],[271.26,-29.58,4.66],[274.51,-27.04,4.66],[275.91,-8.93,4.66],[300.28,27.75,4.66],[18.44,24.58,4.67],[52.34,49.51,4.67],[63.72,40.48,4.67],[69.82,15.92,4.67],[91.54,-14.94,4.67],[123.05,17.65,4.67],[137.73,63.51,4.67],[270.01,16.75,4.67],[277.3,-14.57,4.67],[281.08,39.67,4.67],[293.09,69.66,4.67],[315.32,-32.26,4.67],[23.48,59.23,4.68],[28.73,-67.65,4.68],[31.12,-29.3,4.68],[44.69,39.66,4.68],[134.08,-52.72,4.68],[144.61,4.65,4.68],[150.05,8.04,4.68],[159.68,31.98,4.68],[202.99,-6.26,4.68],[203.61,49.02,4.68],[245.09,-78.7,4.68],[294.84,30.15,4.68],[324.44,-7.85,4.68],[340.9,-18.83,4.68],[66.65,14.71,4.69],[79.79,40.1,4.69],[114.58,-25.36,4.69],[117.08,-47.08,4.69],[120.31,-1.39,4.69],[159.69,-59.18,4.69],[191.41,-60.98,4.69],[325.52,51.19,4.69],[330.84,-56.79,4.69],[353.77,-42.62,4.69],[80.11,-21.24,4.7],[174.17,-9.8,4.7],[175.05,-34.74,4.7],[253.5,-42.36,4.7],[280.57,-9.05,4.7],[298.96,-26.3,4.7],[317.59,10.13,4.7],[343.6,84.35,4.7],[353.32,-20.91,4.7],[44.93,8.91,4.71],[52.34,-62.94,4.71],[73.13,14.25,4.71],[76.38,-57.47,4.71],[82.43,-1.09,4.71],[83.18,32.19,4.71],[140.37,-25.97,4.71],[140.8,-28.83,4.71],[176.19,-18.35,4.71],[196.57,-48.46,4.71],[209.41,-63.69,4.71],[298.56,8.46,4.71],[319.48,-32.17,4.71],[347.48,-22.46,4.71],[21.48,68.13,4.72],[80.44,-0.38,4.72],[87.76,37.31,4.72],[92.57,-54.97,4.72],[122.82,-12.93,4.72],[141.83,-22.34,4.72],[156.48,33.8,4.72],[157.58,-71.99,4.72],[158.31,40.43,4.72],[181.08,-63.17,4.72],[185.18,17.79,4.72],[199.39,40.57,4.72],[240.7,46.04,4.72],[259.15,-0.45,4.72],[325.66,-18.87,4.72],[36.41,50.28,4.73],[103.66,13.18,4.73],[122.86,-42.99,4.73],[165.46,-2.48,4.73],[241.62,-45.17,4.73],[242.24,36.49,4.73],[313.16,-8.98,4.73],[7.94,54.52,4.74],[19.87,27.26,4.74],[38.02,-15.24,4.74],[39.95,-42.89,4.74],[50.0,65.65,4.74],[52.65,-5.08,4.74],[122.25,-61.3,4.74],[130.3,-47.32,4.74],[135.64,67.63,4.74],[199.6,-18.31,4.74],[212.48,-53.44,4.74],[237.82,20.98,4.74],[269.95,-23.82,4.74],[285.78,-42.1,4.74],[292.94,34.45,4.74],[314.96,47.52,4.74],[330.83,-2.16,4.74],[354.46,-45.49,4.74],[108.66,-48.27,4.75],[177.06,-66.81,4.75],[208.3,-31.93,4.75],[214.04,51.37,4.75],[235.49,-19.68,4.75],[235.67,-34.71,4.75],[308.9,-60.58,4.75],[349.66,68.11,4.75],[7.85,-48.8,4.76],[42.62,-75.07,4.76],[42.76,-21.0,4.76],[88.11,1.86,4.76],[94.71,69.32,4.76],[119.42,-30.33,4.76],[145.32,-23.59,4.76],[160.56,-64.47,4.76],[169.78,38.19,4.76],[186.01,51.56,4.76],[194.73,17.41,4.76],[201.86,-15.97,4.76],[207.95,34.44,4.76],[215.65,-58.46,4.76],[260.5,-67.77,4.76],[265.1,-49.42,4.76],[289.05,21.39,4.76],[324.48,62.08,4.76],[346.78,25.47,4.76],[11.05,-10.61,4.77],[46.38,56.71,4.77],[84.72,-7.21,4.77],[101.83,8.04,4.77],[139.94,-11.97,4.77],[172.58,-3.0,4.77],[193.59,-9.54,4.77],[264.24,68.76,4.77],[270.77,-8.18,4.77],[278.14,57.05,4.77],[300.89,-37.94,4.77],[304.45,38.03,4.77],[305.17,-12.76,4.77],[307.22,-17.81,4.77],[341.87,83.15,4.77],[0.4,-77.07,4.78],[13.25,-1.14,4.78],[32.12,37.86,4.78],[56.51,63.34,4.78],[67.64,16.19,4.78],[74.98,-12.54,4.78],[83.76,-6.0,4.78],[122.11,51.51,4.78],[123.37,-35.9,4.78],[146.05,-27.77,4.78],[154.93,19.47,4.78],[185.63,25.85,4.78],[199.4,5.47,4.78],[215.18,-45.19,4.78],[215.77,-27.75,4.78],[262.85,-23.96,4.78],[267.55,-40.09,4.78],[281.36,-64.87,4.78],[335.33,28.33,4.78],[336.96,4.7,4.78],[3.65,20.21,4.79],[29.48,23.6,4.79],[73.16,36.7,4.79],[125.63,-48.49,4.79],[140.24,-62.4,4.79],[198.81,-67.89,4.79],[237.81,35.66,4.79],[247.55,-25.12,4.79],[267.29,-31.7,4.79],[270.07,4.37,4.79],[303.82,25.59,4.79],[332.45,72.34,4.79],[333.9,-41.35,4.79],[10.52,50.51,4.8],[13.27,61.12,4.8],[48.96,-8.82,4.8],[65.39,46.5,4.8],[66.02,17.44,4.8],[75.36,-7.17,4.8],[99.83,42.49,4.8],[137.6,67.13,4.8],[139.05,54.02,4.8],[140.12,-9.56,4.8],[161.03,-63.96,4.8],[188.71,22.63,4.8],[196.79,27.62,4.8],[212.21,77.55,4.8],[214.5,35.51,4.8],[220.86,26.53,4.8],[225.53,25.01,4.8],[244.57,-28.61,4.8],[259.33,33.1,4.8],[303.33,46.82,4.8],[313.31,44.39,4.8],[320.19,-40.81,4.8],[336.32,1.38,4.8],[340.44,29.31,4.8],[77.42,15.6,4.81],[78.44,-67.19,4.81],[79.37,-34.9,4.81],[89.5,25.95,4.81],[120.08,-63.57,4.81],[143.77,39.62,4.81],[171.15,-10.86,4.81],[217.05,-2.23,4.81],[276.34,-20.54,4.81],[309.63,21.2,4.81],[312.23,46.11,4.81],[29.29,-47.39,4.82],[78.36,38.48,4.82],[99.82,-14.15,4.82],[103.39,-20.22,4.82],[113.45,-14.52,4.82],[155.58,-41.65,4.82],[157.66,55.98,4.82],[186.63,-51.45,4.82],[204.37,36.29,4.82],[212.6,25.09,4.82],[240.57,22.8,4.82],[245.52,1.03,4.82],[252.31,45.98,4.82],[255.26,-4.22,4.82],[276.5,65.56,4.82],[283.6,71.3,4.82],[316.1,-19.86,4.82],[335.38,12.21,4.82],[337.66,-10.68,4.82],[349.44,49.02,4.82],[355.44,-17.82,4.82],[13.75,58.97,4.83],[21.91,45.41,4.83],[39.89,-11.87,4.83],[41.39,-67.62,4.83],[107.21,-39.66,4.83],[109.15,-23.32,4.83],[125.35,-33.05,4.83],[130.61,-53.11,4.83],[195.89,-49.53,4.83],[225.95,47.65,4.83],[228.21,-44.5,4.83],[247.16,41.88,4.83],[256.21,-34.12,4.83],[281.52,26.66,4.83],[284.27,-5.85,4.83],[284.68,-37.11,4.83],[22.55,6.14,4.84],[33.31,44.23,4.84],[34.26,34.22,4.84],[49.84,3.37,4.84],[63.48,9.26,4.84],[85.32,16.53,4.84],[114.86,-38.31,4.84],[128.83,-58.01,4.84],[165.14,3.62,4.84],[176.32,8.26,4.84],[214.94,16.31,4.84],[248.15,11.49,4.84],[250.23,64.59,4.84],[251.32,56.78,4.84],[299.74,-26.2,4.84],[340.87,-41.41,4.84],[341.41,-53.5,4.84],[346.65,59.42,4.84],[47.98,74.39,4.85],[49.68,34.22,4.85],[112.46,-23.02,4.85],[152.23,-51.81,4.85],[198.01,-37.8,4.85],[229.41,-63.61,4.85],[269.2,-44.34,4.85],[275.22,3.38,4.85],[284.62,-52.94,4.85],[6.98,-33.01,4.86],[49.59,-22.51,4.86],[101.56,59.44,4.86],[129.93,-29.56,4.86],[158.77,75.71,4.86],[199.3,-66.78,4.86],[215.84,8.45,4.86],[220.41,8.16,4.86],[245.52,30.89,4.86],[248.52,-44.05,4.86],[249.69,48.93,4.86],[263.07,55.17,4.86],[265.86,-21.68,4.86],[281.08,-35.64,4.86],[283.54,-22.74,4.86],[288.89,-25.26,4.86],[309.4,-61.53,4.86],[331.42,5.06,4.86],[20.59,45.53,4.87],[38.97,5.59,4.87],[48.73,21.04,4.87],[63.6,-10.26,4.87],[108.31,-45.18,4.87],[130.43,-15.94,4.87],[133.88,-27.68,4.87],[148.55,-25.93,4.87],[159.31,-27.41,4.87],[161.71,-64.38,4.87],[296.59,-19.76,4.87],[323.69,38.53,4.87],[36.49,-12.29,4.88],[81.91,21.94,4.88],[87.25,24.57,4.88],[88.28,-33.8,4.88],[109.67,-24.56,4.88],[179.91,-78.22,4.88],[190.47,10.24,4.88],[195.07,30.79,4.88],[254.01,65.13,4.88],[269.45,-41.72,4.88],[280.88,-8.28,4.88],[289.41,-18.95,4.88],[293.8,-48.1,4.88],[356.76,58.65,4.88],[359.67,-3.56,4.88],[359.75,55.75,4.88],[2.82,-15.47,4.89],[72.48,37.49,4.89],[81.19,1.85,4.89],[87.39,12.65,4.89],[114.79,34.58,4.89],[116.53,18.51,4.89],[157.84,-53.72,4.89],[159.39,-13.38,4.89],[176.63,-40.5,4.89],[177.96,-65.21,4.89],[193.32,21.24,4.89],[214.56,-81.01,4.89],[256.34,12.74,4.89],[263.04,55.18,4.89],[296.07,37.35,4.89],[312.49,-33.78,4.89],[339.82,39.05,4.89],[352.51,58.55,4.89],[12.21,50.97,4.9],[21.41,-14.6,4.9],[85.62,1.47,4.9],[104.4,45.09,4.9],[192.67,-34.0,4.9],[198.56,-59.1,4.9],[240.85,-38.6,4.9],[241.36,-19.8,4.9],[247.12,-70.08,4.9],[297.77,22.61,4.9],[312.37,-46.23,4.9],[40.56,40.19,4.91],[67.97,-0.04,4.91],[75.36,-20.05,4.91],[76.86,18.65,4.91],[95.0,-2.94,4.91],[107.56,-4.24,4.91],[107.91,39.32,4.91],[159.65,-16.88,4.91],[190.49,-59.69,4.91],[203.7,37.18,4.91],[225.24,-8.52,4.91],[228.66,-31.52,4.91],[250.39,-17.74,4.91],[256.33,54.47,4.91],[298.91,52.44,4.91],[307.41,-2.89,4.91],[309.18,-2.55,4.91],[338.25,-61.98,4.91],[343.81,8.82,4.91],[29.17,-22.53,4.92],[90.46,-10.6,4.92],[91.25,-16.48,4.92],[96.22,49.29,4.92],[105.97,-49.58,4.92],[112.77,82.41,4.92],[138.9,-38.57,4.92],[166.33,-27.29,4.92],[186.6,27.27,4.92],[203.53,3.66,4.92],[207.43,21.26,4.92],[221.25,-35.19,4.92],[231.05,-10.32,4.92],[271.71,-43.43,4.92],[275.07,21.96,4.92],[277.94,-45.91,4.92],[283.31,50.71,4.92],[311.22,25.27,4.92],[62.71,-41.99,4.93],[64.32,20.58,4.93],[65.1,34.57,4.93],[74.81,37.89,4.93],[113.92,-52.53,4.93],[115.75,58.71,4.93],[119.93,-3.68,4.93],[134.24,-59.23,4.93],[145.56,-23.92,4.93],[173.07,-29.26,4.93],[175.22,-62.09,4.93],[184.09,23.95,4.93],[192.92,27.54,4.93],[195.18,56.37,4.93],[212.71,-16.3,4.93],[222.75,-2.3,4.93],[226.83,24.87,4.93],[243,-10.06,4.93],[294.22,-7.03,4.93],[301.85,-52.88,4.93],[302.36,36.84,4.93],[303.63,36.81,4.93],[311.79,34.37,4.93],[349.21,-7.73,4.93],[356.0,29.36,4.93],[33.09,30.3,4.94],[44.77,35.18,4.94],[104.07,-48.72,4.94],[110.56,-19.02,4.94],[120.88,27.79,4.94],[132.45,-45.31,4.94],[148.72,-19.01,4.94],[156.03,65.57,4.94],[157.76,-73.22,4.94],[197.26,-23.12,4.94],[198.43,40.15,4.94],[247.0,68.77,4.94],[285.0,32.15,4.94],[303.57,15.2,4.94],[307.51,48.95,4.94],[332.54,-32.55,4.94],[10.87,47.02,4.95],[20.02,58.23,4.95],[59.36,63.07,4.95],[85.21,-1.13,4.95],[93.01,16.13,4.95],[171.98,2.86,4.95],[188.68,70.02,4.95],[239.55,-14.28,4.95],[243.37,-54.63,4.95],[244.38,75.76,4.95],[298.97,38.49,4.95],[300.44,-59.38,4.95],[343.01,43.31,4.95],[351.73,1.26,4.95],[356.6,3.49,4.95],[25.15,40.58,4.96],[25.45,42.61,4.96],[38.46,-28.23,4.96],[50.36,43.33,4.96],[67.11,16.36,4.96],[79.82,22.1,4.96],[88.71,55.71,4.96],[207.47,-18.13,4.96],[239.45,54.75,4.96],[240.84,-25.87,4.96],[271.51,22.22,4.96],[272.93,-23.7,4.96],[272.98,31.41,4.96],[351.21,62.28,4.96],[18.8,-45.53,4.97],[29.0,68.69,4.97],[55.59,33.97,4.97],[60.33,-61.08,4.97],[65.09,27.35,4.97],[88.87,-37.12,4.97],[118.37,26.77,4.97],[155.74,-66.9,4.97],[185.09,3.31,4.97],[202.11,13.78,4.97],[217.04,-29.49,4.97],[235.07,-23.82,4.97],[244.25,-50.07,4.97],[255.78,14.09,4.97],[353.49,31.33,4.97],[354.95,-14.22,4.97],[356.51,46.42,4.97],[25.68,-3.69,4.98],[32.36,25.94,4.98],[44.7,-64.07,4.98],[76.67,51.6,4.98],[83.82,-5.39,4.98],[83.85,-5.42,4.98],[115.1,-15.26,4.98],[130.01,-12.48,4.98],[165.19,6.1,4.98],[177.49,-70.23,4.98],[186.75,26.83,4.98],[232.95,40.9,4.98],[240.36,29.85,4.98],[275.98,58.8,4.98],[284.06,4.2,4.98],[290.14,-5.42,4.98],[298.98,58.85,4.98],[1.13,-10.51,4.99],[30.58,54.49,4.99],[52.01,49.06,4.99],[55.56,-31.94,4.99],[59.28,61.11,4.99],[69.72,-12.12,4.99],[80.71,3.54,4.99],[102.69,41.78,4.99],[102.72,-34.37,4.99],[105.73,-4.24,4.99],[111.41,9.28,4.99],[123.33,-15.79,4.99],[136.49,5.09,4.99],[137.77,-44.87,4.99],[142.99,11.3,4.99],[170.71,43.48,4.99],[184.13,33.06,4.99],[205.44,-54.56,4.99],[213.07,2.41,4.99],[230.53,-47.93,4.99],[230.8,30.29,4.99],[239.88,-41.74,4.99],[273.47,64.4,4.99],[291.03,29.62,4.99],[301.08,-32.06,4.99],[332.11,-34.04,4.99],[344.11,49.73,4.99],[349.74,-9.61,4.99],[61.11,59.16,5],[81.11,17.38,5],[91.88,-37.25,5],[93.94,-13.72,5],[104.03,-14.04,5],[109.63,49.46,5],[144.3,6.84,5],[170.8,-36.16,5],[175.88,-62.49,5],[232.85,77.35,5],[242.02,17.05,5],[269.77,-30.25,5],[271.87,43.46,5],[283.78,-22.67,5],[285.36,46.93,5],[288.48,57.71,5],[293.65,19.77,5],[296.61,33.73,5],[359.4,-64.3,5],[2.58,46.07,5.01],[7.01,17.89,5.01],[24.84,44.39,5.01],[75.54,-26.27,5.01],[78.85,32.69,5.01],[92.81,-65.59,5.01],[94.48,61.52,5.01],[112.45,27.92,5.01],[118.07,-34.71,5.01],[128.68,-49.94,5.01],[143.54,-51.26,5.01],[160.77,69.08,5.01],[174.87,-65.4,5.01],[184.75,-55.14,5.01],[186.46,39.02,5.01],[187.53,69.2,5.01],[260.08,18.06,5.01],[297.24,19.14,5.01],[299.49,-15.49,5.01],[67.21,13.05,5.02],[81.16,37.39,5.02],[143.3,-21.12,5.02],[158.24,-47.0,5.02],[163.93,33.51,5.02],[209.14,27.49,5.02],[223.21,-37.8,5.02],[229.27,71.82,5.02],[267.27,50.78,5.02],[267.36,76.96,5.02],[275.39,49.12,5.02],[281.21,2.06,5.02],[284.34,-20.66,5.02],[291.32,-24.51,5.02],[326.93,-30.9,5.02],[31.64,22.65,5.03],[72.55,-16.22,5.03],[90.81,-26.28,5.03],[109.21,-36.59,5.03],[116.49,-14.56,5.03],[127.36,-44.72,5.03],[164.87,40.43,5.03],[188.78,18.38,5.03],[205.4,-8.7,5.03],[213.74,-57.09,5.03],[252.94,24.66,5.03],[255.47,-32.14,5.03],[259.65,10.86,5.03],[280.66,55.54,5.03],[290.71,-54.42,5.03],[292.67,-2.79,5.03],[297.66,52.99,5.03],[313.64,28.06,5.03],[0.58,-29.72,5.04],[17.0,43.94,5.04],[26.53,-53.52,5.04],[49.05,50.94,5.04],[70.51,-37.14,5.04],[89.77,-9.56,5.04],[91.76,-62.15,5.04],[94.11,12.27,5.04],[100.77,44.52,5.04],[110.87,25.05,5.04],[114.87,17.67,5.04],[115.74,-45.17,5.04],[121.67,-45.27,5.04],[181.19,-76.52,5.04],[198.01,-16.2,5.04],[201.28,-74.89,5.04],[202.36,-51.17,5.04],[229.24,-60.96,5.04],[229.83,1.77,5.04],[232.73,40.83,5.04],[238.33,-20.17,5.04],[319.61,43.95,5.04],[324.24,40.41,5.04],[329.81,73.18,5.04],[339.44,-4.23,5.04],[49.78,50.09,5.05],[57.3,24.14,5.05],[76.24,-49.58,5.05],[80.0,33.96,5.05],[99.66,-48.22,5.05],[115.13,87.02,5.05],[129.78,-22.66,5.05],[271.76,30.56,5.05],[332.88,59.41,5.05],[347.38,8.68,5.05],[350.09,5.38,5.05],[356.98,67.81,5.05],[55.54,63.22,5.06],[78.85,-26.94,5.06],[80.44,-24.77,5.06],[92.18,-68.84,5.06],[92.97,-6.55,5.06],[96.99,-4.76,5.06],[113.58,-23.47,5.06],[124.58,-65.61,5.06],[151.55,-47.37,5.06],[165.21,39.21,5.06],[215.6,-80.11,5.06],[257.68,-44.56,5.06],[295.21,45.52,5.06],[295.63,-16.12,5.06],[300.34,50.1,5.06],[309.63,24.12,5.06],[312.52,44.06,5.06],[312.88,-51.61,5.06],[318.34,-70.13,5.06],[358.12,19.12,5.06],[8.18,-63.03,5.07],[12.24,16.94,5.07],[48.19,-1.2,5.07],[67.71,-44.95,5.07],[69.98,53.08,5.07],[81.12,-0.89,5.07],[104.6,-34.11,5.07],[108.34,16.16,5.07],[112.34,28.12,5.07],[116.85,-38.51,5.07],[142.99,9.72,5.07],[143.47,-80.94,5.07],[145.08,-14.33,5.07],[148.13,-8.11,5.07],[158.7,6.95,5.07],[172.94,-59.44,5.07],[213.19,-27.26,5.07],[249.06,52.92,5.07],[257.39,40.78,5.07],[262.99,68.14,5.07],[278.01,-45.76,5.07],[286.74,11.07,5.07],[309.78,10.09,5.07],[327.46,30.17,5.07],[331.29,62.28,5.07],[9.03,54.17,5.08],[57.07,11.14,5.08],[69.79,15.8,5.08],[72.84,18.84,5.08],[80.64,79.23,5.08],[81.91,34.48,5.08],[92.56,-74.75,5.08],[101.91,-9.0,5.08],[119.33,-44.11,5.08],[126.9,-53.09,5.08],[147.15,46.02,5.08],[157.57,-0.64,5.08],[158.5,-23.75,5.08],[159.09,-59.56,5.08],[160.85,23.19,5.08],[170.84,-18.78,5.08],[193.65,-57.17,5.08],[224.18,-62.78,5.08],[283.68,-15.6,5.08],[301.72,23.61,5.08],[306.83,-18.21,5.08],[328.32,-13.55,5.08],[338.94,73.64,5.08],[12.15,-74.92,5.09],[29.34,17.82,5.09],[52.5,55.45,5.09],[75.09,81.19,5.09],[98.41,-1.22,5.09],[110.49,20.44,5.09],[111.59,-51.02,5.09],[119.77,-23.31,5.09],[123.49,-36.32,5.09],[132.64,-46.53,5.09],[141.57,-53.38,5.09],[146.63,57.13,5.09],[147.49,-45.73,5.09],[170.84,-64.95,5.09],[184.0,14.9,5.09],[237.81,-3.09,5.09],[242.76,-29.42,5.09],[267.2,25.62,5.09],[275.58,-38.66,5.09],[301.29,19.99,5.09],[325.05,43.27,5.09],[328.27,25.93,5.09],[331.51,45.01,5.09],[335.01,-80.44,5.09],[345.65,42.76,5.09],[350.77,12.31,5.09],[355.84,10.33,5.09],[44.32,31.93,5.1],[50.69,20.74,5.1],[62.51,80.7,5.1],[65.97,9.46,5.1],[87.47,-66.9,5.1],[177.19,-26.75,5.1],[199.22,-31.51,5.1],[216.05,5.82,5.1],[240.31,17.82,5.1],[251.67,-67.11,5.1],[261.05,-44.16,5.1],[272.22,20.05,5.1],[289.64,1.09,5.1],[324.89,2.24,5.1],[326.25,-9.08,5.1],[345.02,56.95,5.1],[358.03,-82.02,5.1],[22.4,-21.63,5.11],[58.41,-34.73,5.11],[77.18,-4.46,5.11],[103.43,68.89,5.11],[109.66,-36.74,5.11],[149.42,41.06,5.11],[167.14,-61.95,5.11],[201.53,-39.76,5.11],[238.87,-68.6,5.11],[276.06,39.51,5.11],[280.95,-38.32,5.11],[287.29,76.56,5.11],[310.01,-60.55,5.11],[312.12,-43.99,5.11],[329.16,63.63,5.11],[334.11,-41.63,5.11],[339.66,56.8,5.11],[341.02,41.82,5.11],[28.59,-42.5,5.12],[45.9,-59.74,5.12],[76.69,-4.66,5.12],[107.7,-48.93,5.12],[110.51,36.76,5.12],[115.92,-40.93,5.12],[117.92,1.77,5.12],[139.1,-44.27,5.12],[143.44,-49.01,5.12],[160.49,65.72,5.12],[163.39,54.59,5.12],[172.95,-59.52,5.12],[188.94,-41.02,5.12],[191.66,16.58,5.12],[266.04,-51.83,5.12],[275.25,28.87,5.12],[277.86,-18.4,5.12],[278.76,-10.98,5.12],[292.69,27.97,5.12],[293.78,-10.56,5.12],[297.76,10.42,5.12],[308.48,-44.52,5.12],[335.4,-21.6,5.12],[345.87,-34.75,5.12],[0.46,-3.03,5.13],[3.62,-7.78,5.13],[19.45,3.61,5.13],[37.01,-33.81,5.13],[51.17,64.59,5.13],[83.82,-5.39,5.13],[125.02,27.22,5.13],[126.48,7.56,5.13],[173.23,-31.09,5.13],[211.98,43.85,5.13],[226.33,-41.07,5.13],[233.66,-28.05,5.13],[243.81,-47.37,5.13],[260.23,24.5,5.13],[287.92,56.86,5.13],[316.18,-77.02,5.13],[359.73,-52.75,5.13],[9.19,44.49,5.14],[18.6,-7.92,5.14],[52.6,11.34,5.14],[57.39,33.09,5.14],[81.58,-58.91,5.14],[90.86,19.69,5.14],[102.48,-46.61,5.14],[102.74,67.57,5.14],[105.21,-51.4,5.14],[105.91,10.95,5.14],[106.08,-56.75,5.14],[114.32,-4.11,5.14],[116.88,33.42,5.14],[119.47,-45.58,5.14],[121.27,13.12,5.14],[123.4,-46.99,5.14],[161.74,-56.76,5.14],[172.15,-42.67,5.14],[174.25,-61.28,5.14],[183.05,77.62,5.14],[185.23,-13.57,5.14],[199.56,49.68,5.14],[214.89,-2.27,5.14],[233.81,39.01,5.14],[239.22,-33.97,5.14],[259.5,-24.29,5.14],[284.65,-60.2,5.14],[288.43,2.29,5.14],[291.37,19.8,5.14],[298.32,57.52,5.14],[304.66,34.98,5.14],[310.49,-66.76,5.14],[17.78,31.42,5.15],[30.43,-44.71,5.15],[38.03,36.15,5.15],[94.42,-16.82,5.15],[116.66,37.52,5.15],[130.92,-49.82,5.15],[132.99,43.73,5.15],[137.1,66.87,5.15],[145.74,72.25,5.15],[153.38,-66.37,5.15],[166.82,-42.64,5.15],[174.53,-61.83,5.15],[180.91,-42.43,5.15],[185.53,-67.52,5.15],[196.97,-10.74,5.15],[206.73,-36.25,5.15],[221.5,-25.44,5.15],[222.67,-16.0,5.15],[228.66,67.35,5.15],[229.02,-41.49,5.15],[232.16,1.84,5.15],[251.46,8.58,5.15],[299.98,37.04,5.15],[309.85,0.49,5.15],[310.01,-18.14,5.15],[311.66,16.12,5.15],[347.93,8.72,5.15],[5.28,37.97,5.16],[35.59,55.85,5.16],[44.16,-3.71,5.16],[49.66,50.22,5.16],[87.72,-52.11,5.16],[97.85,-12.39,5.16],[117.94,-13.9,5.16],[123.82,-62.92,5.16],[137.34,22.05,5.16],[158.79,57.08,5.16],[208.68,-1.5,5.16],[226.2,-64.03,5.16],[231.45,15.43,5.16],[233.61,-9.18,5.16],[278.09,-39.7,5.16],[320.72,6.81,5.16],[325.39,-14.05,5.16],[343.1,9.84,5.16],[7.59,-23.79,5.17],[12.53,-10.64,5.17],[17.07,54.92,5.17],[39.51,72.82,5.17],[41.24,12.45,5.17],[65.92,-3.75,5.17],[117.42,-17.23,5.17],[134.72,-47.23,5.17],[134.85,-59.08,5.17],[179.0,-17.15,5.17],[181.96,-75.37,5.17],[186.08,26.1,5.17],[190.32,-13.01,5.17],[194.27,-51.2,5.17],[268.33,40.01,5.17],[286.58,-52.34,5.17],[291.24,11.94,5.17],[291.54,36.32,5.17],[294.16,44.69,5.17],[316.31,-54.73,5.17],[318.91,-20.65,5.17],[357.84,-18.91,5.17],[5.38,-28.98,5.18],[7.06,44.39,5.18],[25.73,70.62,5.18],[61.65,27.6,5.18],[73.7,11.43,5.18],[77.92,16.05,5.18],[82.97,-76.34,5.18],[84.93,25.9,5.18],[86.5,-32.31,5.18],[104.96,-67.92,5.18],[111.17,-16.2,5.18],[125.34,-36.48,5.18],[126.38,-51.73,5.18],[129.99,-53.05,5.18],[138.59,61.42,5.18],[160.89,46.2,5.18],[169.32,2.01,5.18],[171.43,-63.97,5.18],[213.02,69.43,5.18],[223.89,-60.11,5.18],[283.17,-52.11,5.18],[294.8,5.4,5.18],[297.64,38.72,5.18],[303.88,23.51,5.18],[307.88,74.95,5.18],[325.77,72.32,5.18],[356.82,-50.23,5.18],[35.64,-23.82,5.19],[36.1,50.01,5.19],[76.89,-63.4,5.19],[91.06,-6.71,5.19],[96.81,0.3,5.19],[119.91,-60.59,5.19],[129.77,-70.39,5.19],[132.46,-32.78,5.19],[157.37,-2.74,5.19],[174.01,69.32,5.19],[199.19,9.42,5.19],[226.66,-16.26,5.19],[236.67,62.6,5.19],[247.71,-61.63,5.19],[261.5,-50.63,5.19],[303.56,28.69,5.19],[313.9,13.72,5.19],[319.84,64.87,5.19],[339.66,63.58,5.19],[349.78,-13.45,5.19],[350.66,-15.04,5.19],[7.53,29.75,5.2],[8.81,-3.59,5.2],[64.18,53.61,5.2],[68.55,-8.23,5.2],[88.74,59.89,5.2],[93.71,19.16,5.2],[97.37,-56.85,5.2],[100.6,17.65,5.2],[105.6,24.22,5.2],[106.01,-42.34,5.2],[108.98,59.64,5.2],[111.93,21.45,5.2],[122.4,-44.12,5.2],[130.08,-40.26,5.2],[130.49,-45.41,5.2],[175.43,-32.5,5.2],[185.14,-22.22,5.2],[196.44,35.8,5.2],[209.63,-24.97,5.2],[245.59,33.8,5.2],[276.8,0.2,5.2],[281.94,-40.41,5.2],[284.26,32.9,5.2],[286.86,32.5,5.2],[316.6,-32.34,5.2],[316.72,38.75,5.2],[349.78,-13.46,5.2],[16.95,-41.49,5.21],[18.43,7.58,5.21],[40.17,-54.55,5.21],[61.75,29.0,5.21],[89.71,0.55,5.21],[96.04,-11.53,5.21],[96.7,58.42,5.21],[100.48,-9.17,5.21],[171.37,-36.06,5.21],[198.99,-19.94,5.21],[203.24,-10.16,5.21],[237.57,2.2,5.21],[260.82,-47.47,5.21],[338.67,-20.71,5.21],[11.19,-22.01,5.22],[31.38,76.12,5.22],[44.68,-2.78,5.22],[63.65,10.01,5.22],[69.4,-2.47,5.22],[76.54,58.97,5.22],[80.45,41.8,5.22],[97.95,11.54,5.22],[101.91,48.79,5.22],[105.48,-5.72,5.22],[112.01,6.94,5.22],[116.88,-46.61,5.22],[119.87,-39.3,5.22],[134.31,15.32,5.22],[168.19,-64.17,5.22],[171.65,-61.12,5.22],[180.53,43.05,5.22],[191.4,7.67,5.22],[214.96,-61.27,5.22],[221.76,-52.38,5.22],[251.94,5.25,5.22],[282.42,-20.32,5.22],[282.47,32.55,5.22],[290.71,26.26,5.22],[300.37,64.82,5.22],[322.36,46.54,5.22],[352.82,39.24,5.22],[20.28,28.74,5.23],[33.2,21.21,5.23],[46.64,-6.09,5.23],[101.12,-31.07,5.23],[111.04,40.67,5.23],[122.43,-47.94,5.23],[133.92,27.93,5.23],[134.89,32.42,5.23],[135.44,-52.19,5.23],[136.94,10.67,5.23],[149.72,-35.89,5.23],[161.62,-64.26,5.23],[163.37,-20.14,5.23],[193.87,65.44,5.23],[221.94,-26.09,5.23],[235.66,-37.42,5.23],[243.67,33.86,5.23],[252.89,-41.23,5.23],[253.65,-6.15,5.23],[263.75,61.87,5.23],[287.25,6.07,5.23],[300.51,24.94,5.23],[2.93,-35.13,5.24],[12.67,-50.99,5.24],[25.62,20.27,5.24],[45.22,52.35,5.24],[49.55,-62.51,5.24],[54.07,-17.47,5.24],[56.13,-1.16,5.24],[56.92,-23.87,5.24],[57.58,25.58,5.24],[65.47,-63.39,5.24],[68.55,-8.97,5.24],[80.87,57.54,5.24],[83.91,-4.86,5.24],[101.68,43.58,5.24],[109.64,-39.21,5.24],[113.02,1.91,5.24],[129.47,-26.25,5.24],[138.6,-43.23,5.24],[139.17,-6.35,5.24],[174.62,8.13,5.24],[197.85,-43.37,5.24],[226.57,54.56,5.24],[243.46,-11.84,5.24],[246.93,-7.6,5.24],[247.64,20.48,5.24],[276.08,-44.11,5.24],[299.28,-58.9,5.24],[309.82,-14.95,5.24],[314.77,4.29,5.24],[325.5,-23.26,5.24],[332.95,56.84,5.24],[341.89,-19.61,5.24],[356.05,-18.28,5.24],[25.54,-32.33,5.25],[33.98,33.36,5.25],[42.26,-62.81,5.25],[80.88,-13.93,5.25],[98.09,-37.7,5.25],[99.45,-32.34,5.25],[116.57,10.77,5.25],[121.07,-32.67,5.25],[154.41,-8.07,5.25],[157.77,82.56,5.25],[234.46,40.35,5.25],[264.52,-54.5,5.25],[270.6,20.83,5.25],[275.7,17.83,5.25],[281.44,74.09,5.25],[286.83,36.1,5.25],[318.26,-39.42,5.25],[340.37,40.23,5.25],[345.89,67.21,5.25],[42.32,17.46,5.26],[46.07,-7.6,5.26],[65.15,15.1,5.26],[65.17,65.14,5.26],[87.0,6.45,5.26],[98.8,28.02,5.26],[138.57,-55.57,5.26],[139.52,-51.05,5.26],[149.56,12.44,5.26],[152.18,-65.82,5.26],[163.13,-57.24,5.26],[173.98,-47.64,5.26],[175.2,21.35,5.26],[178.68,-25.71,5.26],[208.02,-52.81,5.26],[212.07,49.46,5.26],[232.35,-46.73,5.26],[234.12,10.01,5.26],[245.45,69.11,5.26],[284.94,26.23,5.26],[330.97,63.12,5.26],[22.53,47.01,5.27],[31.28,77.28,5.27],[33.23,-30.72,5.27],[37.88,2.27,5.27],[37.92,-79.11,5.27],[50.31,21.15,5.27],[66.35,22.2,5.27],[94.93,-7.82,5.27],[101.84,-37.93,5.27],[113.4,15.83,5.27],[128.81,-58.22,5.27],[148.93,49.82,5.27],[153.35,-51.23,5.27],[157.22,-64.17,5.27],[176.73,55.63,5.27],[190.71,-63.06,5.27],[201.68,-12.71,5.27],[223.58,-24.64,5.27],[245.11,-78.67,5.27],[255.4,33.57,5.27],[255.79,-53.24,5.27],[284.77,13.62,5.27],[304.23,40.37,5.27],[327.73,-82.72,5.27],[331.25,62.79,5.27],[333.29,86.11,5.27],[355.62,-15.45,5.27],[24.63,73.04,5.28],[59.15,50.7,5.28],[60.38,-1.55,5.28],[71.09,-59.73,5.28],[76.95,20.42,5.28],[84.44,-28.69,5.28],[86.93,13.9,5.28],[91.92,-19.17,5.28],[97.45,-50.24,5.28],[101.71,-14.43,5.28],[102.89,21.76,5.28],[125.52,-73.4,5.28],[131.81,-1.9,5.28],[138.96,56.74,5.28],[139.35,-74.89,5.28],[144.59,40.24,5.28],[176.43,-45.69,5.28],[180.21,-19.66,5.28],[184.95,48.98,5.28],[228.62,29.16,5.28],[246.99,-64.06,5.28],[249.5,56.02,5.28],[261.72,-45.84,5.28],[278.49,-33.02,5.28],[289.45,11.6,5.28],[295.64,11.83,5.28],[299.06,11.42,5.28],[304.85,-19.12,5.28],[336.15,-72.26,5.28],[356.5,-18.68,5.28],[2.51,-82.22,5.29],[3.04,-17.94,5.29],[26.41,-25.05,5.29],[29.91,64.62,5.29],[34.74,28.64,5.29],[35.49,0.4,5.29],[37.04,29.67,5.29],[63.39,7.72,5.29],[66.53,31.44,5.29],[72.0,56.76,5.29],[80.0,-12.32,5.29],[85.56,-34.67,5.29],[88.71,-52.64,5.29],[103.95,-22.94,5.29],[109.71,-26.59,5.29],[147.97,24.4,5.29],[187.23,25.91,5.29],[213.71,10.1,5.29],[273.8,-20.73,5.29],[283.7,-87.61,5.29],[321.72,48.84,5.29],[323.02,-41.18,5.29],[326.52,22.95,5.29],[331.2,-0.91,5.29],[10.28,39.46,5.3],[39.35,-52.54,5.3],[40.17,27.06,5.3],[53.11,46.06,5.3],[70.69,-50.48,5.3],[70.73,43.37,5.3],[75.68,-71.31,5.3],[101.5,-14.8,5.3],[108.07,-40.5,5.3],[116.03,25.78,5.3],[119.59,2.22,5.3],[121.94,21.58,5.3],[132.34,-3.44,5.3],[138.45,43.22,5.3],[145.18,-57.98,5.3],[152.52,-12.82,5.3],[172.27,39.34,5.3],[260.84,-28.14,5.3],[274.79,24.45,5.3],[295.18,-16.29,5.3],[299.96,-34.7,5.3],[304.2,24.67,5.3],[305.79,5.34,5.3],[314.57,22.33,5.3],[314.77,4.29,5.3],[317.14,-21.19,5.3],[321.84,37.12,5.3],[325.56,5.68,5.3],[346.91,46.39,5.3],[355.16,-32.07,5.3],[358.15,10.95,5.3],[33.4,51.07,5.31],[34.82,47.38,5.31],[86.61,-46.6,5.31],[116.02,50.43,5.31],[133.46,-47.52,5.31],[139.24,-39.4,5.31],[168.97,13.31,5.31],[175.26,34.2,5.31],[176.98,8.25,5.31],[183.51,-45.72,5.31],[198.55,-19.93,5.31],[247.92,-41.82,5.31],[262.6,-1.06,5.31],[287.47,-68.42,5.31],[318.94,-15.17,5.31],[336.24,-57.8,5.31],[17.66,68.78,5.32],[45.68,-7.69,5.32],[50.8,49.21,5.32],[60.94,5.44,5.32],[69.31,1.0,5.32],[83.57,3.77,5.32],[117.26,-24.91,5.32],[126.27,-24.05,5.32],[162.31,10.55,5.32],[175.62,66.74,5.32],[185.9,-35.41,5.32],[201.31,-64.49,5.32],[222.33,-14.15,5.32],[223.94,-33.86,5.32],[228.8,4.94,5.32],[245.62,-49.57,5.32],[258.12,10.59,5.32],[297.96,-39.87,5.32],[300.47,-66.94,5.32],[302.8,-36.1,5.32],[315.74,-38.63,5.32],[342.6,-80.12,5.32],[16.42,21.47,5.33],[64.82,-44.27,5.33],[73.34,2.51,5.33],[73.7,7.78,5.33],[76.97,8.5,5.33],[121.83,-20.55,5.33],[124.95,-71.51,5.33],[127.27,-47.93,5.33],[127.9,18.09,5.33],[128.18,20.44,5.33],[161.57,-64.51,5.33],[199.32,13.68,5.33],[275.72,-36.67,5.33],[284.56,17.36,5.33],[297.0,-56.36,5.33],[300.01,17.52,5.33],[333.58,-21.07,5.33],[353.37,22.5,5.33],[30.31,-30.0,5.34],[43.43,38.34,5.34],[56.42,6.05,5.34],[64.9,21.77,5.34],[79.8,2.6,5.34],[83.17,-1.59,5.34],[83.25,-64.23,5.34],[93.85,16.14,5.34],[95.44,53.45,5.34],[99.7,39.9,5.34],[101.71,57.17,5.34],[103.27,59.45,5.34],[113.79,30.96,5.34],[123.2,68.47,5.34],[132.65,-66.79,5.34],[141.04,-80.79,5.34],[155.87,-38.01,5.34],[181.16,-68.33,5.34],[182.06,-48.69,5.34],[193.99,-56.84,5.34],[216.2,-24.81,5.34],[235.45,12.85,5.34],[253.24,31.7,5.34],[293.67,42.41,5.34],[313.42,-39.81,5.34],[327.54,17.29,5.34],[333.2,34.6,5.34],[334.2,-12.83,5.34],[344.27,48.68,5.34],[12.68,64.25,5.35],[14.01,-11.27,5.35],[21.56,19.17,5.35],[71.51,11.71,5.35],[91.65,38.48,5.35],[92.5,58.94,5.35],[111.18,-31.81,5.35],[112.48,49.67,5.35],[130.25,45.83,5.35],[143.08,-40.65,5.35],[205.77,3.54,5.35],[230.26,0.72,5.35],[238.66,43.14,5.35],[242.03,-26.33,5.35],[247.43,-46.24,5.35],[253.84,18.43,5.35],[264.16,48.59,5.35],[284.07,-42.71,5.35],[288.17,-7.94,5.35],[335.05,-7.82,5.35],[350.48,31.81,5.35],[354.78,50.47,5.35],[9.98,21.44,5.36],[11.64,15.48,5.36],[16.83,-61.78,5.36],[36.22,-60.31,5.36],[38.04,-1.03,5.36],[61.04,2.83,5.36],[69.99,53.47,5.36],[83.38,-1.16,5.36],[87.84,-7.52,5.36],[93.21,65.72,5.36],[94.71,-9.39,5.36],[108.58,3.11,5.36],[108.84,-30.69,5.36],[116.4,-34.17,5.36],[119.24,-43.5,5.36],[122.89,-7.77,5.36],[138.81,14.94,5.36],[145.93,14.02,5.36],[160.67,-59.22,5.36],[161.47,30.68,5.36],[179.99,3.66,5.36],[200.75,-17.74,5.36],[221.32,-62.88,5.36],[231.19,-39.71,5.36],[234.73,-19.3,5.36],[260.04,25.54,5.36],[274.28,-56.02,5.36],[284.17,-37.34,5.36],[311.89,80.55,5.36],[334.57,-53.63,5.36],[355.39,-18.03,5.36],[26.5,-5.73,5.37],[75.7,-49.15,5.37],[83.86,24.04,5.37],[91.66,-4.19,5.37],[93.92,60.0,5.37],[96.37,-69.69,5.37],[110.87,-27.83,5.37],[111.24,11.67,5.37],[120.05,73.92,5.37],[150.25,31.92,5.37],[168.14,-49.1,5.37],[187.49,58.41,5.37],[194.98,66.6,5.37],[224.47,-76.66,5.37],[244.31,59.76,5.37],[246.01,-39.19,5.37],[270.71,-24.28,5.37],[277.77,-32.99,5.37],[281.59,-22.39,5.37],[281.59,75.43,5.37],[332.48,-34.02,5.37],[333.01,60.76,5.37],[335.11,5.79,5.37],[346.17,-53.96,5.37],[5.15,8.19,5.38],[6.2,61.83,5.38],[8.15,20.29,5.38],[10.62,-65.47,5.38],[38.95,34.69,5.38],[60.65,-0.27,5.38],[65.16,-20.64,5.38],[65.65,25.63,5.38],[69.78,7.87,5.38],[79.75,33.75,5.38],[110.16,-52.09,5.38],[118.92,19.88,5.38],[139.32,-68.69,5.38],[141.94,-6.07,5.38],[185.71,-57.68,5.38],[186.87,-58.99,5.38],[192.31,83.41,5.38],[205.5,-58.79,5.38],[217.59,-49.52,5.38],[224.07,-52.81,5.38],[230.45,32.93,5.38],[238.47,-24.53,5.38],[260.16,32.47,5.38],[277.42,-1.99,5.38],[278.49,52.35,5.38],[279.12,9.12,5.38],[281.87,-5.71,5.38],[289.09,-45.47,5.38],[297.69,-10.76,5.38],[301.59,35.97,5.38],[307.06,81.42,5.38],[315.3,46.16,5.38],[321.04,-20.85,5.38],[332.79,50.82,5.38],[15.71,-46.4,5.39],[42.48,-27.94,5.39],[58.99,47.87,5.39],[62.71,26.48,5.39],[71.11,11.15,5.39],[74.96,-10.26,5.39],[94.28,9.94,5.39],[101.72,-51.27,5.39],[102.24,-15.14,5.39],[121.2,79.48,5.39],[142.88,35.1,5.39],[171.01,1.41,5.39],[173.41,-40.59,5.39],[219.33,-46.13,5.39],[219.71,44.4,5.39],[236.52,-1.8,5.39],[240.26,33.3,5.39],[242.46,-3.47,5.39],[253.73,20.96,5.39],[260.52,-70.12,5.39],[275.04,-15.83,5.39],[285.06,50.53,5.39],[293.71,29.46,5.39],[297.36,-72.5,5.39],[308.49,13.03,5.39],[321.92,27.61,5.39],[347.51,9.82,5.39],[15.76,-4.84,5.4],[40.64,-50.8,5.4],[57.31,70.87,5.4],[65.45,60.74,5.4],[67.66,13.72,5.4],[81.79,17.96,5.4],[84.66,30.49,5.4],[99.14,38.45,5.4],[110.75,-31.92,5.4],[133.56,30.58,5.4],[142.11,9.06,5.4],[142.17,45.6,5.4],[143.91,35.81,5.4],[168.44,-0.07,5.4],[202.11,59.95,5.4],[216.61,19.23,5.4],[232.88,-73.39,5.4],[245.62,33.7,5.4],[246.17,-29.7,5.4],[281.24,-39.69,5.4],[285.73,-3.7,5.4],[286.23,53.4,5.4],[286.24,-4.03,5.4],[301.39,62.0,5.4],[319.49,-17.99,5.4],[2.89,-27.8,5.41],[11.32,55.22,5.41],[24.0,-15.4,5.41],[102.86,-70.96,5.41],[106.67,-11.29,5.41],[110.88,-32.2,5.41],[112.27,-38.81,5.41],[115.32,-38.53,5.41],[189.43,-27.14,5.41],[206.86,-17.86,5.41],[214.82,13.0,5.41],[236.02,-15.67,5.41],[238.48,-23.98,5.41],[247.14,0.67,5.41],[257.01,35.94,5.41],[262.21,0.33,5.41],[274.79,7.26,5.41],[275.54,23.29,5.41],[279.16,33.47,5.41],[294.86,42.82,5.41],[297.69,-59.19,5.41],[310.55,50.34,5.41],[312.33,-68.78,5.41],[318.32,-27.62,5.41],[2.34,-27.99,5.42],[7.11,-39.91,5.42],[11.94,74.85,5.42],[19.15,-2.5,5.42],[21.17,-41.49,5.42],[28.32,40.73,5.42],[30.8,0.13,5.42],[35.55,-0.88,5.42],[66.76,80.82,5.42],[98.46,-36.23,5.42],[101.19,28.97,5.42],[113.46,-36.34,5.42],[127.88,-19.58,5.42],[137.0,29.65,5.42],[154.17,13.73,5.42],[176.83,-57.7,5.42],[188.41,33.25,5.42],[191.28,45.44,5.42],[217.17,-6.9,5.42],[246.13,-37.57,5.42],[279.9,-43.19,5.42],[309.45,11.38,5.42],[321.94,66.81,5.42],[347.17,2.13,5.42],[29.94,-20.82,5.43],[30.11,-8.52,5.43],[35.51,-10.78,5.43],[41.02,44.3,5.43],[77.33,9.83,5.43],[82.54,63.07,5.43],[97.96,-8.16,5.43],[131.63,-45.91,5.43],[134.17,-85.66,5.43],[146.59,-76.78,5.43],[158.05,14.14,5.43],[166.23,-35.8,5.43],[167.18,-28.08,5.43],[191.89,66.79,5.43],[229.7,-60.5,5.43],[234.71,-52.37,5.43],[238.95,37.95,5.43],[239.65,-24.83,5.43],[243.03,-8.55,5.43],[257.45,-10.52,5.43],[268.8,72.01,5.43],[279.16,6.67,5.43],[283.07,21.43,5.43],[330.21,-28.45,5.43],[332.66,-11.56,5.43],[342.44,55.9,5.43],[342.76,-39.16,5.43],[344.86,0.96,5.43],[357.21,62.21,5.43],[14.46,28.99,5.44],[44.35,-23.86,5.44],[50.08,77.73,5.44],[57.09,23.42,5.44],[62.59,-6.92,5.44],[78.09,73.95,5.44],[79.84,-50.61,5.44],[84.96,-32.63,5.44],[93.94,12.55,5.44],[101.56,79.56,5.44],[103.6,-1.13,5.44],[107.85,-0.3,5.44],[118.26,-36.36,5.44],[133.98,11.63,5.44],[134.24,32.91,5.44],[144.3,-53.67,5.44],[161.72,-17.3,5.44],[179.56,-56.32,5.44],[197.03,-65.31,5.44],[234.05,-44.4,5.44],[241.58,67.81,5.44],[244.82,-42.67,5.44],[269.2,-4.08,5.44],[276.73,-48.12,5.44],[303.31,-1.01,5.44],[307.83,49.22,5.44],[346.29,-7.69,5.44],[349.87,48.63,5.44],[9.34,35.4,5.45],[9.79,49.35,5.45],[13.75,-69.53,5.45],[39.7,21.96,5.45],[46.36,25.26,5.45],[56.2,24.29,5.45],[60.99,8.2,5.45],[62.32,-16.39,5.45],[63.7,-62.19,5.45],[70.01,12.2,5.45],[83.21,-38.51,5.45],[104.14,-79.42,5.45],[104.39,-24.63,5.45],[112.95,17.09,5.45],[126.47,-42.15,5.45],[129.33,-62.85,5.45],[129.85,-53.44,5.45],[135.68,24.45,5.45],[142.52,-51.52,5.45],[163.43,-2.13,5.45],[182.77,-23.6,5.45],[187.09,-39.04,5.45],[193.75,-85.12,5.45],[225.75,-32.64,5.45],[227.82,-55.35,5.45],[238.64,20.31,5.45],[244.18,-53.81,5.45],[273.97,-44.21,5.45],[291.37,-23.96,5.45],[294.45,-4.65,5.45],[317.2,-88.96,5.45],[329.09,-37.25,5.45],[333.58,-27.77,5.45],[337.47,78.82,5.45],[344.37,20.77,5.45],[13.74,23.63,5.46],[61.09,24.11,5.46],[64.81,50.05,5.46],[69.83,-14.36,5.46],[80.06,41.09,5.46],[82.54,-47.08,5.46],[82.81,3.29,5.46],[86.48,49.83,5.46],[87.57,-79.36,5.46],[91.63,-23.11,5.46],[107.58,-27.49,5.46],[108.35,51.43,5.46],[109.06,-15.59,5.46],[130.33,-78.96,5.46],[141.78,-71.6,5.46],[142.9,-73.08,5.46],[161.32,-80.47,5.46],[173.09,61.08,5.46],[174.39,-47.75,5.46],[191.0,-28.32,5.46],[193.83,-42.92,5.46],[204.88,52.92,5.46],[206.91,-50.32,5.46],[211.68,-9.31,5.46],[231.57,34.34,5.46],[231.83,-36.77,5.46],[243.31,5.02,5.46],[249.09,-42.86,5.46],[253.51,-41.81,5.46],[282.21,-43.68,5.46],[283.72,41.6,5.46],[289.43,23.03,5.46],[290.15,-0.89,5.46],[292.47,-26.99,5.46],[294.39,-14.3,5.46],[299.31,40.37,5.46],[324.44,19.32,5.46],[13.17,-24.01,5.47],[44.96,47.22,5.47],[53.04,48.02,5.47],[67.5,83.34,5.47],[67.66,15.69,5.47],[73.02,63.51,5.47],[73.8,-74.94,5.47],[82.32,25.15,5.47],[86.86,17.73,5.47],[107.09,15.93,5.47],[118.68,47.56,5.47],[128.65,65.15,5.47],[132.41,-40.32,5.47],[137.4,-8.79,5.47],[159.36,-58.73,5.47],[165.06,45.53,5.47],[184.71,75.16,5.47],[187.36,24.11,5.47],[187.75,24.57,5.47],[200.16,-52.75,5.47],[210.59,-27.43,5.47],[222.62,37.27,5.47],[240.08,-16.53,5.47],[259.77,-46.64,5.47],[268.86,26.05,5.47],[272.61,-62.0,5.47],[273.3,-41.34,5.47],[275.9,-75.04,5.47],[278.18,-14.87,5.47],[278.21,30.55,5.47],[310.08,-33.43,5.47],[313.47,33.44,5.47],[322.19,-69.51,5.47],[336.5,70.77,5.47],[337.16,-39.13,5.47],[36.2,10.61,5.48],[42.67,-35.68,5.48],[58.17,-5.36,5.48],[79.42,-13.52,5.48],[95.35,-11.77,5.48],[116.99,-12.19,5.48],[118.55,-35.88,5.48],[130.57,-48.1,5.48],[136.35,48.53,5.48],[174.67,-13.2,5.48],[188.44,-9.45,5.48],[222.86,59.29,5.48],[224.19,-11.41,5.48],[235.71,52.36,5.48],[242.71,75.88,5.48],[244.98,39.71,5.48],[251.7,-39.38,5.48],[252.58,7.25,5.48],[254.3,-33.26,5.48],[311.58,-39.2,5.48],[313.33,45.18,5.48],[321.05,-12.88,5.48],[321.32,-3.56,5.48],[11.55,-22.52,5.49],[23.23,-36.87,5.49],[26.52,-50.82,5.49],[46.53,79.42,5.49],[49.45,44.02,5.49],[59.12,35.08,5.49],[71.9,-16.93,5.49],[87.4,-14.48,5.49],[92.24,-22.43,5.49],[116.51,-6.77,5.49],[130.58,-53.1,5.49],[139.17,-8.74,5.49],[142.48,-26.59,5.49],[154.06,29.31,5.49],[161.61,14.19,5.49],[187.92,-59.42,5.49],[189.78,21.06,5.49],[243.91,-8.37,5.49],[272.01,36.4,5.49],[273.57,-21.71,5.49],[278.47,-24.03,5.49],[286.1,-31.05,5.49],[295.89,-15.47,5.49],[314.23,-9.7,5.49],[334.46,-77.51,5.49],[354.49,18.4,5.49],[356.99,-2.76,5.49],[5.16,-69.62,5.5],[15.61,-31.55,5.5],[15.7,31.8,5.5],[21.67,19.24,5.5],[30.74,33.28,5.5],[50.35,-23.64,5.5],[51.08,24.72,5.5],[64.86,21.14,5.5],[74.1,-5.17,5.5],[77.03,24.27,5.5],[78.68,5.16,5.5],[83.06,17.06,5.5],[91.97,-42.15,5.5],[105.81,-59.18,5.5],[110.09,-52.31,5.5],[149.97,56.81,5.5],[158.8,-39.56,5.5],[161.6,18.89,5.5],[173.74,-49.14,5.5],[204.3,71.24,5.5],[206.48,-12.43,5.5],[233.15,-19.67,5.5],[233.24,-1.19,5.5],[242.47,-33.55,5.5],[248.58,-70.99,5.5],[248.94,-65.5,5.5],[272.67,3.32,5.5],[295.93,25.77,5.5],[305.51,24.45,5.5],[321.76,-42.55,5.5],[329.82,-38.4,5.5],[352.02,-87.48,5.5]],"lines":[[[31.0,42.3],[17.4,35.6],[9.8,30.9],[2.1,29.1]],[[14.3,23.4],[11.8,24.3],[9.6,29.3],[9.8,30.9],[9.2,33.7],[354.5,43.3],[345.5,42.3]],[[354.5,43.3],[355.1,44.3],[354.4,46.5]],[[17.4,35.6],[14.2,38.5],[12.5,41.1],[17.4,47.2],[24.5,48.6]],[[355.1,44.3],[356.5,46.4]],[[142.3,-36.0],[156.8,-31.1],[164.2,-37.1]],[[222.0,-79.0],[245.1,-78.7],[250.8,-77.5],[248.4,-78.9]],[[311.9,-9.5],[313.2,-9.0],[322.9,-5.6],[331.4,-0.3],[335.4,-1.4],[337.2,-0.0],[338.8,-0.1],[343.2,-7.6],[349.5,-9.2],[347.4,-21.2]],[[322.9,-5.6],[331.6,-13.9]],[[331.4,-0.3],[334.2,-7.8]],[[337.2,-0.0],[336.3,1.4]],[[350.7,-20.1],[349.5,-9.2],[355.4,-17.8]],[[296.6,10.6],[297.7,8.9],[298.8,6.4],[302.8,-0.8],[298.1,1.0],[291.4,3.1],[286.4,13.9],[297.7,8.9],[291.4,3.1],[286.6,-4.9]],[[261.3,-56.4],[262.8,-60.7],[252.4,-59.0],[254.7,-56.0],[254.9,-53.2],[263.0,-49.9],[261.3,-55.5]],[[42.5,27.3],[31.8,23.5],[28.7,20.8],[28.4,19.3]],[[89.9,44.9],[79.2,46.0],[76.6,41.2],[74.2,33.2],[81.6,28.6],[89.9,37.2],[89.9,44.9],[89.9,54.3],[79.2,46.0],[75.5,43.8],[75.6,41.1]],[[206.8,17.5],[208.7,18.4],[213.9,19.2],[218.0,30.4],[218.0,38.3],[225.5,40.4],[228.9,33.3],[221.2,27.1],[213.9,19.2],[220.3,13.7]],[[218.0,38.3],[214.1,46.1],[213.4,51.8],[216.3,51.9],[214.1,46.1]],[[67.7,-45.0],[70.1,-41.9],[70.5,-37.1],[76.1,-35.5]],[[74.3,53.8],[75.9,60.4],[73.5,66.3],[57.6,71.3],[57.4,65.5],[52.3,59.9]],[[73.5,66.3],[94.7,69.3],[105.0,77.0]],[[134.6,11.9],[131.2,18.2],[130.8,21.5],[131.7,28.8]],[[131.2,18.2],[124.1,9.2]],[[194.0,38.3],[188.4,41.4]],[[95.7,-18.0],[101.3,-16.7],[105.8,-23.8],[107.1,-26.4],[105.4,-27.9],[104.7,-29.0],[95.1,-30.1]],[[111.0,-29.3],[107.1,-26.4]],[[101.3,-16.7],[104.0,-17.1],[105.9,-15.6],[103.5,-12.0],[104.0,-17.1]],[[114.8,5.2],[111.8,8.3]],[[304.4,-12.5],[305.3,-14.8],[307.2,-17.8],[311.5,-25.3],[313.0,-26.9],[321.7,-22.4],[326.8,-16.1],[325.0,-16.7],[320.6,-16.8],[316.5,-17.2],[304.4,-12.5]],[[99.4,-43.2],[96.0,-52.7],[138.3,-69.7],[153.4,-70.0],[160.7,-64.4],[158.0,-61.7],[154.3,-61.3],[139.3,-59.3],[125.6,-59.5],[119.2,-53.0],[122.4,-47.3],[131.2,-54.7],[139.3,-59.3]],[[160.7,-64.4],[166.6,-62.4],[167.1,-61.9],[168.2,-60.3],[167.1,-59.0],[163.4,-58.9],[158.0,-61.7]],[[28.6,63.7],[21.5,60.2],[14.2,60.7],[10.1,56.5],[2.3,59.1]],[[170.3,-54.5],[182.1,-50.7],[187.0,-50.2],[190.4,-49.0],[205.0,-53.5],[208.9,-47.3],[207.4,-42.5],[207.4,-41.7],[211.7,-36.4],[218.9,-42.2],[224.8,-42.1]],[[207.4,-41.7],[200.1,-36.7]],[[219.9,-60.8],[205.0,-53.5],[211.0,-60.4]],[[187.0,-50.2],[182.9,-52.4],[172.9,-59.4]],[[307.4,63.0],[311.3,61.8],[319.6,62.6],[325.9,58.8],[333.8,57.0],[332.7,58.2],[337.3,58.4],[342.4,66.2],[354.8,77.6],[322.2,70.6],[319.6,62.6]],[[322.2,70.6],[342.4,66.2]],[[40.8,3.2],[39.0,5.6],[37.0,8.5],[41.2,10.1],[44.9,8.9],[45.6,4.1],[40.8,3.2],[39.9,0.3],[34.8,-3.0],[27.9,-10.3],[26.0,-15.9],[10.9,-18.0],[4.9,-8.8],[17.1,-10.2],[21.0,-8.2],[27.9,-10.3]],[[124.6,-76.9],[158.9,-78.6],[161.3,-80.5],[184.6,-79.3],[179.9,-78.2],[158.9,-78.6]],[[229.4,-58.8],[220.6,-65.0],[230.8,-59.3]],[[95.5,-33.4],[87.7,-35.8],[84.9,-34.1],[82.8,-35.5]],[[87.7,-35.8],[89.8,-42.8]],[[197.5,17.5],[198.0,27.9],[186.7,28.3]],[[284.7,-37.1],[286.6,-37.1],[287.4,-37.9],[287.5,-39.3],[287.1,-40.5],[285.8,-42.1],[282.4,-43.4],[278.4,-42.3]],[[233.2,31.4],[232.0,29.1],[233.7,26.7],[235.7,26.3],[237.4,26.1],[239.4,26.9],[240.4,29.9]],[[182.1,-24.7],[182.5,-22.6],[184.0,-17.5],[187.5,-16.5],[188.6,-23.4],[182.5,-22.6]],[[174.2,-9.8],[171.2,-10.9],[169.8,-14.8],[164.9,-18.3],[167.9,-22.8],[170.8,-18.8],[171.2,-17.7],[176.2,-18.4],[179.0,-17.2]],[[169.8,-14.8],[171.2,-17.7]],[[191.9,-59.7],[183.8,-58.7]],[[186.6,-63.1],[187.8,-57.1]],[[318.2,30.2],[311.6,34.0],[305.6,40.3],[296.2,45.1],[292.4,51.7],[289.3,53.4]],[[310.4,45.3],[305.6,40.3],[299.1,35.1],[292.7,28.0]],[[308.3,11.3],[309.4,14.6],[309.9,15.9],[311.7,16.1],[310.9,15.1],[309.4,14.6]],[[64.0,-51.5],[68.5,-55.0],[83.4,-62.5],[86.2,-65.7],[88.5,-63.1],[83.4,-62.5],[76.4,-57.5],[68.5,-55.0]],[[268.4,56.9],[269.2,51.5],[262.6,52.3],[263.1,55.2],[268.4,56.9],[288.1,67.7],[275.2,71.3],[257.2,65.7],[246.0,61.5],[240.5,58.6],[231.2,59.0],[211.1,64.4],[188.4,69.8],[172.9,69.3]],[[275.2,71.3],[275.3,72.7]],[[288.1,67.7],[297.0,70.3]],[[319.0,5.2],[318.6,10.0],[317.6,10.1]],[[77.0,-5.1],[71.4,-3.3],[69.1,-3.4],[63.0,-6.8],[59.5,-13.5],[56.5,-12.1],[55.8,-9.8],[53.2,-9.5],[44.1,-8.9],[41.0,-13.9],[41.3,-18.6],[45.6,-23.6],[49.9,-21.8],[53.4,-21.6],[56.7,-23.2],[68.9,-30.6],[66.0,-34.0],[64.5,-33.8],[57.4,-36.2],[54.3,-40.3],[50.0,-43.1],[44.6,-40.3],[40.2,-39.9],[36.7,-47.7],[34.1,-51.5],[29.0,-51.6],[24.4,-57.2]],[[48.0,-29.0],[42.3,-32.4],[31.1,-29.3]],[[93.7,22.5],[95.7,22.5],[101.0,25.1],[107.8,30.2],[113.6,31.9],[116.3,28.0],[114.0,26.9],[110.0,22.0],[106.0,20.6],[99.4,16.4],[101.3,12.9]],[[110.0,22.0],[109.5,16.5]],[[345.2,-52.8],[342.1,-51.3],[340.7,-46.9],[337.4,-43.7],[332.1,-47.0],[340.7,-46.9]],[[337.3,-43.5],[333.9,-41.3],[331.5,-39.5],[328.5,-37.4]],[[245.5,19.2],[247.6,21.5],[250.3,31.6],[250.7,38.9],[248.5,42.4],[244.9,46.3],[242.2,44.9],[238.2,42.5]],[[250.3,31.6],[255.1,30.9]],[[250.7,38.9],[258.8,36.8]],[[269.1,37.3],[260.9,37.1],[258.8,36.8],[255.1,30.9],[258.8,24.8],[266.6,27.7],[269.4,29.2],[271.9,28.8]],[[258.7,14.4],[247.6,21.5]],[[63.5,-42.3],[40.6,-50.8],[39.4,-52.5],[40.2,-54.5],[45.9,-59.7],[44.7,-64.1]],[[131.7,6.4],[132.1,5.8],[130.8,3.4],[129.7,3.3],[129.4,5.7],[131.7,6.4],[133.8,5.9],[138.6,2.3],[145.0,-1.1],[141.9,-8.7],[147.9,-14.8],[152.6,-12.4],[156.5,-16.8],[162.4,-16.2],[173.3,-31.9],[178.2,-33.9],[199.7,-23.2],[211.6,-26.7],[222.6,-28.0]],[[6.4,-77.3],[56.8,-74.2],[39.9,-68.3],[35.4,-68.7],[28.7,-67.6],[29.7,-61.6]],[[309.4,-47.3],[311.0,-51.9],[313.7,-58.5],[329.5,-55.0],[320.0,-53.4],[309.4,-47.3]],[[335.9,52.2],[337.8,50.3],[337.4,47.7],[335.3,46.5],[337.6,43.1],[340.1,44.3],[337.4,47.7],[336.1,49.5],[335.9,52.2]],[[337.6,43.1],[333.5,39.7],[334.0,37.7]],[[152.1,12.0],[151.8,16.8],[155.0,19.8],[168.5,20.5],[177.3,14.6],[168.6,15.4],[152.1,12.0]],[[155.0,19.8],[154.2,23.4],[148.2,26.0],[146.5,23.8]],[[151.9,35.2],[156.5,33.8],[163.3,34.2],[157.0,36.7],[151.9,35.2],[143.6,36.4]],[[91.5,-14.9],[89.1,-14.2],[86.7,-14.8],[83.2,-17.8],[78.2,-16.2],[76.4,-22.4],[82.1,-20.8],[86.1,-22.4],[87.8,-20.9]],[[78.3,-12.9],[78.2,-16.2],[79.9,-13.2]],[[226.0,-25.3],[222.7,-16.0],[229.3,-9.4],[233.9,-14.8],[234.3,-28.1],[234.7,-29.8]],[[222.7,-16.0],[233.9,-14.8]],[[237.7,-33.6],[234.9,-34.4],[230.5,-36.3],[230.3,-40.6],[224.6,-43.1],[220.5,-47.4],[228.1,-52.1],[229.6,-47.9],[230.7,-44.7],[233.8,-41.2],[240.0,-38.4],[241.6,-36.8]],[[230.3,-40.6],[233.8,-41.2]],[[94.9,59.0],[104.3,58.4],[111.7,49.2],[125.7,43.2],[135.2,41.8],[139.7,36.8],[140.3,34.4]],[[281.2,37.6],[281.1,39.6],[279.2,38.8],[281.2,37.6],[283.6,36.9],[284.7,32.7],[282.5,33.4],[281.2,37.6]],[[92.6,-74.8],[83.0,-76.3],[73.8,-74.9],[75.7,-71.3]],[[312.5,-33.8],[312.1,-44.0],[320.2,-40.8],[319.5,-32.2],[315.3,-32.3],[312.5,-33.8]],[[115.3,-9.6],[122.1,-3.0],[108.0,-0.5],[97.2,-7.0],[93.7,-6.3]],[[108.0,-0.5],[102.0,2.4],[95.9,4.6],[98.2,7.3],[100.2,9.9]],[[176.4,-66.7],[184.4,-68.0],[189.3,-69.1],[191.6,-68.1],[195.6,-71.5],[188.1,-72.1],[189.3,-69.1]],[[241.6,-45.2],[246.8,-47.6],[245.0,-50.2],[240.8,-49.2],[241.6,-45.2]],[[216.7,-83.7],[341.5,-81.4],[325.4,-77.4],[216.7,-83.7]],[[269.8,-9.8],[267.0,2.7],[265.9,4.6],[263.7,12.6],[254.4,9.4],[247.7,2.0],[243.6,-3.7],[244.6,-4.7],[249.3,-10.6],[257.6,-15.7]],[[254.4,9.4],[249.3,-10.6],[247.8,-16.6],[246.8,-18.5],[246.0,-20.0],[246.4,-23.4]],[[265.9,4.6],[257.6,-15.7],[260.5,-25.0],[261.8,-29.9]],[[91.9,14.8],[88.6,20.3],[91.0,20.1],[93.0,14.2],[90.6,9.6],[88.8,7.4],[81.3,6.3],[73.7,10.2]],[[74.6,1.7],[73.6,2.4],[72.8,5.6],[72.5,7.0],[72.7,8.9],[73.7,10.2],[74.1,13.5],[76.1,15.4],[77.4,15.6]],[[78.6,-8.2],[81.1,-2.4],[83.0,-0.3],[81.3,6.3],[83.8,9.9],[88.8,7.4],[85.2,-1.9],[86.9,-9.7]],[[85.2,-1.9],[84.1,-1.2],[83.0,-0.3]],[[306.4,-56.7],[311.2,-66.2],[302.2,-66.2],[283.1,-62.2],[275.8,-61.5],[272.1,-63.7],[266.4,-64.7],[280.8,-71.4],[300.1,-72.9],[311.2,-66.2],[321.6,-65.4]],[[332.5,33.2],[340.8,30.2],[345.9,28.1],[2.1,29.1],[3.3,15.2],[346.2,15.2],[341.7,12.2],[340.4,10.8],[332.5,6.2],[326.0,9.9]],[[346.2,15.2],[345.9,28.1],[342.5,24.6],[341.6,23.6],[331.8,25.3],[326.2,25.6]],[[56.1,32.3],[58.5,31.9],[59.7,35.8],[59.5,40.0],[56.3,42.6],[55.7,47.8],[54.1,48.2],[51.1,49.9],[46.2,53.5],[42.7,55.9],[43.6,52.8],[47.3,49.6],[47.4,44.9],[47.0,41.0],[47.8,39.6],[46.3,38.8],[44.7,39.7],[44.9,41.0],[47.0,41.0]],[[61.6,50.4],[63.7,48.4],[62.2,47.7],[55.7,47.8]],[[47.3,49.6],[41.0,49.2],[25.9,50.7]],[[6.6,-42.3],[16.5,-46.7],[22.1,-43.3],[22.8,-49.1],[17.1,-55.2],[16.5,-46.7],[2.4,-45.7],[6.6,-42.3]],[[102.0,-61.9],[87.5,-56.2],[86.8,-51.1]],[[18.4,24.6],[17.9,30.1],[19.9,27.3],[18.4,24.6],[17.9,21.0],[22.9,15.3],[26.3,9.2],[30.5,2.8],[28.4,3.2],[25.4,5.5],[22.5,6.1],[18.4,7.6],[15.7,7.9],[12.2,7.6],[359.8,6.9],[355.0,5.6],[352.0,6.4],[350.1,5.4],[349.3,3.3],[351.7,1.3],[355.5,1.8],[356.6,3.5],[355.0,5.6]],[[349.3,3.3],[346.0,3.8]],[[340.2,-27.0],[344.4,-29.6],[344.0,-32.5],[343.1,-32.9],[337.9,-32.3],[332.1,-33.0],[326.2,-33.0],[326.9,-30.9],[332.1,-33.0],[340.2,-27.0]],[[99.4,-43.2],[109.3,-37.1],[113.8,-28.4],[114.7,-26.8],[117.3,-24.9],[119.2,-22.9],[121.9,-24.3],[120.9,-40.0],[122.4,-47.3]],[[117.3,-24.9],[117.0,-25.9],[116.0,-29.0],[113.8,-28.4]],[[120.9,-40.0],[130.0,-35.3],[130.9,-33.2],[132.6,-27.7]],[[63.6,-62.5],[64.1,-59.3],[59.7,-61.4],[56.0,-64.8],[63.6,-62.5]],[[295.0,18.0],[296.8,18.5],[299.7,19.5]],[[295.3,17.5],[296.8,18.5]],[[274.4,-36.8],[276.0,-34.4],[275.2,-29.8],[277.0,-25.4],[273.4,-21.1]],[[290.7,-44.5],[291.0,-40.6],[285.7,-29.9],[281.4,-27.0],[277.0,-25.4]],[[298.8,-41.9],[299.9,-35.3],[299.0,-26.3],[294.2,-24.9],[291.3,-24.5],[288.9,-25.3],[283.8,-26.3],[281.4,-27.0],[275.2,-29.8],[271.5,-30.4],[276.0,-34.4],[285.7,-29.9],[286.7,-27.7],[283.8,-26.3],[286.2,-21.7],[287.4,-21.0],[289.4,-19.0],[290.4,-17.8],[290.4,-16.0]],[[286.2,-21.7],[284.4,-21.1],[283.5,-22.7],[283.8,-26.3]],[[239.7,-26.1],[240.1,-22.6],[241.4,-19.8]],[[240.1,-22.6],[245.3,-25.6],[247.4,-26.4],[249.0,-28.2],[252.5,-34.3],[253.0,-38.0],[253.6,-42.4],[258.0,-43.2],[264.3,-43.0],[266.9,-40.1],[265.6,-39.0],[263.4,-37.1]],[[14.7,-29.4],[357.2,-28.1],[349.7,-32.5],[353.2,-37.8]],[[278.8,-8.2],[281.8,-4.7],[280.6,-9.1],[277.3,-14.6],[278.8,-8.2]],[[236.5,15.4],[235.4,19.7],[237.2,18.1],[239.1,15.7],[236.5,15.4],[233.7,10.5],[236.1,6.4],[237.7,4.5],[243.6,-3.7]],[[257.6,-15.7],[264.4,-15.4],[269.8,-9.8],[270.8,-8.2],[275.3,-2.9],[284.1,4.2]],[[152.0,-0.4],[148.1,-8.1],[157.4,-2.7],[157.6,-0.6]],[[84.4,21.1],[69.0,16.5],[67.2,15.9],[64.9,15.6],[65.7,17.5],[67.2,19.2],[81.6,28.6]],[[64.9,15.6],[60.2,12.5],[51.8,9.7],[60.8,6.0]],[[51.8,9.7],[51.2,9.0],[54.2,0.4]],[[272.8,-46.0],[276.7,-46.0],[277.2,-49.1]],[[28.3,29.6],[32.4,35.0],[34.3,33.8],[28.3,29.6]],[[252.2,-69.0],[238.8,-63.4],[229.7,-68.7],[252.2,-69.0]],[[334.6,-60.3],[349.4,-58.2],[7.9,-63.0],[5.0,-64.9],[360.0,-65.6],[336.8,-65.0],[334.6,-60.3]],[[183.9,57.0],[165.9,61.8],[165.5,56.4],[178.5,53.7],[183.9,57.0],[193.5,56.0],[201.0,54.9],[206.9,49.3]],[[178.5,53.7],[176.5,47.8],[169.6,33.1],[169.5,31.5]],[[176.5,47.8],[167.4,44.5],[155.6,41.5]],[[167.4,44.5],[154.3,42.9]],[[165.9,61.8],[142.9,63.1],[127.6,60.7],[147.7,59.0],[165.5,56.4]],[[165.5,56.4],[148.0,54.1],[143.2,51.7],[134.8,48.0]],[[135.9,47.2],[143.2,51.7]],[[236.0,77.8],[244.4,75.8],[230.2,71.8],[222.7,74.2],[236.0,77.8],[251.5,82.0],[263.1,86.6],[38.0,89.3]],[[131.2,-54.7],[140.5,-55.0],[149.2,-54.6],[161.7,-49.4],[153.7,-42.1],[142.7,-40.5],[137.0,-43.4],[122.4,-47.3]],[[176.5,6.5],[177.7,1.8],[185.0,-0.7],[190.4,-1.4],[197.5,-5.5],[201.3,-11.2],[214.0,-6.0],[220.8,-5.7]],[[195.5,11.0],[193.9,3.4],[190.4,-1.4]],[[197.5,-5.5],[203.7,-0.6],[210.4,1.5],[221.6,1.9]],[[135.6,-66.4],[126.4,-66.1],[122.0,-68.6],[109.2,-68.0],[107.2,-70.5],[122.0,-68.6],[135.6,-66.4]],[[289.1,21.4],[292.2,24.7],[298.4,24.1],[300.3,27.8],[303.9,27.8]]],"constellations":[[12.5,41.1,"仙女座"],[156.8,-31.1,"唧筒座"],[245.1,-78.7,"天燕座"],[334.2,-7.8,"寶瓶座"],[291.4,3.1,"天鷹座"],[261.3,-55.5,"天壇座"],[31.8,23.5,"白羊座"],[76.6,41.2,"御夫座"],[218.0,30.4,"牧夫座"],[70.1,-41.9,"雕具座"],[73.5,66.3,"鹿豹座"],[131.2,18.2,"巨蟹座"],[194.0,38.3,"獵犬座"],[105.8,-23.8,"大犬座"],[111.8,8.3,"小犬座"],[316.5,-17.2,"摩羯座"],[139.3,-59.3,"船底座"],[14.2,60.7,"仙后座"],[205.0,-53.5,"半人馬座"],[319.6,62.6,"仙王座"],[34.8,-3.0,"鯨魚座"],[158.9,-78.6,"蝘蜒座"],[230.8,-59.3,"圓規座"],[87.7,-35.8,"天鴿座"],[198.0,27.9,"后髮座"],[287.1,-40.5,"南冕座"],[235.7,26.3,"北冕座"],[182.5,-22.6,"烏鴉座"],[171.2,-17.7,"巨爵座"],[183.8,-58.7,"南十字座"],[305.6,40.3,"天鵝座"],[309.4,14.6,"海豚座"],[76.4,-57.5,"劍魚座"],[257.2,65.7,"天龍座"],[318.6,10.0,"小馬座"],[56.7,-23.2,"波江座"],[42.3,-32.4,"天爐座"],[106.0,20.6,"雙子座"],[337.4,-43.7,"天鶴座"],[255.1,30.9,"武仙座"],[40.2,-54.5,"時鐘座"],[152.6,-12.4,"長蛇座"],[35.4,-68.7,"水蛇座"],[311.0,-51.9,"印第安座"],[335.3,46.5,"蠍虎座"],[155.0,19.8,"獅子座"],[151.9,35.2,"小獅座"],[83.2,-17.8,"天兔座"],[233.9,-14.8,"天秤座"],[233.8,-41.2,"豺狼座"],[125.7,43.2,"天貓座"],[281.2,37.6,"天琴座"],[83.0,-76.3,"山案座"],[312.5,-33.8,"顯微鏡座"],[102.0,2.4,"麒麟座"],[189.3,-69.1,"蒼蠅座"],[240.8,-49.2,"矩尺座"],[341.5,-81.4,"南極座"],[249.3,-10.6,"蛇夫座"],[81.3,6.3,"獵戶座"],[302.2,-66.2,"孔雀座"],[341.6,23.6,"飛馬座"],[47.4,44.9,"英仙座"],[16.5,-46.7,"鳳凰座"],[87.5,-56.2,"繪架座"],[12.2,7.6,"雙魚座"],[337.9,-32.3,"南魚座"],[116.0,-29.0,"船尾座"],[130.0,-35.3,"羅盤座"],[63.6,-62.5,"網罟座"],[296.8,18.5,"天箭座"],[286.7,-27.7,"人馬座"],[252.5,-34.3,"天蠍座"],[357.2,-28.1,"玉夫座"],[278.8,-8.2,"盾牌座"],[270.8,-8.2,"巨蛇座"],[270.8,-8.2,"巨蛇座"],[152.0,-0.4,"六分儀座"],[64.9,15.6,"金牛座"],[276.7,-46.0,"望遠鏡座"],[28.3,29.6,"三角座"],[252.2,-69.0,"南三角座"],[349.4,-58.2,"杜鵑座"],[165.5,56.4,"大熊座"],[236.0,77.8,"小熊座"],[140.5,-55.0,"船帆座"],[197.5,-5.5,"處女座"],[122.0,-68.6,"飛鱼座"],[298.4,24.1,"狐狸座"]],"names":[[101.29,-16.72,"天狼星",-1.44],[95.99,-52.7,"老人星",-0.62],[213.92,19.18,"大角星",-0.05],[219.9,-60.83,"南門二",-0.01],[279.23,38.78,"織女一",0.03],[79.17,46.0,"五車二",0.08],[78.63,-8.2,"參宿七",0.18],[114.83,5.22,"南河三",0.4],[24.43,-57.24,"水委一",0.45],[88.79,7.41,"參宿四",0.45],[210.96,-60.37,"馬腹一",0.61],[297.7,8.87,"河鼓二",0.76],[186.65,-63.1,"十字架二",0.77],[68.98,16.51,"畢宿五",0.87],[201.3,-11.16,"角宿一",0.98],[247.35,-26.43,"心宿二",1.06],[116.33,28.03,"北河三",1.16],[344.41,-29.62,"北落師門",1.17],[191.93,-59.69,"十字架三",1.25],[310.36,45.28,"天津四",1.25],[152.09,11.97,"軒轅十四",1.36],[104.66,-28.97,"弧矢七",1.5]]}
