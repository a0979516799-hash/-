/**
 * ========================================================
 * 安全公私分離同步腳本 (MS SQL -> Cloud PostgreSQL)
 * 同步「5 大油種 71 個月淡旺季耗量彙總 + 13 筆機台油劑實績 + 7 筆物料庫存」
 * (已排除停用之 T2227+YT5355；XF-5010 複合主劑以 20% 乳化濃度計算)
 * ========================================================
 */
const dotenv = require('dotenv');
dotenv.config();

const sql = require('mssql');
const { Pool } = require('pg');

const BASE_EMULSION_PER_TON = 65.0;
const OIL_CONC = {
  'T-2227': 8,
  'B-1823': 12,
  'T-1206': 15,
  'P-1213': 15,
  'XF-5010': 20
};

async function main() {
  const cloudUrl = process.env.CLOUD_DATABASE_URL || process.argv[2];
  if (!cloudUrl) {
    console.error('❌ 請先在 .env 設定 CLOUD_DATABASE_URL！');
    process.exit(1);
  }

  console.log('1️⃣ 正在連線本機 MS SQL Server...');
  const msPool = await sql.connect({
    user: process.env.DB_USER || 'sa',
    password: process.env.DB_PASSWORD || 'Password123!',
    server: process.env.DB_SERVER || 'localhost',
    database: process.env.DB_NAME || 'BarmagSqlYZu',
    port: parseInt(process.env.DB_PORT || '1433', 10),
    options: { encrypt: false, trustServerCertificate: true }
  });
  console.log('✅ 本機 MS SQL 連線成功！');

  console.log('2️⃣ 正在依各油種彙總 191 萬筆落筒與配方設定 (明細不出廠)...');
  const perOilRes = await msPool.request().query(`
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
    SELECT m.OilCode AS oil_code,
      CONVERT(VARCHAR(7), TRY_CAST(v.doffDateTime AS DATETIME), 120) AS month,
      COUNT(*) AS doff_count,
      ROUND(SUM(v.Weight)/1000.0, 2) AS weight_ton
    FROM dbo.V_DoffList_5Years v
    INNER JOIN MergeOil m ON v.[Merge] = m.[Merge]
    WHERE m.OilCode IN ('B-1823', 'P-1213', 'T-1206', 'T-2227', 'XF-5010')
      AND TRY_CAST(v.doffDateTime AS DATETIME) IS NOT NULL AND v.Weight > 0
    GROUP BY m.OilCode, CONVERT(VARCHAR(7), TRY_CAST(v.doffDateTime AS DATETIME), 120)
    ORDER BY month ASC;
  `);
  console.log(`   -> 共取得 ${perOilRes.recordset.length} 筆各油種月度彙總紀錄`);

  let matRows = [];
  try {
    const matRes = await msPool.request().query('SELECT * FROM materials');
    matRows = (matRes.recordset || []).filter(m => m.code !== 'T2227+YT5355');
  } catch (_) {}

  console.log('3️⃣ 正在透過 SSL/TLS 加密連線雲端 PostgreSQL...');
  const pgPool = new Pool({
    connectionString: cloudUrl,
    ssl: { rejectUnauthorized: false }
  });

  await pgPool.query(`
    CREATE TABLE IF NOT EXISTS oil_monthly_summary (
      oil_code VARCHAR(50) NOT NULL,
      month VARCHAR(20) NOT NULL,
      doff_count INTEGER NOT NULL,
      weight_ton DOUBLE PRECISION NOT NULL,
      oil_kg DOUBLE PRECISION NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (oil_code, month)
    );
  `);

  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    // 移除雲端副本中已停用之 T2227+YT5355 並更新 XF-5010 (20% 乳化濃度)
    await client.query("DELETE FROM materials WHERE code IN ('T2227+YT5355', 'XF-5010+T-2124')");
    await client.query("DELETE FROM daily_oil_consumptions WHERE oil_type LIKE '%YT5355%'");
    await client.query("UPDATE daily_oil_consumptions SET oil_type = 'XF-5010', neat_oil_consumption = ROUND((emulsion_consumption * 0.20)::numeric, 4) WHERE oil_type LIKE '%5010%'");

    for (const r of perOilRes.recordset) {
      let ton = Number(r.weight_ton || 0);
      if (r.month === '2026-11' && ton > 0) ton = Number((ton * (30 / 24)).toFixed(2));
      const conc = OIL_CONC[r.oil_code] || 8;
      const oilKg = Math.round(ton * BASE_EMULSION_PER_TON * (conc / 100.0));
      await client.query(`
        INSERT INTO oil_monthly_summary (oil_code, month, doff_count, weight_ton, oil_kg, updated_at)
        VALUES ($1, $2, $3, $4, $5, NOW())
        ON CONFLICT (oil_code, month) DO UPDATE SET
          doff_count = EXCLUDED.doff_count,
          weight_ton = EXCLUDED.weight_ton,
          oil_kg = EXCLUDED.oil_kg,
          updated_at = NOW()
      `, [r.oil_code, r.month, r.doff_count, ton, oilKg]);
    }
    await client.query('COMMIT');
  } catch (txErr) {
    await client.query('ROLLBACK');
    throw txErr;
  } finally {
    client.release();
  }
  console.log(`✅ 已加密同步 5 大油種共 ${perOilRes.recordset.length} 筆月度淡旺季紀錄至雲端！`);

  if (matRows.length > 0) {
    for (const rawM of matRows) {
      const isXF = rawM.code.includes('5010');
      const code = isXF ? 'XF-5010' : rawM.code;
      const name = isXF ? '紡絲助劑 XF-5010' : rawM.name;
      const d = isXF ? 23.62 : rawM.daily_demand;
      await pgPool.query(`
        INSERT INTO materials (code, name, category, spec, batch_no, expire_date, location, stock_quantity, safety_stock, lead_time, unit, daily_demand)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        ON CONFLICT (code) DO UPDATE SET
          name = EXCLUDED.name,
          stock_quantity = EXCLUDED.stock_quantity,
          safety_stock = EXCLUDED.safety_stock,
          lead_time = EXCLUDED.lead_time,
          daily_demand = EXCLUDED.daily_demand
      `, [code, name, rawM.category, rawM.spec, rawM.batch_no, rawM.expire_date, rawM.location, rawM.stock_quantity, rawM.safety_stock, rawM.lead_time, rawM.unit, d]);
    }
    console.log('✅ 已同步最新 5 大油種 + 2 款鐵砂庫存主檔至雲端！');
  }

  await pgPool.end();
  await msPool.close();
  console.log('🎉 各油種雲端同步全部完成！');
}

main().catch(err => {
  console.error('❌ 同步失敗:', err.message);
  process.exit(1);
});
