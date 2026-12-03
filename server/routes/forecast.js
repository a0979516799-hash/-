/**
 * ========================================================
 * 各油種淡旺季與耗量 AI 預測 API (Holt-Winters 乘法季節性模型)
 * 支援 5 大現役油種：T-2227 (8%)、B-1823 (12%)、T-1206 (15%)、P-1213 (15%)、XF-5010 (20% 複合主劑)
 * (T2227+YT5355 已依廠內規範停用移除)
 * ========================================================
 */
const express = require('express');
const router = express.Router();
const db = require('../config/database');

const BASE_EMULSION_PER_TON = 65.0;

const OIL_META = {
  'T-2227':  { code: 'T-2227',  name: '紡絲助劑 T-2227',  concPct: 8,  isCompound: false, leadTime: 4, minSS: 250, color: '#06b6d4' },
  'B-1823':  { code: 'B-1823',  name: '紡絲助劑 B-1823',  concPct: 12, isCompound: false, leadTime: 5, minSS: 150, color: '#3b82f6' },
  'T-1206':  { code: 'T-1206',  name: '紡絲助劑 T-1206',  concPct: 15, isCompound: false, leadTime: 5, minSS: 250, color: '#f59e0b' },
  'P-1213':  { code: 'P-1213',  name: '紡絲助劑 P-1213',  concPct: 15, isCompound: false, leadTime: 5, minSS: 200, color: '#10b981' },
  'XF-5010': { code: 'XF-5010', name: '紡絲助劑 XF-5010', concPct: 20, isCompound: false,  leadTime: 7, minSS: 80,  color: '#a855f7' }
};

