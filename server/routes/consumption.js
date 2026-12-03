const express = require('express');
const router = express.Router();
const db = require('../config/database');

/**
 * [GET] /api/consumption - 讀取各機台紡絲助劑耗量 (已停用 T2227+YT5355；XF-5010 複合主劑以 20% 乳化濃度計算)
 */
router.get('/', async (req, res) => {
  try {
    const rawRecords = await db.getConsumptionSummaryTable();

    const filtered = (rawRecords || []).filter(r => {
      const rawType = String(r['油種'] || r.oil_type || r.Oil_Type || r.OilType || r.oilType || '');
      return !rawType.toUpperCase().includes('YT5355');
    });

    const normalized = filtered.map((r, idx) => {
      let oilType = String(r['油種'] || r.oil_type || r.Oil_Type || r.OilType || r.oilType || '未知油種').trim();
      const machineNo = String(r['機台'] || r.machine_no || r.Machine_No || r.MachineNo || r.machineNo || '001');
      const startDate = r['開始日期'] || r.start_date || r.Start_Date || r.StartDate || '2026-05-19';
      const endDate = r['結束日期'] || r.end_date || r.End_Date || r.EndDate || '2026-05-21';
      const emulsion = parseFloat(r['該油種_油水總耗量'] || r.emulsion_consumption || r.Emulsion_Consumption || r.EmulsionConsumption || 0);
      let neat = parseFloat(r['該油種_原油總耗量'] || r.neat_oil_consumption || r.Neat_Oil_Consumption || r.NeatOilConsumption || 0);

      // 複合油劑統一以 XF-5010 為主，乳化配比濃度固定為 20%
      if (oilType.toUpperCase().includes('5010')) {
        oilType = 'XF-5010';
        if (emulsion > 0) {
          neat = parseFloat((emulsion * 0.20).toFixed(4));
        }
      }

      const sDate = typeof startDate === 'object' ? startDate.toISOString().slice(0, 10) : String(startDate).slice(0, 10);
      const eDate = typeof endDate === 'object' ? endDate.toISOString().slice(0, 10) : String(endDate).slice(0, 10);
      const d1 = new Date(sDate);
      const d2 = new Date(eDate);
      const days = Math.max(1, Math.round(Math.abs(d2 - d1) / (1000 * 60 * 60 * 24)) + 1);

      return {
        id: r.id || idx + 1,
        oil_type: oilType,
        machine_no: machineNo.padStart(3, '0'),
        start_date: sDate,
        end_date: eDate,
        days,
        emulsion_consumption: parseFloat(emulsion.toFixed(4)),
        neat_oil_consumption: parseFloat(neat.toFixed(4)),
        daily_neat_oil_consumption: parseFloat((neat / days).toFixed(4))
      };
    });

    res.json({
      success: true,
      source: db.type === 'mssql' ? 'MS SQL Server (BarmagSqlQC.dbo.ConsumptionSummary_Table)' : (db.type === 'postgres' ? 'Cloud PostgreSQL (SSL 同步)' : 'SQLite Local Mirror'),
      count: normalized.length,
      data: normalized
    });
  } catch (error) {
    console.error('查詢機台油劑消耗紀錄失敗:', error);
    res.status(500).json({ success: false, message: '讀取機台耗量資料表失敗', error: error.message });
  }
});

module.exports = router;