const PER_OIL_BASELINE = {"months": ["2021-01", "2021-02", "2021-03", "2021-04", "2021-05", "2021-06", "2021-07", "2021-08", "2021-09", "2021-10", "2021-11", "2021-12", "2022-01", "2022-02", "2022-03", "2022-04", "2022-05", "2022-06", "2022-07", "2022-08", "2022-09", "2022-10", "2022-11", "2022-12", "2023-01", "2023-02", "2023-03", "2023-04", "2023-05", "2023-06", "2023-07", "2023-08", "2023-09", "2023-10", "2023-11", "2023-12", "2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06", "2024-07", "2024-08", "2024-09", "2024-10", "2024-11", "2024-12", "2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06", "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"], "oils": {"T-2227": {"code": "T-2227", "name": "紡絲助劑 T-2227", "concPct": 8, "isCompound": false, "leadTime": 4, "minSS": 250, "color": "#06b6d4", "kgPerTon": 5.2, "totalDoffCount": 635944, "totalOilKg": 138104, "history": [{"month": "2021-01", "doffCount": 392, "weightTon": 20.45, "oilKg": 106}, {"month": "2021-02", "doffCount": 43, "weightTon": 0.8, "oilKg": 4}, {"month": "2021-03", "doffCount": 1431, "weightTon": 21.37, "oilKg": 111}, {"month": "2021-04", "doffCount": 5356, "weightTon": 157.13, "oilKg": 817}, {"month": "2021-05", "doffCount": 7677, "weightTon": 228.29, "oilKg": 1187}, {"month": "2021-06", "doffCount": 8157, "weightTon": 224.3, "oilKg": 1166}, {"month": "2021-07", "doffCount": 6692, "weightTon": 258.22, "oilKg": 1343}, {"month": "2021-08", "doffCount": 4201, "weightTon": 103.49, "oilKg": 538}, {"month": "2021-09", "doffCount": 3802, "weightTon": 102.02, "oilKg": 531}, {"month": "2021-10", "doffCount": 4621, "weightTon": 114.24, "oilKg": 594}, {"month": "2021-11", "doffCount": 5871, "weightTon": 152.96, "oilKg": 795}, {"month": "2021-12", "doffCount": 3176, "weightTon": 82.13, "oilKg": 427}, {"month": "2022-01", "doffCount": 4987, "weightTon": 80.48, "oilKg": 418}, {"month": "2022-02", "doffCount": 4550, "weightTon": 95.48, "oilKg": 496}, {"month": "2022-03", "doffCount": 3871, "weightTon": 76.44, "oilKg": 397}, {"month": "2022-04", "doffCount": 2588, "weightTon": 56.77, "oilKg": 295}, {"month": "2022-05", "doffCount": 3386, "weightTon": 86.62, "oilKg": 450}, {"month": "2022-06", "doffCount": 1217, "weightTon": 34.5, "oilKg": 179}, {"month": "2022-07", "doffCount": 3552, "weightTon": 114.12, "oilKg": 593}, {"month": "2022-08", "doffCount": 1709, "weightTon": 40.18, "oilKg": 209}, {"month": "2022-09", "doffCount": 2520, "weightTon": 21.86, "oilKg": 114}, {"month": "2022-10", "doffCount": 378, "weightTon": 3.79, "oilKg": 20}, {"month": "2022-11", "doffCount": 625, "weightTon": 6.05, "oilKg": 31}, {"month": "2022-12", "doffCount": 588, "weightTon": 7.38, "oilKg": 38}, {"month": "2023-01", "doffCount": 792, "weightTon": 20.42, "oilKg": 106}, {"month": "2023-02", "doffCount": 2320, "weightTon": 38.61, "oilKg": 201}, {"month": "2023-03", "doffCount": 3143, "weightTon": 40.45, "oilKg": 210}, {"month": "2023-04", "doffCount": 4319, "weightTon": 108.52, "oilKg": 564}, {"month": "2023-05", "doffCount": 1577, "weightTon": 27.98, "oilKg": 145}, {"month": "2023-06", "doffCount": 3333, "weightTon": 101.29, "oilKg": 527}, {"month": "2023-07", "doffCount": 7482, "weightTon": 303.98, "oilKg": 1581}, {"month": "2023-08", "doffCount": 8174, "weightTon": 357.72, "oilKg": 1860}, {"month": "2023-09", "doffCount": 7889, "weightTon": 347.83, "oilKg": 1809}, {"month": "2023-10", "doffCount": 15143, "weightTon": 611.98, "oilKg": 3182}, {"month": "2023-11", "doffCount": 11093, "weightTon": 466.2, "oilKg": 2424}, {"month": "2023-12", "doffCount": 15789, "weightTon": 719.2, "oilKg": 3740}, {"month": "2024-01", "doffCount": 15927, "weightTon": 664.96, "oilKg": 3458}, {"month": "2024-02", "doffCount": 10115, "weightTon": 401.6, "oilKg": 2088}, {"month": "2024-03", "doffCount": 14904, "weightTon": 685.11, "oilKg": 3563}, {"month": "2024-04", "doffCount": 15194, "weightTon": 636.48, "oilKg": 3310}, {"month": "2024-05", "doffCount": 13103, "weightTon": 538.33, "oilKg": 2799}, {"month": "2024-06", "doffCount": 13313, "weightTon": 608.56, "oilKg": 3165}, {"month": "2024-07", "doffCount": 14879, "weightTon": 579.43, "oilKg": 3013}, {"month": "2024-08", "doffCount": 13346, "weightTon": 676.11, "oilKg": 3516}, {"month": "2024-09", "doffCount": 19335, "weightTon": 805.74, "oilKg": 4190}, {"month": "2024-10", "doffCount": 20153, "weightTon": 910.3, "oilKg": 4734}, {"month": "2024-11", "doffCount": 20105, "weightTon": 882.3, "oilKg": 4588}, {"month": "2024-12", "doffCount": 18848, "weightTon": 752.22, "oilKg": 3912}, {"month": "2025-01", "doffCount": 8818, "weightTon": 382.77, "oilKg": 1990}, {"month": "2025-02", "doffCount": 9949, "weightTon": 382.59, "oilKg": 1989}, {"month": "2025-03", "doffCount": 8752, "weightTon": 336.09, "oilKg": 1748}, {"month": "2025-04", "doffCount": 9559, "weightTon": 437.41, "oilKg": 2275}, {"month": "2025-05", "doffCount": 10927, "weightTon": 488.06, "oilKg": 2538}, {"month": "2025-06", "doffCount": 12507, "weightTon": 560.54, "oilKg": 2915}, {"month": "2025-07", "doffCount": 13064, "weightTon": 618.75, "oilKg": 3218}, {"month": "2025-08", "doffCount": 14200, "weightTon": 599.6, "oilKg": 3118}, {"month": "2025-09", "doffCount": 12147, "weightTon": 639.44, "oilKg": 3325}, {"month": "2025-10", "doffCount": 15549, "weightTon": 746.2, "oilKg": 3880}, {"month": "2025-11", "doffCount": 13441, "weightTon": 692.69, "oilKg": 3602}, {"month": "2025-12", "doffCount": 14091, "weightTon": 701.58, "oilKg": 3648}, {"month": "2026-01", "doffCount": 14400, "weightTon": 689.54, "oilKg": 3586}, {"month": "2026-02", "doffCount": 3421, "weightTon": 151.5, "oilKg": 788}, {"month": "2026-03", "doffCount": 10351, "weightTon": 510.56, "oilKg": 2655}, {"month": "2026-04", "doffCount": 11278, "weightTon": 475.54, "oilKg": 2473}, {"month": "2026-05", "doffCount": 13209, "weightTon": 640.01, "oilKg": 3328}, {"month": "2026-06", "doffCount": 15411, "weightTon": 695.19, "oilKg": 3615}, {"month": "2026-07", "doffCount": 15360, "weightTon": 702.52, "oilKg": 3653}, {"month": "2026-08", "doffCount": 14845, "weightTon": 710.29, "oilKg": 3694}, {"month": "2026-09", "doffCount": 18508, "weightTon": 794.79, "oilKg": 4133}, {"month": "2026-10", "doffCount": 16258, "weightTon": 732.93, "oilKg": 3811}, {"month": "2026-11", "doffCount": 8233, "weightTon": 495.7, "oilKg": 2578}]}, "B-1823": {"code": "B-1823", "name": "紡絲助劑 B-1823", "concPct": 12, "isCompound": false, "leadTime": 5, "minSS": 150, "color": "#3b82f6", "kgPerTon": 7.8, "totalDoffCount": 396907, "totalOilKg": 135761, "history": [{"month": "2021-01", "doffCount": 9202, "weightTon": 343.04, "oilKg": 2676}, {"month": "2021-02", "doffCount": 10260, "weightTon": 398.15, "oilKg": 3106}, {"month": "2021-03", "doffCount": 9419, "weightTon": 416.86, "oilKg": 3252}, {"month": "2021-04", "doffCount": 10529, "weightTon": 455.92, "oilKg": 3556}, {"month": "2021-05", "doffCount": 10019, "weightTon": 459.59, "oilKg": 3585}, {"month": "2021-06", "doffCount": 10424, "weightTon": 479.46, "oilKg": 3740}, {"month": "2021-07", "doffCount": 12907, "weightTon": 591.84, "oilKg": 4616}, {"month": "2021-08", "doffCount": 8318, "weightTon": 351.19, "oilKg": 2739}, {"month": "2021-09", "doffCount": 7076, "weightTon": 316.57, "oilKg": 2469}, {"month": "2021-10", "doffCount": 10028, "weightTon": 395.73, "oilKg": 3087}, {"month": "2021-11", "doffCount": 10107, "weightTon": 423.24, "oilKg": 3301}, {"month": "2021-12", "doffCount": 10096, "weightTon": 415.09, "oilKg": 3238}, {"month": "2022-01", "doffCount": 8577, "weightTon": 385.28, "oilKg": 3005}, {"month": "2022-02", "doffCount": 6126, "weightTon": 299.3, "oilKg": 2335}, {"month": "2022-03", "doffCount": 10057, "weightTon": 449.15, "oilKg": 3503}, {"month": "2022-04", "doffCount": 10982, "weightTon": 477.88, "oilKg": 3727}, {"month": "2022-05", "doffCount": 9543, "weightTon": 432.59, "oilKg": 3374}, {"month": "2022-06", "doffCount": 7241, "weightTon": 300.34, "oilKg": 2343}, {"month": "2022-07", "doffCount": 11435, "weightTon": 470.75, "oilKg": 3672}, {"month": "2022-08", "doffCount": 13494, "weightTon": 565.48, "oilKg": 4411}, {"month": "2022-09", "doffCount": 7971, "weightTon": 272.07, "oilKg": 2122}, {"month": "2022-10", "doffCount": 6724, "weightTon": 299.06, "oilKg": 2333}, {"month": "2022-11", "doffCount": 5901, "weightTon": 225.57, "oilKg": 1759}, {"month": "2022-12", "doffCount": 5581, "weightTon": 287.47, "oilKg": 2242}, {"month": "2023-01", "doffCount": 4050, "weightTon": 158.85, "oilKg": 1239}, {"month": "2023-02", "doffCount": 6312, "weightTon": 209.44, "oilKg": 1634}, {"month": "2023-03", "doffCount": 5818, "weightTon": 281.67, "oilKg": 2197}, {"month": "2023-04", "doffCount": 5134, "weightTon": 284.4, "oilKg": 2218}, {"month": "2023-05", "doffCount": 4520, "weightTon": 210.18, "oilKg": 1639}, {"month": "2023-06", "doffCount": 2616, "weightTon": 103.17, "oilKg": 805}, {"month": "2023-07", "doffCount": 768, "weightTon": 18.53, "oilKg": 145}, {"month": "2023-08", "doffCount": 3136, "weightTon": 148.64, "oilKg": 1159}, {"month": "2023-09", "doffCount": 4714, "weightTon": 256.85, "oilKg": 2003}, {"month": "2023-10", "doffCount": 3082, "weightTon": 133, "oilKg": 1037}, {"month": "2023-11", "doffCount": 1137, "weightTon": 54.31, "oilKg": 424}, {"month": "2023-12", "doffCount": 4106, "weightTon": 125.81, "oilKg": 981}, {"month": "2024-01", "doffCount": 2323, "weightTon": 115.63, "oilKg": 902}, {"month": "2024-02", "doffCount": 1846, "weightTon": 94.81, "oilKg": 740}, {"month": "2024-03", "doffCount": 4679, "weightTon": 232.93, "oilKg": 1817}, {"month": "2024-04", "doffCount": 7504, "weightTon": 315.52, "oilKg": 2461}, {"month": "2024-05", "doffCount": 6987, "weightTon": 222.63, "oilKg": 1737}, {"month": "2024-06", "doffCount": 2259, "weightTon": 90.63, "oilKg": 707}, {"month": "2024-07", "doffCount": 2858, "weightTon": 155.69, "oilKg": 1214}, {"month": "2024-08", "doffCount": 4307, "weightTon": 213.05, "oilKg": 1662}, {"month": "2024-09", "doffCount": 3434, "weightTon": 177.51, "oilKg": 1385}, {"month": "2024-10", "doffCount": 4149, "weightTon": 141.59, "oilKg": 1104}, {"month": "2024-11", "doffCount": 3229, "weightTon": 130.16, "oilKg": 1015}, {"month": "2024-12", "doffCount": 2068, "weightTon": 69.8, "oilKg": 544}, {"month": "2025-01", "doffCount": 8548, "weightTon": 360.69, "oilKg": 2813}, {"month": "2025-02", "doffCount": 5682, "weightTon": 315.35, "oilKg": 2460}, {"month": "2025-03", "doffCount": 6914, "weightTon": 347.54, "oilKg": 2711}, {"month": "2025-04", "doffCount": 5777, "weightTon": 270.5, "oilKg": 2110}, {"month": "2025-05", "doffCount": 2576, "weightTon": 129.34, "oilKg": 1009}, {"month": "2025-06", "doffCount": 3152, "weightTon": 121.37, "oilKg": 947}, {"month": "2025-07", "doffCount": 1112, "weightTon": 57.59, "oilKg": 449}, {"month": "2025-08", "doffCount": 2854, "weightTon": 106.7, "oilKg": 832}, {"month": "2025-09", "doffCount": 4091, "weightTon": 159.97, "oilKg": 1248}, {"month": "2025-10", "doffCount": 3914, "weightTon": 141.12, "oilKg": 1101}, {"month": "2025-11", "doffCount": 3317, "weightTon": 164.82, "oilKg": 1286}, {"month": "2025-12", "doffCount": 2117, "weightTon": 99.41, "oilKg": 775}, {"month": "2026-01", "doffCount": 5156, "weightTon": 250.65, "oilKg": 1955}, {"month": "2026-02", "doffCount": 1309, "weightTon": 62.1, "oilKg": 484}, {"month": "2026-03", "doffCount": 3243, "weightTon": 165.99, "oilKg": 1295}, {"month": "2026-04", "doffCount": 4049, "weightTon": 209.65, "oilKg": 1635}, {"month": "2026-05", "doffCount": 2658, "weightTon": 129.74, "oilKg": 1012}, {"month": "2026-06", "doffCount": 3711, "weightTon": 183.33, "oilKg": 1430}, {"month": "2026-07", "doffCount": 2922, "weightTon": 129.36, "oilKg": 1009}, {"month": "2026-08", "doffCount": 3167, "weightTon": 118.65, "oilKg": 925}, {"month": "2026-09", "doffCount": 1588, "weightTon": 59.05, "oilKg": 461}, {"month": "2026-10", "doffCount": 1418, "weightTon": 72.87, "oilKg": 568}, {"month": "2026-11", "doffCount": 4579, "weightTon": 293.07, "oilKg": 2286}]}, "T-1206": {"code": "T-1206", "name": "紡絲助劑 T-1206", "concPct": 15, "isCompound": false, "leadTime": 5, "minSS": 250, "color": "#f59e0b", "kgPerTon": 9.75, "totalDoffCount": 256631, "totalOilKg": 40850, "history": [{"month": "2021-01", "doffCount": 8629, "weightTon": 85.17, "oilKg": 830}, {"month": "2021-02", "doffCount": 4388, "weightTon": 45.16, "oilKg": 440}, {"month": "2021-03", "doffCount": 5008, "weightTon": 93.12, "oilKg": 908}, {"month": "2021-04", "doffCount": 2980, "weightTon": 40.55, "oilKg": 395}, {"month": "2021-05", "doffCount": 4969, "weightTon": 91.27, "oilKg": 890}, {"month": "2021-06", "doffCount": 3794, "weightTon": 86.56, "oilKg": 844}, {"month": "2021-07", "doffCount": 6689, "weightTon": 81.24, "oilKg": 792}, {"month": "2021-08", "doffCount": 4646, "weightTon": 72.26, "oilKg": 705}, {"month": "2021-09", "doffCount": 8790, "weightTon": 128.95, "oilKg": 1257}, {"month": "2021-10", "doffCount": 4311, "weightTon": 85.7, "oilKg": 836}, {"month": "2021-11", "doffCount": 3491, "weightTon": 39.33, "oilKg": 383}, {"month": "2021-12", "doffCount": 5481, "weightTon": 61.36, "oilKg": 598}, {"month": "2022-01", "doffCount": 6515, "weightTon": 109.55, "oilKg": 1068}, {"month": "2022-02", "doffCount": 4881, "weightTon": 70.37, "oilKg": 686}, {"month": "2022-03", "doffCount": 4373, "weightTon": 48.31, "oilKg": 471}, {"month": "2022-04", "doffCount": 6496, "weightTon": 64.28, "oilKg": 627}, {"month": "2022-05", "doffCount": 5966, "weightTon": 77.35, "oilKg": 754}, {"month": "2022-06", "doffCount": 1844, "weightTon": 35.76, "oilKg": 349}, {"month": "2022-07", "doffCount": 4628, "weightTon": 83.45, "oilKg": 814}, {"month": "2022-08", "doffCount": 2461, "weightTon": 38.99, "oilKg": 380}, {"month": "2022-09", "doffCount": 2664, "weightTon": 42.74, "oilKg": 417}, {"month": "2022-10", "doffCount": 4284, "weightTon": 61.27, "oilKg": 597}, {"month": "2022-11", "doffCount": 3369, "weightTon": 48.83, "oilKg": 476}, {"month": "2022-12", "doffCount": 579, "weightTon": 7.26, "oilKg": 71}, {"month": "2023-01", "doffCount": 2905, "weightTon": 44.85, "oilKg": 437}, {"month": "2023-02", "doffCount": 708, "weightTon": 6.41, "oilKg": 62}, {"month": "2023-03", "doffCount": 4896, "weightTon": 98.18, "oilKg": 957}, {"month": "2023-04", "doffCount": 1599, "weightTon": 39.88, "oilKg": 389}, {"month": "2023-05", "doffCount": 3163, "weightTon": 33.45, "oilKg": 326}, {"month": "2023-06", "doffCount": 182, "weightTon": 1.01, "oilKg": 10}, {"month": "2023-07", "doffCount": 2823, "weightTon": 42.69, "oilKg": 416}, {"month": "2023-08", "doffCount": 3927, "weightTon": 51.77, "oilKg": 505}, {"month": "2023-09", "doffCount": 5231, "weightTon": 63.97, "oilKg": 624}, {"month": "2023-10", "doffCount": 1743, "weightTon": 38.77, "oilKg": 378}, {"month": "2023-11", "doffCount": 6672, "weightTon": 131.62, "oilKg": 1283}, {"month": "2023-12", "doffCount": 3076, "weightTon": 61.52, "oilKg": 600}, {"month": "2024-01", "doffCount": 4203, "weightTon": 59.76, "oilKg": 583}, {"month": "2024-02", "doffCount": 621, "weightTon": 2.28, "oilKg": 22}, {"month": "2024-03", "doffCount": 6514, "weightTon": 90.7, "oilKg": 884}, {"month": "2024-04", "doffCount": 2355, "weightTon": 21.87, "oilKg": 213}, {"month": "2024-05", "doffCount": 5697, "weightTon": 95.17, "oilKg": 928}, {"month": "2024-06", "doffCount": 5000, "weightTon": 98.75, "oilKg": 963}, {"month": "2024-07", "doffCount": 3919, "weightTon": 64.35, "oilKg": 627}, {"month": "2024-08", "doffCount": 2302, "weightTon": 37.52, "oilKg": 366}, {"month": "2024-09", "doffCount": 799, "weightTon": 8.32, "oilKg": 81}, {"month": "2024-10", "doffCount": 3935, "weightTon": 62.56, "oilKg": 610}, {"month": "2024-11", "doffCount": 4473, "weightTon": 87.54, "oilKg": 854}, {"month": "2024-12", "doffCount": 4515, "weightTon": 93.9, "oilKg": 916}, {"month": "2025-01", "doffCount": 4013, "weightTon": 89.6, "oilKg": 874}, {"month": "2025-02", "doffCount": 3009, "weightTon": 51.64, "oilKg": 503}, {"month": "2025-03", "doffCount": 2454, "weightTon": 42.23, "oilKg": 412}, {"month": "2025-04", "doffCount": 1184, "weightTon": 16.9, "oilKg": 165}, {"month": "2025-05", "doffCount": 2621, "weightTon": 43.84, "oilKg": 427}, {"month": "2025-06", "doffCount": 2461, "weightTon": 22.96, "oilKg": 224}, {"month": "2025-07", "doffCount": 2771, "weightTon": 60.36, "oilKg": 589}, {"month": "2025-08", "doffCount": 1112, "weightTon": 19.23, "oilKg": 187}, {"month": "2025-09", "doffCount": 957, "weightTon": 24.13, "oilKg": 235}, {"month": "2025-10", "doffCount": 3230, "weightTon": 43.47, "oilKg": 424}, {"month": "2025-11", "doffCount": 3618, "weightTon": 58.09, "oilKg": 566}, {"month": "2025-12", "doffCount": 7040, "weightTon": 137.69, "oilKg": 1342}, {"month": "2026-01", "doffCount": 2765, "weightTon": 54.36, "oilKg": 530}, {"month": "2026-02", "doffCount": 378, "weightTon": 7.81, "oilKg": 76}, {"month": "2026-03", "doffCount": 5322, "weightTon": 122.1, "oilKg": 1190}, {"month": "2026-04", "doffCount": 5922, "weightTon": 128.66, "oilKg": 1254}, {"month": "2026-05", "doffCount": 5403, "weightTon": 134.57, "oilKg": 1312}, {"month": "2026-06", "doffCount": 1519, "weightTon": 31.97, "oilKg": 312}, {"month": "2026-07", "doffCount": 606, "weightTon": 5.6, "oilKg": 55}, {"month": "2026-08", "doffCount": 1559, "weightTon": 29.28, "oilKg": 285}, {"month": "2026-09", "doffCount": 1084, "weightTon": 19.94, "oilKg": 194}, {"month": "2026-10", "doffCount": 4105, "weightTon": 91.43, "oilKg": 891}, {"month": "2026-11", "doffCount": 1004, "weightTon": 18.55, "oilKg": 181}]}, "P-1213": {"code": "P-1213", "name": "紡絲助劑 P-1213", "concPct": 15, "isCompound": false, "leadTime": 5, "minSS": 200, "color": "#10b981", "kgPerTon": 9.75, "totalDoffCount": 36905, "totalOilKg": 6679, "history": [{"month": "2021-01", "doffCount": 76, "weightTon": 1.42, "oilKg": 14}, {"month": "2021-02", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-03", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-04", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-05", "doffCount": 263, "weightTon": 3.63, "oilKg": 35}, {"month": "2021-06", "doffCount": 536, "weightTon": 6.7, "oilKg": 65}, {"month": "2021-07", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-08", "doffCount": 815, "weightTon": 8.72, "oilKg": 85}, {"month": "2021-09", "doffCount": 240, "weightTon": 3.23, "oilKg": 31}, {"month": "2021-10", "doffCount": 424, "weightTon": 5.29, "oilKg": 52}, {"month": "2021-11", "doffCount": 1678, "weightTon": 28.86, "oilKg": 281}, {"month": "2021-12", "doffCount": 1404, "weightTon": 23.35, "oilKg": 228}, {"month": "2022-01", "doffCount": 1474, "weightTon": 24.94, "oilKg": 243}, {"month": "2022-02", "doffCount": 1353, "weightTon": 24.5, "oilKg": 239}, {"month": "2022-03", "doffCount": 1281, "weightTon": 24.15, "oilKg": 235}, {"month": "2022-04", "doffCount": 1694, "weightTon": 30.3, "oilKg": 295}, {"month": "2022-05", "doffCount": 4051, "weightTon": 53.14, "oilKg": 518}, {"month": "2022-06", "doffCount": 1620, "weightTon": 22.22, "oilKg": 217}, {"month": "2022-07", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-08", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-09", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-10", "doffCount": 3095, "weightTon": 58.91, "oilKg": 574}, {"month": "2022-11", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-12", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-01", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-02", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-03", "doffCount": 29, "weightTon": 0.06, "oilKg": 1}, {"month": "2023-04", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-05", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-06", "doffCount": 64, "weightTon": 0.72, "oilKg": 7}, {"month": "2023-07", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-08", "doffCount": 233, "weightTon": 0.88, "oilKg": 9}, {"month": "2023-09", "doffCount": 331, "weightTon": 4.71, "oilKg": 46}, {"month": "2023-10", "doffCount": 1343, "weightTon": 23.44, "oilKg": 229}, {"month": "2023-11", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-12", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-01", "doffCount": 81, "weightTon": 0.98, "oilKg": 10}, {"month": "2024-02", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-03", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-04", "doffCount": 89, "weightTon": 0.84, "oilKg": 8}, {"month": "2024-05", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-06", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-07", "doffCount": 69, "weightTon": 0.95, "oilKg": 9}, {"month": "2024-08", "doffCount": 137, "weightTon": 1.16, "oilKg": 11}, {"month": "2024-09", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-10", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-11", "doffCount": 207, "weightTon": 2.81, "oilKg": 27}, {"month": "2024-12", "doffCount": 985, "weightTon": 11.8, "oilKg": 115}, {"month": "2025-01", "doffCount": 1016, "weightTon": 11.38, "oilKg": 111}, {"month": "2025-02", "doffCount": 333, "weightTon": 7.01, "oilKg": 68}, {"month": "2025-03", "doffCount": 262, "weightTon": 4.62, "oilKg": 45}, {"month": "2025-04", "doffCount": 903, "weightTon": 23.94, "oilKg": 233}, {"month": "2025-05", "doffCount": 1456, "weightTon": 42.8, "oilKg": 417}, {"month": "2025-06", "doffCount": 4, "weightTon": 0, "oilKg": 0}, {"month": "2025-07", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2025-08", "doffCount": 267, "weightTon": 3.06, "oilKg": 30}, {"month": "2025-09", "doffCount": 769, "weightTon": 22.68, "oilKg": 221}, {"month": "2025-10", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2025-11", "doffCount": 1053, "weightTon": 28.99, "oilKg": 283}, {"month": "2025-12", "doffCount": 568, "weightTon": 14.8, "oilKg": 144}, {"month": "2026-01", "doffCount": 399, "weightTon": 9.45, "oilKg": 92}, {"month": "2026-02", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2026-03", "doffCount": 880, "weightTon": 29.73, "oilKg": 290}, {"month": "2026-04", "doffCount": 48, "weightTon": 0.33, "oilKg": 3}, {"month": "2026-05", "doffCount": 2768, "weightTon": 58.31, "oilKg": 569}, {"month": "2026-06", "doffCount": 417, "weightTon": 16.49, "oilKg": 161}, {"month": "2026-07", "doffCount": 470, "weightTon": 11.76, "oilKg": 115}, {"month": "2026-08", "doffCount": 265, "weightTon": 3.33, "oilKg": 32}, {"month": "2026-09", "doffCount": 972, "weightTon": 20.8, "oilKg": 203}, {"month": "2026-10", "doffCount": 327, "weightTon": 5.79, "oilKg": 56}, {"month": "2026-11", "doffCount": 156, "weightTon": 2.23, "oilKg": 22}]}, "XF-5010": {"code": "XF-5010", "name": "紡絲助劑 XF-5010", "concPct": 20, "isCompound": true, "leadTime": 7, "minSS": 80, "color": "#a855f7", "kgPerTon": 13, "totalDoffCount": 49597, "totalOilKg": 7505, "history": [{"month": "2021-01", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-02", "doffCount": 166, "weightTon": 1.05, "oilKg": 14}, {"month": "2021-03", "doffCount": 321, "weightTon": 4.35, "oilKg": 57}, {"month": "2021-04", "doffCount": 164, "weightTon": 1.36, "oilKg": 18}, {"month": "2021-05", "doffCount": 116, "weightTon": 1.07, "oilKg": 14}, {"month": "2021-06", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-07", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-08", "doffCount": 16, "weightTon": 0.17, "oilKg": 2}, {"month": "2021-09", "doffCount": 58, "weightTon": 0.49, "oilKg": 6}, {"month": "2021-10", "doffCount": 87, "weightTon": 0.63, "oilKg": 8}, {"month": "2021-11", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-12", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-01", "doffCount": 550, "weightTon": 3.06, "oilKg": 40}, {"month": "2022-02", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-03", "doffCount": 310, "weightTon": 3.45, "oilKg": 45}, {"month": "2022-04", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-05", "doffCount": 40, "weightTon": 0.38, "oilKg": 5}, {"month": "2022-06", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-07", "doffCount": 119, "weightTon": 0.5, "oilKg": 7}, {"month": "2022-08", "doffCount": 140, "weightTon": 0.81, "oilKg": 11}, {"month": "2022-09", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-10", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-11", "doffCount": 117, "weightTon": 1.54, "oilKg": 20}, {"month": "2022-12", "doffCount": 326, "weightTon": 2.13, "oilKg": 28}, {"month": "2023-01", "doffCount": 65, "weightTon": 0.5, "oilKg": 7}, {"month": "2023-02", "doffCount": 127, "weightTon": 1.81, "oilKg": 24}, {"month": "2023-03", "doffCount": 277, "weightTon": 2.67, "oilKg": 35}, {"month": "2023-04", "doffCount": 504, "weightTon": 1.59, "oilKg": 21}, {"month": "2023-05", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-06", "doffCount": 206, "weightTon": 1.52, "oilKg": 20}, {"month": "2023-07", "doffCount": 141, "weightTon": 1.92, "oilKg": 25}, {"month": "2023-08", "doffCount": 261, "weightTon": 1.83, "oilKg": 24}, {"month": "2023-09", "doffCount": 591, "weightTon": 7.1, "oilKg": 92}, {"month": "2023-10", "doffCount": 194, "weightTon": 1.48, "oilKg": 19}, {"month": "2023-11", "doffCount": 208, "weightTon": 1.95, "oilKg": 25}, {"month": "2023-12", "doffCount": 1077, "weightTon": 8.04, "oilKg": 105}, {"month": "2024-01", "doffCount": 725, "weightTon": 4.23, "oilKg": 55}, {"month": "2024-02", "doffCount": 491, "weightTon": 4.31, "oilKg": 56}, {"month": "2024-03", "doffCount": 387, "weightTon": 4.09, "oilKg": 53}, {"month": "2024-04", "doffCount": 1125, "weightTon": 9.74, "oilKg": 127}, {"month": "2024-05", "doffCount": 51, "weightTon": 0.2, "oilKg": 3}, {"month": "2024-06", "doffCount": 589, "weightTon": 6.16, "oilKg": 80}, {"month": "2024-07", "doffCount": 2299, "weightTon": 28.64, "oilKg": 372}, {"month": "2024-08", "doffCount": 1381, "weightTon": 17.49, "oilKg": 227}, {"month": "2024-09", "doffCount": 1334, "weightTon": 15.75, "oilKg": 205}, {"month": "2024-10", "doffCount": 80, "weightTon": 1.13, "oilKg": 15}, {"month": "2024-11", "doffCount": 150, "weightTon": 1.15, "oilKg": 15}, {"month": "2024-12", "doffCount": 667, "weightTon": 8.15, "oilKg": 106}, {"month": "2025-01", "doffCount": 467, "weightTon": 3.87, "oilKg": 50}, {"month": "2025-02", "doffCount": 1967, "weightTon": 24.47, "oilKg": 318}, {"month": "2025-03", "doffCount": 1138, "weightTon": 14.1, "oilKg": 183}, {"month": "2025-04", "doffCount": 2682, "weightTon": 36.28, "oilKg": 472}, {"month": "2025-05", "doffCount": 1281, "weightTon": 14.84, "oilKg": 193}, {"month": "2025-06", "doffCount": 2055, "weightTon": 26.85, "oilKg": 349}, {"month": "2025-07", "doffCount": 513, "weightTon": 4.11, "oilKg": 53}, {"month": "2025-08", "doffCount": 2734, "weightTon": 35.44, "oilKg": 461}, {"month": "2025-09", "doffCount": 2050, "weightTon": 24.47, "oilKg": 318}, {"month": "2025-10", "doffCount": 1168, "weightTon": 14.86, "oilKg": 193}, {"month": "2025-11", "doffCount": 800, "weightTon": 10.53, "oilKg": 137}, {"month": "2025-12", "doffCount": 2217, "weightTon": 28.39, "oilKg": 369}, {"month": "2026-01", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2026-02", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2026-03", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2026-04", "doffCount": 304, "weightTon": 7.53, "oilKg": 98}, {"month": "2026-05", "doffCount": 1849, "weightTon": 22.11, "oilKg": 287}, {"month": "2026-06", "doffCount": 971, "weightTon": 11.21, "oilKg": 146}, {"month": "2026-07", "doffCount": 3570, "weightTon": 39.11, "oilKg": 508}, {"month": "2026-08", "doffCount": 5296, "weightTon": 61.56, "oilKg": 800}, {"month": "2026-09", "doffCount": 295, "weightTon": 3.49, "oilKg": 45}, {"month": "2026-10", "doffCount": 455, "weightTon": 5.72, "oilKg": 74}, {"month": "2026-11", "doffCount": 2325, "weightTon": 35.77, "oilKg": 465}]}}};

let mssqlOilCache = null;
let mssqlOilCacheTime = 0;

/**
 * 針對單一油種執行 Holt-Winters 季節性分解與未來 6 個月原油需求 (KG) 預測
 */
function forecastSingleOil(meta, historySeries, forecastPeriods = 6) {
  const n = historySeries.length;
  const concRatio = (meta.concPct || 8) / 100.0;

  const parseYM = (str) => {
    const clean = String(str || '').trim().replace(/\//g, '-');
    const m = clean.match(/(\d{4})-(\d{1,2})/);
    if (m) return [parseInt(m[1], 10), parseInt(m[2], 10)];
    return [2026, 11];
  };

  // 1. 計算 1~12 月季節性指數 (Seasonal Indices)
  const mSum = Array(12).fill(0);
  const mCnt = Array(12).fill(0);
  historySeries.forEach((d) => {
    const [, mNum] = parseYM(d.month);
    const mIdx = mNum - 1;
    if (mIdx >= 0 && mIdx < 12 && d.oilKg > 0) {
      mSum[mIdx] += d.oilKg;
      mCnt[mIdx] += 1;
    }
  });

  const rawSeasonal = mSum.map((s, i) => (mCnt[i] > 0 ? s / mCnt[i] : 0));
  const validVals = rawSeasonal.filter(v => v > 0);
  const overallSeasonAvg = validVals.length > 0 ? validVals.reduce((a, b) => a + b, 0) / validVals.length : 1;
  const seasonalIndices = rawSeasonal.map(v => (v > 0 && overallSeasonAvg > 0 ? Number((v / overallSeasonAvg).toFixed(3)) : 1.0));

  // 2. 指數平滑去季節化近期基準水位 (Holt-Winters Level + Damped Trend)，使預測緊貼近期真實開機規模
  const deseasonalized = historySeries.map((d) => {
    const [, mNum] = parseYM(d.month);
    const sIdx = seasonalIndices[mNum - 1] || 1.0;
    return d.oilKg / sIdx;
  });

  const nonZeroDeseas = deseasonalized.filter(v => v > 0);
  let level = nonZeroDeseas.length > 0 ? nonZeroDeseas[0] : 200;
  let trend = 0;
  const alpha = 0.32;
  const beta = 0.08;

  for (let i = 1; i < deseasonalized.length; i++) {
    const val = deseasonalized[i] > 0 ? deseasonalized[i] : level * 0.7;
    const prevLevel = level;
    level = alpha * val + (1 - alpha) * (level + trend);
    trend = beta * (level - prevLevel) + (1 - beta) * trend;
  }

  // 阻尼係數避免單一油種遠期過度發散
  const phi = 0.82;
  const [lastYear, lastMonthNum] = parseYM(historySeries[n - 1]?.month || '2026-11');

  const forecast = [];
  let dampedTrendSum = 0;
  for (let k = 1; k <= forecastPeriods; k++) {
    dampedTrendSum += trend * Math.pow(phi, k);
    let nextMonth = lastMonthNum + k;
    let nextYear = lastYear;
    while (nextMonth > 12) { nextMonth -= 12; nextYear += 1; }
    const monthStr = `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
    const sFactor = seasonalIndices[nextMonth - 1] || 1.0;

    const baseLevel = Math.max(meta.minSS * 0.35, level + dampedTrendSum);
    const predictedOilKg = Math.max(20, Math.round(baseLevel * sFactor));
    const margin = Math.max(5, Math.round(predictedOilKg * 0.08));
    const upperOilKg = predictedOilKg + margin;
    const lowerOilKg = Math.max(10, predictedOilKg - margin);

    // 依各油種專屬乳化濃度 (8% / 12% / 15% / 20%) 反推現場需調配之油水總液量 (KG)
    const emulsionKg = Math.round(predictedOilKg / concRatio);

    // 動態安全庫存 (SS) 與動態再訂購點 (ROP = 日均耗量 × 交期 L + 動態 SS)
    const dailyOilKg = predictedOilKg / 30.0;
    const dynamicSS = Math.max(Math.round(meta.minSS * 0.75), Math.round(meta.minSS * Math.min(1.45, Math.max(0.75, sFactor))));
    const dynamicROP = Math.round(dailyOilKg * meta.leadTime + dynamicSS);

    let seasonTag = '用量平穩';
    if (sFactor >= 1.15) seasonTag = '🔥 旺季高峰';
    else if (sFactor >= 1.06) seasonTag = '📈 旺季增量';
    else if (sFactor <= 0.75) seasonTag = '❄️ 淡季低谷';
    else if (sFactor <= 0.90) seasonTag = '📉 淡季減量';

    forecast.push({
      period: k,
      month: monthStr,
      predictedOilKg,
      lowerOilKg,
      upperOilKg,
      emulsionKg,
      concPct: meta.concPct,
      seasonFactor: sFactor,
      seasonTag,
      dynamicSS,
      dynamicROP
    });
  }

  const peakMonths = seasonalIndices
    .map((v, i) => ({ m: i + 1, v }))
    .filter(x => x.v >= 1.06)
    .sort((a, b) => b.v - a.v)
    .map(x => `${x.m}月`);

  const lowMonths = seasonalIndices
    .map((v, i) => ({ m: i + 1, v }))
    .filter(x => x.v <= 0.90)
    .sort((a, b) => a.v - b.v)
    .map(x => `${x.m}月`);

  return {
    ...meta,
    kgPerTon: Number((BASE_EMULSION_PER_TON * concRatio).toFixed(2)),
    seasonalIndices,
    peakMonths,
    lowMonths,
    forecast
  };
}

router.get('/5years', async (req, res) => {
  const t0 = Date.now();
  try {
    let rawOilMap = null;
    let monthsList = PER_OIL_BASELINE.months;
    let isLiveDb = false;
    let dataSource = '5年各油種落筒與配方基準鏡像 (191 萬筆)';

    // 1. MS SQL 即時聚合 (含 5 分鐘快取避免重複掃描 191 萬筆)
    if (db.connected && db.type === 'mssql' && db.pool) {
      if (mssqlOilCache && (Date.now() - mssqlOilCacheTime < 5 * 60 * 1000)) {
        rawOilMap = mssqlOilCache.rawOilMap;
        monthsList = mssqlOilCache.monthsList;
        isLiveDb = true;
        dataSource = 'MS SQL Server [V_DoffList_5Years × DoffTNSetup1] (各油種即時直連)';
      } else {
        try {
          const q = `
            WITH MergeOil AS (
              SELECT [Merge],
                MAX(CASE
                  WHEN OT1 LIKE '%5010%' OR OT2 LIKE '%5010%' OR OT1 LIKE '%XF-510%' THEN 'XF-5010'
                  WHEN OT1 LIKE '%1823%' OR OT2 LIKE '%1823%' THEN 'B-1823'
                  WHEN OT1 LIKE '%1213%' OR OT2 LIKE '%1213%' THEN 'P-1213'
                  WHEN OT1 LIKE '%1206%' OR OT2 LIKE '%1206%' THEN 'T-1206'
                  WHEN OT1 LIKE '%2227%' OR OT2 LIKE '%2227%' THEN 'T-2227'
                  ELSE 'OTHER'
                END) AS OilCode
              FROM dbo.DoffTNSetup1
              GROUP BY [Merge]
            )
            SELECT m.OilCode,
              CONVERT(VARCHAR(7), TRY_CAST(v.doffDateTime AS DATETIME), 120) AS MonthStr,
              COUNT(*) AS DoffCnt,
              ROUND(SUM(v.Weight)/1000.0, 2) AS WeightTon
            FROM dbo.V_DoffList_5Years v
            INNER JOIN MergeOil m ON v.[Merge] = m.[Merge]
            WHERE m.OilCode IN ('B-1823', 'P-1213', 'T-1206', 'T-2227', 'XF-5010')
              AND TRY_CAST(v.doffDateTime AS DATETIME) IS NOT NULL AND v.Weight > 0
            GROUP BY m.OilCode, CONVERT(VARCHAR(7), TRY_CAST(v.doffDateTime AS DATETIME), 120)
            ORDER BY MonthStr ASC;
          `;
          const msRes = await db.pool.request().query(q);
          if (msRes.recordset && msRes.recordset.length >= 24) {
            monthsList = Array.from(new Set(msRes.recordset.map(r => r.MonthStr))).sort();
            rawOilMap = {};
            for (const code of Object.keys(OIL_META)) {
              const meta = OIL_META[code];
              const kgPerTon = BASE_EMULSION_PER_TON * (meta.concPct / 100.0);
              const rows = msRes.recordset.filter(r => r.OilCode === code);
              const byM = {};
              rows.forEach(r => { byM[r.MonthStr] = r; });
              rawOilMap[code] = monthsList.map(m => {
                const r = byM[m];
                let ton = r ? Number(r.WeightTon) : 0;
                const doff = r ? Number(r.DoffCnt) : 0;
                if (m === '2026-11' && ton > 0) ton = Number((ton * (30 / 24)).toFixed(2));
                return { month: m, doffCount: doff, weightTon: ton, oilKg: Math.round(ton * kgPerTon) };
              });
            }
            mssqlOilCache = { rawOilMap, monthsList };
            mssqlOilCacheTime = Date.now();
            isLiveDb = true;
            dataSource = 'MS SQL Server [V_DoffList_5Years × DoffTNSetup1] (各油種即時直連)';
          }
        } catch (sqlErr) {
          console.warn('MS SQL 各油種歷史聚合失敗，使用基準數據:', sqlErr.message);
        }
      }
    }

    // 2. 雲端 PostgreSQL 讀取已同步之 oil_monthly_summary
    if (!isLiveDb && db.connected && db.type === 'postgres' && db.pgPool) {
      try {
        const pgRes = await db.pgPool.query(`
          SELECT oil_code, month, doff_count, weight_ton, oil_kg
          FROM oil_monthly_summary
          ORDER BY month ASC
        `);
        if (pgRes.rows && pgRes.rows.length >= 24) {
          monthsList = Array.from(new Set(pgRes.rows.map(r => r.month))).sort();
          rawOilMap = {};
          for (const code of Object.keys(OIL_META)) {
            const rows = pgRes.rows.filter(r => r.oil_code === code);
            const byM = {};
            rows.forEach(r => { byM[r.month] = r; });
            rawOilMap[code] = monthsList.map(m => {
              const r = byM[m];
              return {
                month: m,
                doffCount: r ? parseInt(r.doff_count, 10) : 0,
                weightTon: r ? parseFloat(r.weight_ton) : 0,
                oilKg: r ? Math.round(parseFloat(r.oil_kg)) : 0
              };
            });
          }
          isLiveDb = true;
          dataSource = 'Cloud PostgreSQL [SSL 加密各油種同步庫]';
        }
      } catch (pgErr) {
        console.warn('查詢雲端 oil_monthly_summary 略過，使用內建真實基準:', pgErr.message);
      }
    }

    // 3. 備援：使用內建真實擷取之 71 個月 5 大油種數據
    if (!rawOilMap) {
      rawOilMap = {};
      for (const code of Object.keys(OIL_META)) {
        rawOilMap[code] = PER_OIL_BASELINE.oils[code].history;
      }
    }

    const oilsOutput = {};
    let totalAllDoff = 0;
    let totalAllOilKg = 0;

    for (const code of Object.keys(OIL_META)) {
      const hist = rawOilMap[code] || [];
      const fc = forecastSingleOil(OIL_META[code], hist, 6);
      const totalDoffCount = hist.reduce((s, x) => s + (x.doffCount || 0), 0);
      const totalOilKg = hist.reduce((s, x) => s + (x.oilKg || 0), 0);
      totalAllDoff += totalDoffCount;
      totalAllOilKg += totalOilKg;
      oilsOutput[code] = {
        ...fc,
        totalDoffCount,
        totalOilKg,
        history: hist
      };
    }

    res.json({
      success: true,
      mode: 'per_oil_v2',
      isLiveDb,
      dataSource,
      months: monthsList,
      oilOrder: ['T-2227', 'B-1823', 'T-1206', 'P-1213', 'XF-5010'],
      summary: {
        activeOilCount: 5,
        totalDoffCount: totalAllDoff,
        totalOilConsumedKg: totalAllOilKg,
        coveredMonths: monthsList.length,
        startMonth: monthsList[0],
        endMonth: monthsList[monthsList.length - 1]
      },
      oils: oilsOutput,
      latencyMs: Date.now() - t0
    });
  } catch (error) {
    console.error('各油種 AI 預測演算失敗:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

module.exports = router;
