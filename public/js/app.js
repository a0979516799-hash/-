/**
 * ========================================================
 * 紡絲油耗量智能管理系統 (BarmagSqlQC)
 * 核心邏輯：ROP 再訂購點計算、每日扣除、水位預警折線圖、
 *           採購請購單產出、工廠稼動率與到貨入庫回補
 * ========================================================
 */

// 1. 來自主管資料庫 BarmagSqlQC.dbo.ConsumptionSummary_Table 的 13 筆現役機台數據
// (已依廠內規範移除停用之 T2227+YT5355；複合油劑以 XF-5010 為主，乳化濃度為 20%)
let consumptionData = [
  { id: 1, oil_type: 'B-1823', machine_no: '011', start_date: '2026-05-19', end_date: '2026-05-21', emulsion_consumption: 1354.752, neat_oil_consumption: 162.5696 },
  { id: 2, oil_type: 'P-1213', machine_no: '001', start_date: '2026-05-19', end_date: '2026-05-21', emulsion_consumption: 652.3082, neat_oil_consumption: 97.8458 },
  { id: 3, oil_type: 'P-1213', machine_no: '002', start_date: '2026-05-19', end_date: '2026-05-21', emulsion_consumption: 895.7952, neat_oil_consumption: 134.3694 },
  { id: 4, oil_type: 'T-1206', machine_no: '011', start_date: '2026-05-19', end_date: '2026-05-21', emulsion_consumption: 1804.032, neat_oil_consumption: 270.6048 },
  { id: 5, oil_type: 'T-1206', machine_no: '013', start_date: '2026-05-19', end_date: '2026-05-21', emulsion_consumption: 822.528, neat_oil_consumption: 123.3792 },
  { id: 6, oil_type: 'T-2227', machine_no: '001', start_date: '2026-05-19', end_date: '2026-05-21', emulsion_consumption: 102.021, neat_oil_consumption: 8.1618 },
  { id: 7, oil_type: 'T-2227', machine_no: '001', start_date: '2026-05-19', end_date: '2026-05-21', emulsion_consumption: 1270.8301, neat_oil_consumption: 101.6669 },
  { id: 8, oil_type: 'T-2227', machine_no: '002', start_date: '2026-05-19', end_date: '2026-05-21', emulsion_consumption: 1122.5088, neat_oil_consumption: 89.8002 },
  { id: 9, oil_type: 'T-2227', machine_no: '003', start_date: '2026-05-19', end_date: '2026-05-21', emulsion_consumption: 420.6188, neat_oil_consumption: 33.649 },
  { id: 10, oil_type: 'T-2227', machine_no: '012', start_date: '2026-05-20', end_date: '2026-05-21', emulsion_consumption: 850.176, neat_oil_consumption: 68.0143 },
  { id: 11, oil_type: 'T-2227', machine_no: '013', start_date: '2026-05-19', end_date: '2026-05-21', emulsion_consumption: 172.8, neat_oil_consumption: 15.2064 },
  { id: 12, oil_type: 'T-2227', machine_no: '014', start_date: '2026-05-19', end_date: '2026-05-21', emulsion_consumption: 538.6752, neat_oil_consumption: 43.0934 },
  { id: 13, oil_type: 'XF-5010', machine_no: '013', start_date: '2026-05-19', end_date: '2026-05-21', emulsion_consumption: 354.24, neat_oil_consumption: 70.848 }
];

// 計算日期跨度天數 (結束日期 - 開始日期 + 1，確保包含首尾完整運作日)
function calcDays(startStr, endStr) {
  if (!startStr || !endStr) return 1;
  const d1 = new Date(startStr);
  const d2 = new Date(endStr);
  const diffTime = Math.abs(d2 - d1);
  const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24)) + 1;
  return isNaN(diffDays) || diffDays <= 0 ? 1 : diffDays;
}

// 2. 5 大現役油種配置 (T2227+YT5355 已停用刪除；XF-5010 複合主劑濃度 20%，日耗 70.848 ÷ 3 = 23.62 KG/天)
const defaultOilConfigs = [
  {
    code: 'B-1823',
    concPct: 12,
    isCompound: false,
    baseDailyDemand: 54.19,
    currentStock: 1800.0,
    initialStock: 1800.0,
    leadTime: 5,
    safetyStock: 400.0
  },
  {
    code: 'P-1213',
    concPct: 15,
    isCompound: false,
    baseDailyDemand: 77.41,
    currentStock: 2200.0,
    initialStock: 2200.0,
    leadTime: 5,
    safetyStock: 500.0
  },
  {
    code: 'T-1206',
    concPct: 15,
    isCompound: false,
    baseDailyDemand: 131.33,
    currentStock: 2400.0,
    initialStock: 2400.0,
    leadTime: 5,
    safetyStock: 600.0
  },
  {
    code: 'T-2227',
    concPct: 8,
    isCompound: false,
    baseDailyDemand: 131.20,
    currentStock: 3000.0,
    initialStock: 3000.0,
    leadTime: 4,
    safetyStock: 700.0
  },
  {
    code: 'XF-5010',
    concPct: 20,
    isCompound: false,
    baseDailyDemand: 23.62,
    currentStock: 500.0,
    initialStock: 500.0,
    leadTime: 7,
    safetyStock: 150.0
  }
];

// 運行狀態變數 (油劑模組)
let oilROPConfigs = JSON.parse(JSON.stringify(defaultOilConfigs));
let simulatedDays = 0;
let totalDeductedNeatOil = 0;
let capacityRate = 1.0; // 稼動率 (1.0 = 100%)
let currentMainTab = 'oil'; // 'oil' 或 'sand'
let oilRestockHistory = [];
let sandRestockHistory = [];

function getTodayDateString() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getBaseStartDate() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return today;
}

// ========================================================
// 鐵砂耗材模組核心變數與預設配方庫 (比重固定 2.2 g/c.c.)
// ========================================================
const SAND_BULK_DENSITY = 2.2; // 鐵砂比重常數 2.2 g/c.c.
const SAND_BAG_KG = 25.0;      // 工廠標準包裝 25 KG/袋

const defaultSandConfigs = {
  coarse: {
    id: 'coarse',
    code: '25/50',
    name: '粗砂',
    spec: '規格目數 25/50 ｜ 下層支撐導流',
    currentStock: 1500.0, // KG (~60袋)
    initialStock: 1500.0,
    leadTime: 7,          // L (天)
    safetyStock: 300.0    // SS (KG, ~12袋)
  },
  fine: {
    id: 'fine',
    code: '140/200',
    name: '細砂',
    spec: '規格目數 140/200 ｜ 上層高精過濾',
    currentStock: 800.0,  // KG (~32袋)
    initialStock: 800.0,
    leadTime: 10,         // L (天)
    safetyStock: 150.0    // SS (KG, ~6袋)
  }
};

// 依據工廠 PACK 歷史真實型號與開會範例 (52 cc / 18 cc) 建立之預設配方庫
const defaultPackRecipes = [
  { id: 'p1', packType: 'A29-18D', dailyPacks: 85, coarseCc: 52, fineCc: 18 },
  { id: 'p2', packType: 'A29-19D', dailyPacks: 64, coarseCc: 52, fineCc: 18 },
  { id: 'p3', packType: 'A20', dailyPacks: 55, coarseCc: 48, fineCc: 16 },
  { id: 'p4', packType: 'A29', dailyPacks: 48, coarseCc: 50, fineCc: 18 },
  { id: 'p5', packType: 'T280-2', dailyPacks: 42, coarseCc: 56, fineCc: 20 },
  { id: 'p6', packType: 'T315-5', dailyPacks: 38, coarseCc: 60, fineCc: 22 },
  { id: 'p7', packType: 'B001-9', dailyPacks: 33, coarseCc: 45, fineCc: 15 }
];

let sandConfigs = JSON.parse(JSON.stringify(defaultSandConfigs));
let packRecipes = JSON.parse(JSON.stringify(defaultPackRecipes));
let sandSimulatedDays = 0;
let totalDeductedCoarseKg = 0;
let totalDeductedFineKg = 0;

// 輔助函式：有效日耗量 (考慮稼動率)
function getEffectiveDemand(item) {
  return parseFloat((item.baseDailyDemand * capacityRate).toFixed(2));
}

// 輔助函式：換算標準鐵桶數 (200 KG/桶)
function toBarrels(kg) {
  return (kg / 200).toFixed(1);
}

// 輔助函式：建議請購量計算
function calcSuggestedOrder(item) {
  const effDemand = getEffectiveDemand(item);
  const rop = Math.round((effDemand * item.leadTime) + item.safetyStock);
  const targetStock = rop + Math.round(effDemand * 5); // 目標庫存 = ROP + 5天安全週轉
  const deficit = targetStock - item.currentStock;
  if (deficit <= 0) return { kg: 0, barrels: 0 };
  const barrels = Math.ceil(deficit / 200);
  return { kg: barrels * 200, barrels: barrels };
}

// 頁面加載初始化
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  loadFromLocalStorage();
  renderTable(consumptionData);
  renderMonthlyHistoryTable();
  switchOilBottomTab(activeOilBottomTab);
  renderMachineChart();
  renderROPCards();
  updateTopMetrics();
  renderTrendChart();
  populateRestockDropdown();
  renderSandView();
  initChangePackDateSelector();
  window.addEventListener('resize', () => {
    if (currentMainTab === 'oil') {
      renderTrendChart();
    } else if (currentMainTab === 'sand') {
      renderSandTrendChart();
    } else if (currentMainTab === 'forecast' && typeof cachedForecastData !== 'undefined' && cachedForecastData) {
      try { renderActiveForecastChart(); } catch (_) {}
    }
  });

  // 重新整理時自動停留在上一次所在的分頁 (支援 URL #hash 與 localStorage 雙重記憶)
  const hashTab = window.location.hash.replace('#', '');
  const savedTab = ['oil', 'sand', 'forecast'].includes(hashTab)
    ? hashTab
    : (localStorage.getItem('barmag_active_tab') || 'oil');
  if (savedTab !== 'oil') {
    switchMainTab(savedTab);
  }

  // 雙重保證切換頁籤按鈕綁定 (防止瀏覽器 inline onclick 被阻擋)
  const tabOilBtn = document.getElementById('tab-btn-oil');
  const tabSandBtn = document.getElementById('tab-btn-sand');
  const tabForecastBtn = document.getElementById('tab-btn-forecast');
  if (tabForecastBtn) {
    tabForecastBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchMainTab('forecast');
    });
  }
  if (tabOilBtn) {
    tabOilBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchMainTab('oil');
    });
  }
  if (tabSandBtn) {
    tabSandBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchMainTab('sand');
    });
  }

  // === 全端資料庫串接與即時同步 ===
  checkDatabaseStatus();
  loadConsumptionFromDB();
  loadMaterialsFromDB();
});

// 3. 本地記憶保存 (LocalStorage)
function saveToLocalStorage() {
  try {
    const payload = {
      oilROPConfigs,
      simulatedDays,
      totalDeductedNeatOil,
      capacityRate,
      sandConfigs,
      packRecipes,
      sandSimulatedDays,
      totalDeductedCoarseKg,
      totalDeductedFineKg,
      oilRestockHistory,
      sandRestockHistory
    };
    localStorage.setItem('spinning_oil_system_v6', JSON.stringify(payload));
  } catch (e) {
    console.warn('LocalStorage save error:', e);
  }
}

function loadFromLocalStorage() {
  try {
    const saved = localStorage.getItem('spinning_oil_system_v6');
    if (saved) {
      const data = JSON.parse(saved);
      if (data.oilROPConfigs && data.oilROPConfigs.length === 5) {
        oilROPConfigs = data.oilROPConfigs;
        simulatedDays = data.simulatedDays || 0;
        totalDeductedNeatOil = data.totalDeductedNeatOil || 0;
        capacityRate = data.capacityRate || 1.0;

        const slider = document.getElementById('capacity-slider');
        const capVal = document.getElementById('capacity-val');
        if (slider) slider.value = Math.round(capacityRate * 100);
        if (capVal) capVal.textContent = `${Math.round(capacityRate * 100)}%`;
      }
      if (Array.isArray(data.oilRestockHistory)) oilRestockHistory = data.oilRestockHistory;
      if (Array.isArray(data.sandRestockHistory)) sandRestockHistory = data.sandRestockHistory;
      if (data.sandConfigs && data.sandConfigs.coarse && data.sandConfigs.fine) {
        sandConfigs = data.sandConfigs;
        sandConfigs.coarse.name = '粗砂';
        sandConfigs.coarse.code = '25/50';
        sandConfigs.coarse.spec = '下層支撐導流 (規格目數 25/50)';
        sandConfigs.fine.name = '細砂';
        sandConfigs.fine.code = '140/200';
        sandConfigs.fine.spec = '上層高精過濾 (規格目數 140/200)';
      }
      if (data.packRecipes && Array.isArray(data.packRecipes) && data.packRecipes.length > 0) {
        packRecipes = data.packRecipes;
      }
      sandSimulatedDays = data.sandSimulatedDays || 0;
      totalDeductedCoarseKg = data.totalDeductedCoarseKg || 0;
      totalDeductedFineKg = data.totalDeductedFineKg || 0;
    }
  } catch (e) {
    console.warn('LocalStorage load error:', e);
  }
}

// 4. 生產稼動率調整
function changeCapacity(val) {
  const percent = parseInt(val, 10);
  capacityRate = percent / 100;
  const label = document.getElementById('capacity-val');
  if (label) label.textContent = `${percent}%`;

  updateTopMetrics();
  renderROPCards();
  renderTrendChart();
  updateSandMetrics();
  renderSandROPCards();
  renderSandTrendChart();
  saveToLocalStorage();
  showToast(`🏭 全廠稼動率設定為 ${percent}% (耗量係數 ×${capacityRate.toFixed(2)})`, 'info');
}

// 5. 渲染 6 大油種 ROP 卡片 (全新頂級工業科技儀表板設計)
function renderROPCards() {
  const container = document.getElementById('rop-cards-grid');
  if (!container) return;
  container.innerHTML = '';

  let ropAlertCount = 0;

  oilROPConfigs.forEach((item, index) => {
    const effDemand = getEffectiveDemand(item);
    const rop = Math.round((effDemand * item.leadTime) + item.safetyStock);

    const isBelowSS = item.currentStock <= item.safetyStock;
    const isBelowROP = item.currentStock <= rop;
    const orderInfo = calcSuggestedOrder(item);


    let statusHtml = '';
    let cardStateClass = 'is-safe';
    let meterGradient = 'linear-gradient(90deg, #10b981, #06b6d4)';

    if (isBelowSS) {
      statusHtml = '<span class="rop-status-badge rop-status-crit">🚨 跌破安全量</span>';
      cardStateClass = 'is-critical';
      meterGradient = 'linear-gradient(90deg, #ef4444, #dc2626)';
      ropAlertCount++;
    } else if (isBelowROP) {
      statusHtml = '<span class="rop-status-badge rop-status-warn">⚠️ 達再訂購點</span>';
      cardStateClass = 'is-warning';
      meterGradient = 'linear-gradient(90deg, #f59e0b, #d97706)';
      ropAlertCount++;
    } else {
      statusHtml = '<span class="rop-status-badge rop-status-safe">● 存量充足</span>';
    }

    // 計算庫存水位健康百分比 (參考滿載 = 初期存量或 ROP * 1.4 之較大值)
    const maxRef = Math.max(item.initialStock * 1.25, rop * 1.4, 2000);
    const pct = Math.min(100, Math.max(0, (item.currentStock / maxRef) * 100));
    const concMap = { 'B-1823': 12, 'P-1213': 15, 'T-1206': 15, 'T-2227': 8, 'XF-5010': 20 };
    const concPct = item.concPct || concMap[item.code] || 8;

    const card = document.createElement('div');
    card.className = `rop-oil-card ${cardStateClass}`;

    card.innerHTML = `
      <!-- 卡片 Header：油劑編號、濃度標籤與狀態晶片 -->
      <div class="rop-card-header">
        <div class="rop-card-identity">
          <span class="rop-oil-code">${escapeHtml(item.code)}</span>
          <span class="rop-type-pill">紡絲助劑 · 濃度 ${concPct}%</span>
        </div>
        <div>${statusHtml}</div>
      </div>

      <!-- 核心存量 Hero 區塊 (大字即時編輯 + 桶數換算 + 視覺水位條) -->
      <div class="rop-stock-hero">
        <div class="rop-stock-label-row">
          <span class="rop-stock-label">🛢️ 即時庫存存量</span>
          <span class="rop-demand-badge" title="稼動率扣除日耗量">日耗 d: ${effDemand} KG/天</span>
        </div>

        <div class="rop-stock-input-row">
          <div class="rop-stock-input-wrap">
            <input type="number" step="10" min="0" class="rop-stock-input" 
                   value="${item.currentStock.toFixed(1)}" 
                   title="直接輸入數值修改庫存"
                   onchange="updateOilStock(${index}, this.value)">
            <span class="rop-stock-unit">KG</span>
          </div>
        </div>

        <!-- 水位健康條 -->
        <div class="rop-meter-wrapper">
          <div class="rop-meter-track" title="庫存健康百分比: ${pct.toFixed(0)}%">
            <div class="rop-meter-fill" style="width: ${pct}%; background: ${meterGradient};"></div>
          </div>
          <div class="rop-meter-labels">
            <span>安全底線 SS: ${item.safetyStock} KG</span>
            <span>再訂購線 ROP: ${rop.toLocaleString()} KG</span>
          </div>
        </div>
      </div>

      <!-- 參數設定矩陣：安全庫存 (SS) 與 採購交期 (L) -->
      <div class="rop-params-grid">
        <div class="rop-param-box">
          <div class="rop-param-header">🛡️ 安全庫存 (SS)</div>
          <div class="rop-param-field-row">
            <input type="number" step="10" min="0" class="rop-param-input" 
                   value="${item.safetyStock}" 
                   title="修改安全庫存值"
                   onchange="updateSafetyStock(${index}, this.value)">
            <span class="rop-param-unit">KG</span>
          </div>
        </div>
        <div class="rop-param-box">
          <div class="rop-param-header">⏱️ 採購交期 (L)</div>
          <div class="rop-param-field-row">
            <input type="number" step="1" min="1" max="60" class="rop-param-input" 
                   value="${item.leadTime}" 
                   title="修改採購交期天數"
                   onchange="updateLeadTime(${index}, this.value)">
            <span class="rop-param-unit">天到貨</span>
          </div>
        </div>
      </div>

      <!-- 再訂購點 (ROP) 門檻橫條 -->
      <div class="rop-target-strip ${isBelowROP ? '' : 'is-safe-strip'}">
        <div class="rop-target-label">
          <span>📌 再訂購點 (ROP)</span>
        </div>
        <div style="display:flex; align-items:baseline;">
          <span class="rop-target-val ${isBelowROP ? '' : 'safe-text'}">${rop.toLocaleString()}</span>
          <span class="rop-target-sub">KG</span>
        </div>
      </div>
    `;

    container.appendChild(card);
  });

  // 更新頂部數據計數
  const ropCountEl = document.getElementById('rop-alert-count');
  const poBadge = document.getElementById('po-badge');
  if (ropCountEl) {
    ropCountEl.textContent = `${ropAlertCount} 種`;
    ropCountEl.style.color = ropAlertCount > 0 ? 'var(--danger)' : 'var(--success)';
  }
  if (poBadge) {
    poBadge.textContent = ropAlertCount;
    poBadge.style.background = ropAlertCount > 0 ? 'var(--danger)' : 'var(--bg-tag)';
  }
}

// 6. 每日生產扣除動態模擬
function simulateNextDay(days = 1) {
  simulatedDays += days;
  let triggeredAlerts = [];

  oilROPConfigs.forEach(item => {
    const effDemand = getEffectiveDemand(item);
    const dailyDeduct = effDemand * days;
    item.currentStock = Math.max(0, parseFloat((item.currentStock - dailyDeduct).toFixed(1)));
    totalDeductedNeatOil += dailyDeduct;

    const rop = Math.round((effDemand * item.leadTime) + item.safetyStock);

    if (item.currentStock <= item.safetyStock) {
      triggeredAlerts.push(`【${item.code}】跌破安全存量！現存 ${item.currentStock} KG`);
    } else if (item.currentStock <= rop) {
      triggeredAlerts.push(`【${item.code}】達再訂購點 (ROP)！請發單`);
    }
  });

  updateTopMetrics();
  renderROPCards();
  renderTrendChart();
  saveToLocalStorage();
  syncOilStockToDatabase();

  if (triggeredAlerts.length > 0) {
    showToast(`🚨 生產模擬第 ${simulatedDays} 天警示：\n` + triggeredAlerts.join('； '), 'warning');
  } else {
    showToast(`✅ 已模擬生產 ${days} 天，全廠油劑庫存平穩。`, 'success');
  }
}

// 7. 重設初始庫存
function resetInventoryStock() {
  simulatedDays = 0;
  totalDeductedNeatOil = 0;
  oilROPConfigs = JSON.parse(JSON.stringify(defaultOilConfigs));
  capacityRate = 1.0;

  const slider = document.getElementById('capacity-slider');
  const capVal = document.getElementById('capacity-val');
  if (slider) slider.value = 100;
  if (capVal) capVal.textContent = '100%';

  updateTopMetrics();
  renderROPCards();
  renderTrendChart();
  saveToLocalStorage();
  showToast('🔄 已重設為初始庫存與排產參數', 'info');
}

// 8. 快捷入庫與到貨回補
function quickRestock(index, amountKG) {
  oilROPConfigs[index].currentStock += amountKG;
  renderROPCards();
  renderTrendChart();
  saveToLocalStorage();
  showToast(`📦 【${oilROPConfigs[index].code}】已入庫 +${amountKG} KG`, 'success');
}

function openRestockModal() {
  const modal = document.getElementById('restock-modal');
  if (!modal) return;
  populateRestockDropdown();
  const dateInput = document.getElementById('restock-date');
  if (dateInput && !dateInput.value) {
    dateInput.value = getTodayDateString();
  }
  modal.classList.add('active');
}

function closeRestockModal() {
  const modal = document.getElementById('restock-modal');
  if (modal) modal.classList.remove('active');
}

function populateRestockDropdown() {
  const select = document.getElementById('restock-oil-select');
  if (!select) return;
  select.innerHTML = '';
  oilROPConfigs.forEach((item, index) => {
    const opt = document.createElement('option');
    opt.value = index;
    opt.textContent = `${item.code} (現存: ${item.currentStock.toFixed(0)} KG)`;
    select.appendChild(opt);
  });
}

function setRestockQty(qty) {
  const input = document.getElementById('restock-amount');
  if (input) input.value = qty;
}

function confirmRestock() {
  const select = document.getElementById('restock-oil-select');
  const input = document.getElementById('restock-amount');
  const dateInput = document.getElementById('restock-date');
  if (!select || !input) return;

  const index = parseInt(select.value, 10);
  const qty = parseFloat(input.value);
  const restockDate = (dateInput && dateInput.value) ? dateInput.value : getTodayDateString();

  if (isNaN(qty) || qty <= 0) {
    showToast('請輸入大於 0 的入庫數量', 'warning');
    return;
  }

  oilROPConfigs[index].currentStock += qty;
  oilRestockHistory.push({
    date: restockDate,
    code: oilROPConfigs[index].code,
    qty,
    timestamp: Date.now()
  });

  closeRestockModal();
  renderROPCards();
  renderTrendChart();
  saveToLocalStorage();
  showToast(`✅ 進貨完成！【${oilROPConfigs[index].code}】於 ${restockDate} 入庫 ${qty} KG，目前存量增至 ${oilROPConfigs[index].currentStock.toFixed(1)} KG`, 'success');
}

// 9. 正式採購請購單生成邏輯 (PO Sheet)
function openPOModal() {
  const modal = document.getElementById('po-modal');
  if (!modal) return;

  const tbody = document.getElementById('po-table-body');
  const poDate = document.getElementById('po-date');
  const poNo = document.getElementById('po-no');

  const todayStr = new Date().toISOString().slice(0, 10);
  if (poDate) poDate.textContent = todayStr;
  if (poNo) poNo.textContent = `PO-${todayStr.replace(/-/g, '')}-001`;

  if (tbody) {
    tbody.innerHTML = '';
    let rowsHtml = '';
    let count = 0;

    oilROPConfigs.forEach(item => {
      const effDemand = getEffectiveDemand(item);
      const rop = Math.round((effDemand * item.leadTime) + item.safetyStock);
      const isUrgent = item.currentStock <= rop;
      const orderInfo = calcSuggestedOrder(item);

      if (isUrgent || orderInfo.kg > 0) {
        count++;
        rowsHtml += `
          <tr>
            <td style="text-align:center;">${count}</td>
            <td><strong style="font-family:monospace; font-size:1rem; color:#0f172a;">${escapeHtml(item.code)}</strong></td>
            <td style="font-family:monospace; color:${item.currentStock <= item.safetyStock ? '#dc2626' : '#d97706'}; font-weight:700;">
              ${item.currentStock.toFixed(1)} KG
            </td>
            <td style="font-family:monospace;">${rop.toLocaleString()} KG</td>
            <td style="font-family:monospace;">${item.safetyStock} KG</td>
            <td style="text-align:center;">${item.leadTime} 天</td>
            <td style="font-family:monospace; font-weight:800; color:#0f172a; text-align:right;">
              ${orderInfo.kg.toLocaleString()} KG
            </td>
            <td style="text-align:center;">
              <span style="background:#e0f2fe; color:#0369a1; padding:0.2rem 0.5rem; border-radius:4px; font-weight:600; font-size:0.85rem;">
                ${orderInfo.kg.toLocaleString()} KG
              </span>
            </td>
          </tr>
        `;
      }
    });

    if (count === 0) {
      oilROPConfigs.slice(0, 3).forEach((item, idx) => {
        rowsHtml += `
          <tr>
            <td style="text-align:center;">${idx + 1}</td>
            <td><strong style="font-family:monospace;">${escapeHtml(item.code)}</strong></td>
            <td style="font-family:monospace; color:#16a34a; font-weight:700;">${item.currentStock.toFixed(1)} KG (充足)</td>
            <td style="font-family:monospace;">${Math.round((getEffectiveDemand(item) * item.leadTime) + item.safetyStock)} KG</td>
            <td style="font-family:monospace;">${item.safetyStock} KG</td>
            <td style="text-align:center;">${item.leadTime} 天</td>
            <td style="font-family:monospace; text-align:right;">400 KG</td>
            <td style="text-align:center;">400 KG (備用儲備)</td>
          </tr>
        `;
      });
    }

    tbody.innerHTML = rowsHtml;
  }

  modal.classList.add('active');
}

function closePOModal() {
  const modal = document.getElementById('po-modal');
  if (modal) modal.classList.remove('active');
}

// 10. 原油動態水位消耗與進貨預測折線圖 (抓 2~3 個月精準日期，納入入庫回補避免直線下降)
function renderTrendChart() {
  const canvas = document.getElementById('trendCanvas');
  if (!canvas) return;

  const select = document.getElementById('trend-oil-select');
  const selectedCode = select ? select.value : 'T-1206';
  const insightEl = document.getElementById('trend-insight-text');

  const timerangeSelect = document.getElementById('trend-timerange-select');
  const daysCount = timerangeSelect ? parseInt(timerangeSelect.value, 10) : 60;

  const container = canvas.parentElement;
  const w = container ? container.clientWidth : (canvas.getBoundingClientRect().width || 500);
  const h = container ? container.clientHeight : 280;
  if (w === 0 || h === 0) return;

  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
  canvas.style.maxWidth = '100%';
  canvas.style.maxHeight = '280px';

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const padLeft = 65;
  const padRight = 30;
  const padTop = 25;
  const padBottom = 45;
  const plotW = w - padLeft - padRight;
  const plotH = h - padTop - padBottom;

  ctx.clearRect(0, 0, w, h);

  let targetItem = oilROPConfigs.find(o => o.code === selectedCode);
  let isAll = selectedCode === 'all';

  let startStock = 0;
  let dailyRate = 0;
  let ropVal = 0;
  let ssVal = 0;
  let leadTime = 5;
  let displayName = '';

  if (isAll) {
    displayName = '全廠助劑';
    oilROPConfigs.forEach(o => {
      startStock += o.currentStock;
      const d = getEffectiveDemand(o);
      dailyRate += d;
      ropVal += Math.round((d * o.leadTime) + o.safetyStock);
      ssVal += o.safetyStock;
    });
    leadTime = 5;
  } else if (targetItem) {
    displayName = targetItem.code;
    startStock = targetItem.currentStock;
    dailyRate = getEffectiveDemand(targetItem);
    ropVal = Math.round((dailyRate * targetItem.leadTime) + targetItem.safetyStock);
    ssVal = targetItem.safetyStock;
    leadTime = targetItem.leadTime || 5;
  }

  // 決定標準到貨批量 (公斤 KG)
  let replenishBatch = 1000;
  if (isAll) {
    replenishBatch = Math.max(2500, Math.round(dailyRate * 12));
  } else if (targetItem) {
    replenishBatch = Math.max(600, Math.round(dailyRate * (leadTime * 2.5)));
  }

  const baseDate = getBaseStartDate();
  const points = [];
  let runningStock = startStock;
  let orderInFlight = false;
  let orderArrivalDay = -1;
  let totalRestocks = 0;

  for (let t = 0; t <= daysCount; t++) {
    const curDate = new Date(baseDate.getTime() + t * 86400000);
    const dateStr = `${curDate.getMonth() + 1}/${curDate.getDate()}`;
    const isoDate = `${curDate.getFullYear()}-${String(curDate.getMonth() + 1).padStart(2, '0')}-${String(curDate.getDate()).padStart(2, '0')}`;
    let restockToday = 0;

    // 1. 登記的使用者真實手動入庫
    const userInbounds = oilRestockHistory.filter(h => {
      if (isAll) return h.date === isoDate;
      return h.date === isoDate && h.code === selectedCode;
    });
    userInbounds.forEach(h => { restockToday += h.qty; });

    // 2. 抵達之採購補貨 (ROP 到貨回補)
    if (orderInFlight && t >= orderArrivalDay) {
      restockToday += replenishBatch;
      orderInFlight = false;
    }

    if (restockToday > 0) {
      runningStock += restockToday;
      totalRestocks++;
    }

    // 3. 每日生產正常耗用
    if (t > 0) {
      runningStock = Math.max(0, runningStock - dailyRate);
    }

    // 4. 判斷是否降至再訂購點 (ROP)，觸發採購在途訂單
    if (runningStock <= ropVal && !orderInFlight) {
      orderInFlight = true;
      orderArrivalDay = t + Math.max(2, leadTime);
    }

    points.push({
      day: t,
      dateStr,
      isoDate,
      stock: runningStock,
      isRestock: restockToday > 0,
      restockQty: restockToday
    });
  }

  const maxStock = Math.max(...points.map(p => p.stock), ropVal * 1.25, 100);
  const maxVal = maxStock * 1.15;
  const getX = d => padLeft + (d / daysCount) * plotW;
  const getY = v => padTop + plotH - (v / maxVal) * plotH;

  // 水平網格與刻度字體自適應主題
  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  const gridColor = isLight ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.06)';
  const chartTextColor = isLight ? '#475569' : '#94a3b8';
  const chartDotBorder = isLight ? '#ffffff' : '#0a0e17';

  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  const gridSteps = 4;
  ctx.fillStyle = chartTextColor;
  ctx.font = '11px Inter, sans-serif';
  ctx.textAlign = 'right';

  for (let i = 0; i <= gridSteps; i++) {
    const val = (maxVal / gridSteps) * i;
    const y = getY(val);
    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(w - padRight, y);
    ctx.stroke();
    ctx.fillText(`${Math.round(val)} KG`, padLeft - 8, y + 4);
  }

  // 垂直日期刻度 (X 軸精準日期呈現，間距依天數自適應)
  let dateStep = 7;
  if (daysCount <= 14) dateStep = 2;
  else if (daysCount <= 30) dateStep = 5;
  else if (daysCount <= 60) dateStep = 7;
  else dateStep = 10;

  ctx.textAlign = 'center';
  ctx.strokeStyle = gridColor;
  for (let d = 0; d <= daysCount; d += dateStep) {
    const x = getX(d);
    ctx.beginPath();
    ctx.moveTo(x, padTop);
    ctx.lineTo(x, padTop + plotH);
    ctx.stroke();
    if (points[d]) {
      ctx.fillText(points[d].dateStr, x, h - padBottom + 18);
    }
  }

  // 安全庫存線 (SS 紅色虛線)
  if (ssVal > 0) {
    const ssY = getY(ssVal);
    ctx.save();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padLeft, ssY);
    ctx.lineTo(w - padRight, ssY);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#ef4444';
    ctx.font = 'bold 11px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`SS (${ssVal} KG)`, padLeft + 10, ssY - 5);
  }

  // 再訂購點線 (ROP 琥珀色虛線)
  if (ropVal > 0) {
    const ropY = getY(ropVal);
    ctx.save();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(padLeft, ropY);
    ctx.lineTo(w - padRight, ropY);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#f59e0b';
    ctx.font = 'bold 11px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`ROP (${ropVal} KG)`, padLeft + 10, ropY - 5);
  }

  // 消耗與入庫折線
  ctx.beginPath();
  points.forEach((p, idx) => {
    const x = getX(p.day);
    const y = getY(p.stock);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });

  ctx.strokeStyle = '#06b6d4';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // 漸層陰影填充
  ctx.lineTo(getX(daysCount), getY(0));
  ctx.lineTo(getX(0), getY(0));
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
  grad.addColorStop(0, 'rgba(6, 182, 212, 0.2)');
  grad.addColorStop(1, 'rgba(6, 182, 212, 0.01)');
  ctx.fillStyle = grad;
  ctx.fill();

  // 節點繪製 (入庫到貨點特顯綠色，常規點按庫存狀態著色)
  points.forEach(p => {
    const x = getX(p.day);
    const y = getY(p.stock);
    ctx.beginPath();
    if (p.isRestock) {
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#10b981';
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (daysCount <= 30 || p.day % 2 === 0) {
      ctx.arc(x, y, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = p.stock <= ssVal ? '#ef4444' : (p.stock <= ropVal ? '#f59e0b' : '#06b6d4');
      ctx.fill();
      ctx.strokeStyle = chartDotBorder;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  });

  // 分析文字 (說明包含入庫回補與精準日期)
  if (insightEl) {
    insightEl.innerHTML = `
      <strong>【${displayName}】${daysCount} 天走勢預測：</strong>
      當前基準存量 <strong>${startStock.toFixed(0)} KG</strong>，日耗 <strong>${dailyRate.toFixed(1)} KG/天</strong>。
      折線圖已結合<strong>每日生產耗用</strong>與<strong>採購到貨入庫</strong>（預估涵蓋 ${totalRestocks} 次進貨回補 🟢），折線呈動態健康鋸齒安全水位，不再直線下降至零。
    `;
  }
}

// 11. 演示情境載入
function loadDemoScenario(type) {
  ['normal', 'rop', 'critical'].forEach(t => {
    const btn = document.getElementById(`scen-${t}`);
    if (btn) btn.classList.toggle('active', t === type);
  });

  simulatedDays = 0;
  totalDeductedNeatOil = 0;
  oilROPConfigs = JSON.parse(JSON.stringify(defaultOilConfigs));

  if (type === 'normal') {
    capacityRate = 1.0;
    showToast('🟢 已載入【正常庫存情境】', 'success');
  } else if (type === 'rop') {
    oilROPConfigs[2].currentStock = 850; // T-1206 ROP=907
    oilROPConfigs[1].currentStock = 550; // P-1213 ROP=587
    capacityRate = 1.1;
    showToast('🟡 已載入【達再訂購點 (ROP) 警示情境】', 'warning');
  } else if (type === 'critical') {
    oilROPConfigs[2].currentStock = 200;  // T-1206 SS=250
    oilROPConfigs[1].currentStock = 180;  // P-1213 SS=200
    capacityRate = 1.2;
    showToast('🔴 已載入【跌破安全存量危機情境】', 'danger');
  }

  const slider = document.getElementById('capacity-slider');
  const capVal = document.getElementById('capacity-val');
  if (slider) slider.value = Math.round(capacityRate * 100);
  if (capVal) capVal.textContent = `${Math.round(capacityRate * 100)}%`;

  updateTopMetrics();
  renderROPCards();
  renderTrendChart();
  saveToLocalStorage();
}

// 12. 更新參數
function updateOilStock(index, newStockVal) {
  const val = parseFloat(newStockVal);
  if (isNaN(val) || val < 0) return;
  oilROPConfigs[index].currentStock = val;
  oilROPConfigs[index].initialStock = val;
  renderROPCards();
  renderTrendChart();
  saveToLocalStorage();
  showToast(`已更新 [${oilROPConfigs[index].code}] 庫存為 ${val} KG`, 'success');
}

function updateSafetyStock(index, newSS) {
  const val = parseFloat(newSS);
  if (isNaN(val) || val < 0) return;
  oilROPConfigs[index].safetyStock = val;
  renderROPCards();
  renderTrendChart();
  saveToLocalStorage();
  showToast(`已更新 [${oilROPConfigs[index].code}] 安全庫存為 ${val} KG`, 'info');
}

function updateLeadTime(index, newLT) {
  const val = parseInt(newLT, 10);
  if (isNaN(val) || val < 1) return;
  oilROPConfigs[index].leadTime = val;
  renderROPCards();
  renderTrendChart();
  saveToLocalStorage();
  showToast(`已更新 [${oilROPConfigs[index].code}] 交期為 ${val} 天`, 'info');
}

function updateTopMetrics() {
  const neatEl = document.getElementById('top-neat-oil');
  const emulsionEl = document.getElementById('top-emulsion-oil');

  // 依現行 5 大助劑動態計算每日原液總耗量 (417.8 KG/天) 與油水日總耗量 (3,595.5 KG/天)
  let baseNeat = oilROPConfigs.reduce((sum, item) => sum + item.baseDailyDemand, 0);
  let effNeat = (baseNeat * capacityRate).toFixed(1);
  let baseEmulsion = consumptionData.reduce((sum, r) => {
    const days = r.days || calcDays(r.start_date, r.end_date);
    return sum + (Number(r.emulsion_consumption || 0) / days);
  }, 0);
  let effEmulsion = baseEmulsion.toFixed(1);
  if (baseEmulsion > 0) {
    effEmulsion = (baseEmulsion * capacityRate).toFixed(1);
  } else {
    effEmulsion = (3595.5 * capacityRate).toFixed(1);
  }

  if (neatEl) neatEl.innerHTML = `${effNeat} <span style="font-size: 1rem; font-weight: 500;">KG/天</span>`;
  if (emulsionEl) emulsionEl.innerHTML = `${Number(effEmulsion).toLocaleString()} <span style="font-size: 1rem; font-weight: 500;">KG/天</span>`;
}

// 13. 各油種單日原油耗量分布 (以各油種每日原油耗量 KG/天 與佔比為排行標準)
function renderMachineChart() {
  const container = document.getElementById('machine-bars-container');
  if (!container) return;
  container.innerHTML = '';

  const oilMap = {};
  let totalNeat = 0;
  consumptionData.forEach(item => {
    const days = calcDays(item.start_date, item.end_date);
    const dailyNeat = item.neat_oil_consumption / days;
    const key = (item.oil_type === 'T2227' ? 'T-2227' : item.oil_type);
    if (!oilMap[key]) oilMap[key] = 0;
    oilMap[key] += dailyNeat;
    totalNeat += dailyNeat;
  });

  const sortedOils = Object.keys(oilMap)
    .map(oil => ({
      oil,
      dailyNeat: parseFloat(oilMap[oil].toFixed(1)),
      pct: totalNeat > 0 ? ((oilMap[oil] / totalNeat) * 100).toFixed(1) : '0'
    }))
    .sort((a, b) => b.dailyNeat - a.dailyNeat);

  const maxVal = sortedOils.length > 0 ? sortedOils[0].dailyNeat : 100;

  const colorPalettes = [
    'linear-gradient(90deg, #06b6d4, #3b82f6)',
    'linear-gradient(90deg, #3b82f6, #6366f1)',
    'linear-gradient(90deg, #10b981, #06b6d4)',
    'linear-gradient(90deg, #f59e0b, #d97706)',
    'linear-gradient(90deg, #ec4899, #8b5cf6)',
    'linear-gradient(90deg, #8b5cf6, #3b82f6)'
  ];

  sortedOils.forEach((item, index) => {
    const percent = Math.round((item.dailyNeat / maxVal) * 100);
    const grad = colorPalettes[index % colorPalettes.length];

    const row = document.createElement('div');
    row.style.display = 'flex';
    row.style.alignItems = 'center';
    row.style.gap = '0.75rem';
    row.style.fontSize = '0.85rem';

    row.innerHTML = `
      <div style="width: 130px; font-weight: 700; color: var(--text-main); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${item.oil}">
        ${item.oil}
      </div>
      <div style="flex: 1; height: 10px; background: var(--meter-bg); border-radius: 5px; overflow: hidden;">
        <div style="width: ${percent}%; height: 100%; border-radius: 5px; background: ${grad}; transition: width 0.3s ease;"></div>
      </div>
      <div style="width: 130px; text-align: right; font-weight: 700; font-family: monospace; color: var(--accent-cyan); white-space: nowrap;">
        ${item.dailyNeat} KG <span style="font-size:0.75rem; color:var(--text-dim); font-weight:500;">(${item.pct}%)</span>
      </div>
    `;

    container.appendChild(row);
  });
}

// 14. 篩選與表格渲染
function applyFilters() {
  const selectedOil = document.getElementById('filter-oil').value;
  const selectedMachine = document.getElementById('filter-machine').value;

  let filtered = consumptionData.filter(item => {
    if (selectedOil !== 'all') {
      if (selectedOil === 'T-2227') {
        if (!item.oil_type.startsWith('T-2227') && !item.oil_type.startsWith('T2227')) return false;
        if (item.oil_type.includes('+')) return false;
      } else {
        if (item.oil_type !== selectedOil) return false;
      }
    }

    if (selectedMachine !== 'all') {
      if (item.machine_no !== selectedMachine) return false;
    }

    return true;
  });

  renderTable(filtered);
  document.getElementById('filtered-count').textContent = `顯示中：${filtered.length} 筆資料`;
}

function renderTable(list) {
  const tbody = document.getElementById('table-body');
  if (!tbody) return;
  tbody.innerHTML = '';

  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="10" style="text-align:center; padding:2rem; color:var(--text-dim);">查無符合條件之資料</td></tr>';
    return;
  }

  list.forEach((row, index) => {
    const concentration = ((row.neat_oil_consumption / row.emulsion_consumption) * 100).toFixed(2);
    const days = row.days || calcDays(row.start_date, row.end_date);
    const dailyNeat = row.daily_neat_oil_consumption || parseFloat((row.neat_oil_consumption / days).toFixed(4));

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td style="color:var(--text-dim);">${index + 1}</td>
      <td><strong style="color:var(--accent-cyan); font-family:monospace;">${escapeHtml(row.oil_type === 'T2227' ? 'T-2227' : row.oil_type)}</strong></td>
      <td><span class="card-category-badge badge-is" style="font-weight:700;">機台 ${escapeHtml(row.machine_no)}</span></td>
      <td><code>${row.start_date}</code></td>
      <td><code>${row.end_date}</code></td>
      <td style="text-align:center;"><span style="background:rgba(255,255,255,0.06); padding:0.15rem 0.5rem; border-radius:4px; font-family:monospace;">${days} 天</span></td>
      <td style="text-align:right; font-family:monospace; font-weight:800; color:var(--accent-cyan); font-size:0.95rem; background:rgba(6,182,212,0.06);">${dailyNeat.toFixed(2)}</td>
      <td style="text-align:right; font-family:monospace; font-size:0.92rem; color:var(--text-muted);">${row.neat_oil_consumption.toLocaleString()}</td>
      <td style="text-align:right; font-family:monospace; font-size:0.92rem;">${row.emulsion_consumption.toLocaleString()}</td>
      <td style="text-align:center;"><span style="background:rgba(16,185,129,0.15); color:var(--success); padding:0.2rem 0.6rem; border-radius:4px; font-weight:700; font-size:0.85rem;">${concentration} %</span></td>
    `;
    tbody.appendChild(tr);
  });
}

// 14-B. 第一頁底部真實資料雙分頁管理區 (近 5 年各月實際耗量 / 單機日耗基準)
let activeOilBottomTab = localStorage.getItem('barmag_oil_subtab') || 'history';
if (!['history', 'machine'].includes(activeOilBottomTab)) activeOilBottomTab = 'history';

function switchOilBottomTab(tab) {
  const validTab = ['history', 'machine'].includes(tab) ? tab : 'history';
  activeOilBottomTab = validTab;
  try { localStorage.setItem('barmag_oil_subtab', validTab); } catch (_) {}

  const tabs = ['history', 'machine'];
  tabs.forEach(t => {
    const panel = document.getElementById(`oil-subtab-${t}`);
    const btn = document.getElementById(`btn-oil-subtab-${t}`);
    const isActive = t === validTab;
    if (panel) panel.style.display = isActive ? 'block' : 'none';
    if (btn) {
      btn.className = isActive ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';
      btn.style.fontWeight = isActive ? '700' : '500';
    }
  });

  if (validTab === 'history') renderMonthlyHistoryTable();
  else if (validTab === 'machine') applyFilters();
}

function renderMonthlyHistoryTable() {
  const tbody = document.getElementById('hist-table-body');
  if (!tbody) return;

  const yearFilter = document.getElementById('hist-filter-year')?.value || '2026';
  const oilFilter = document.getElementById('hist-filter-oil')?.value || 'all';

  const source = (typeof cachedForecastData !== 'undefined' && cachedForecastData && cachedForecastData.oils)
    ? cachedForecastData
    : (typeof buildDefaultPerOilData === 'function' ? buildDefaultPerOilData() : null);

  if (!source || !source.oils) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:2rem; color:var(--text-dim);">尚無近 5 年歷史月耗量資料</td></tr>';
    return;
  }

  const rows = [];
  const oilOrder = (typeof FORECAST_OIL_ORDER !== 'undefined') ? FORECAST_OIL_ORDER : Object.keys(source.oils);
  oilOrder.forEach(code => {
    const oilObj = source.oils[code];
    if (!oilObj || !Array.isArray(oilObj.history)) return;
    const concPct = oilObj.concPct || 8;
    oilObj.history.forEach(h => {
      const mStr = String(h.month || '');
      if (yearFilter !== 'all' && !mStr.startsWith(yearFilter + '-')) return;
      if (oilFilter !== 'all' && code !== oilFilter) return;
      const oilKg = Number(h.oilKg || 0);
      const emulsionKg = Math.round(oilKg / (concPct / 100));
      rows.push({
        month: mStr,
        oilCode: code,
        concPct,
        color: oilObj.color || 'var(--accent-cyan)',
        doffCount: Number(h.doffCount || 0),
        weightTon: Number(h.weightTon || 0),
        oilKg,
        emulsionKg
      });
    });
  });

  rows.sort((a, b) => {
    if (b.month !== a.month) return b.month.localeCompare(a.month);
    return b.oilKg - a.oilKg;
  });

  const totalKg = rows.reduce((sum, r) => sum + r.oilKg, 0);
  const countEl = document.getElementById('hist-summary-count');
  if (countEl) {
    countEl.textContent = `顯示中：${rows.length} 筆 · 區間總耗量：${totalKg.toLocaleString()} KG`;
  }

  if (rows.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:2rem; color:var(--text-dim);">查無符合年份或油種條件之月耗紀錄</td></tr>';
    return;
  }

  tbody.innerHTML = rows.map(r => `
    <tr>
      <td style="text-align:center; font-family:monospace; font-weight:700;"><code>${escapeHtml(r.month)}</code></td>
      <td><strong style="color:${r.color}; font-family:monospace;">${escapeHtml(r.oilCode)}</strong></td>
      <td style="text-align:center;"><span style="background:rgba(16,185,129,0.15); color:var(--success); padding:0.2rem 0.6rem; border-radius:4px; font-weight:700; font-size:0.84rem;">${r.concPct}%</span></td>
      <td style="text-align:right; font-family:monospace; color:var(--text-muted);">${r.doffCount.toLocaleString()} 筆</td>
      <td style="text-align:right; font-family:monospace;">${r.weightTon.toFixed(2)} Ton</td>
      <td style="text-align:right; font-family:monospace; font-weight:800; color:var(--accent-cyan); font-size:0.95rem; background:rgba(6,182,212,0.06);">${r.oilKg.toLocaleString()} KG</td>
      <td style="text-align:right; font-family:monospace; color:var(--text-muted);">${r.emulsionKg.toLocaleString()} KG</td>
    </tr>
  `).join('');
}

// 15. 匯出 CSV 報表 (包含統計天數與每日原油耗量)
function exportToCSV() {
  const headers = ['編號', '油種代號', '機台', '開始日期', '結束日期', '統計天數(天)', '每日助劑耗量(KG/天)', '助劑原液總耗量(KG)', '油水總耗量(KG)', '配油濃度(%)'];
  const rows = consumptionData.map((r, i) => {
    const days = r.days || calcDays(r.start_date, r.end_date);
    const dailyNeat = r.daily_neat_oil_consumption || parseFloat((r.neat_oil_consumption / days).toFixed(4));
    return [
      i + 1,
      `"${r.oil_type}"`,
      `"${r.machine_no}"`,
      r.start_date,
      r.end_date,
      days,
      dailyNeat.toFixed(2),
      r.neat_oil_consumption,
      r.emulsion_consumption,
      ((r.neat_oil_consumption / r.emulsion_consumption) * 100).toFixed(2)
    ];
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = `紡絲油耗量日報表_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('📥 紡絲油每日耗量報表 (CSV) 已成功匯出！', 'success');
}

// 16. 主題切換 (白天模式 ☀️ ↔ 夜間模式 🌙 全局統一切換)
function initTheme() {
  const saved = localStorage.getItem('theme') || 'light';
  document.documentElement.setAttribute('data-theme', saved);
  updateThemeIcon(saved);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('theme', next);
  updateThemeIcon(next);
  renderTrendChart();
  renderSandTrendChart();
  renderROPCards();
  renderSandROPCards();
  renderMachineChart();
  showToast(next === 'light' ? '☀️ 已切換至白天模式 (高對比淺色清晰視圖)' : '🌙 已切換至夜間模式 (深色護眼工程視圖)', 'info');
}

function updateThemeIcon(theme) {
  const btn = document.getElementById('theme-toggle-btn');
  if (btn) {
    if (theme === 'dark') {
      btn.innerHTML = '<span style="font-size:1.05rem;">🌙</span> <span>夜間模式</span>';
      btn.title = '目前為夜間模式（深色底淺色字），點擊切換為白天模式';
    } else {
      btn.innerHTML = '<span style="font-size:1.05rem;">☀️</span> <span>白天模式</span>';
      btn.title = '目前為白天模式（淺色底深色字），點擊切換為夜間模式';
    }
  }
}

// 17. 訊息 Toast
function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = 'toast';
  let icon = 'ℹ️';
  if (type === 'success') icon = '✅';
  if (type === 'danger') icon = '🚨';
  if (type === 'warning') icon = '⚠️';

  toast.innerHTML = `<span>${icon}</span><span style="white-space:pre-line;">${escapeHtml(message)}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str);
}

// ========================================================
// 模組切換邏輯 (油劑 🛢️ ↔ 鐵砂 🏔️)
// ========================================================
function switchMainTab(tab) {
  console.log(`[Tab Switch] 切換模組分頁至: ${tab}`);
  currentMainTab = tab;
  try {
    document.documentElement.setAttribute('data-initial-tab', tab);
    localStorage.setItem('barmag_active_tab', tab);
    if (window.location.hash !== `#${tab}`) {
      history.replaceState(null, '', `#${tab}`);
    }
  } catch (_) {}
  const oilView = document.getElementById('oil-view');
  const sandView = document.getElementById('sand-view');
  const forecastView = document.getElementById('forecast-view');
  const tabBtnOil = document.getElementById('tab-btn-oil');
  const tabBtnSand = document.getElementById('tab-btn-sand');
  const tabBtnForecast = document.getElementById('tab-btn-forecast');
  const poModalBtn = document.getElementById('po-modal-btn');
  const sandPoNavBtn = document.getElementById('sand-po-nav-btn');

  if (tab === 'oil') {
    if (oilView) oilView.style.setProperty('display', 'block', 'important');
    if (sandView) sandView.style.setProperty('display', 'none', 'important');
    if (forecastView) forecastView.style.setProperty('display', 'none', 'important');
    if (tabBtnOil) tabBtnOil.classList.add('active');
    if (tabBtnSand) tabBtnSand.classList.remove('active');
    if (tabBtnForecast) tabBtnForecast.classList.remove('active');
    if (poModalBtn) poModalBtn.style.display = 'inline-flex';
    if (sandPoNavBtn) sandPoNavBtn.style.display = 'none';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(() => {
      try { renderTrendChart(); } catch (e) { console.error('renderTrendChart error:', e); }
    }, 50);
  } else if (tab === 'sand') {
    if (oilView) oilView.style.setProperty('display', 'none', 'important');
    if (sandView) sandView.style.setProperty('display', 'block', 'important');
    if (forecastView) forecastView.style.setProperty('display', 'none', 'important');
    if (tabBtnSand) tabBtnSand.classList.add('active');
    if (tabBtnOil) tabBtnOil.classList.remove('active');
    if (tabBtnForecast) tabBtnForecast.classList.remove('active');
    if (poModalBtn) poModalBtn.style.display = 'none';
    if (sandPoNavBtn) sandPoNavBtn.style.display = 'inline-flex';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    renderSandView();
  } else if (tab === 'forecast') {
    if (oilView) oilView.style.setProperty('display', 'none', 'important');
    if (sandView) sandView.style.setProperty('display', 'none', 'important');
    if (forecastView) forecastView.style.setProperty('display', 'block', 'important');
    if (tabBtnForecast) tabBtnForecast.classList.add('active');
    if (tabBtnOil) tabBtnOil.classList.remove('active');
    if (tabBtnSand) tabBtnSand.classList.remove('active');
    if (poModalBtn) poModalBtn.style.display = 'none';
    if (sandPoNavBtn) sandPoNavBtn.style.display = 'none';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    load5YearsForecastData();
    setTimeout(() => {
      try {
        if (cachedForecastData) {
          renderActiveForecastChart();
        }
      } catch (e) {
        console.error('renderForecastChart on switch tab error:', e);
      }
    }, 80);
  }
}
if (typeof window !== 'undefined') {
  window.switchMainTab = switchMainTab;
}

function handleExportCSV() {
  if (currentMainTab === 'sand') {
    exportSandToCSV();
  } else if (currentMainTab === 'forecast') {
    exportForecastCSV();
  } else {
    exportToCSV();
  }
}

// ========================================================
// 鐵砂耗材模組計算與渲染核心邏輯
// ========================================================

// 1. 單一配方單顆重 (g) 與單日需求 (KG) 計算
function getRecipeStats(r) {
  const coarseGrams = (Number(r.coarseCc) || 0) * SAND_BULK_DENSITY;
  const fineGrams = (Number(r.fineCc) || 0) * SAND_BULK_DENSITY;
  const totalGrams = coarseGrams + fineGrams;
  const packs = Number(r.dailyPacks) || 0;
  const dailyCoarseKg = (packs * coarseGrams) / 1000.0;
  const dailyFineKg = (packs * fineGrams) / 1000.0;
  return {
    coarseGrams,
    fineGrams,
    totalGrams,
    dailyCoarseKg,
    dailyFineKg
  };
}

// 2. 全廠粗砂、細砂單日總耗量彙總 (依全廠稼動率 capacityRate)
function getSandDailyTotals() {
  let totalPacks = 0;
  let totalCoarseKg = 0;
  let totalFineKg = 0;

  packRecipes.forEach(r => {
    const stats = getRecipeStats(r);
    totalPacks += (Number(r.dailyPacks) || 0);
    totalCoarseKg += stats.dailyCoarseKg;
    totalFineKg += stats.dailyFineKg;
  });

  return {
    totalPacks,
    coarseDailyDemand: parseFloat((totalCoarseKg * capacityRate).toFixed(2)),
    fineDailyDemand: parseFloat((totalFineKg * capacityRate).toFixed(2)),
    totalDailyKg: parseFloat(((totalCoarseKg + totalFineKg) * capacityRate).toFixed(2))
  };
}

// 3. 鐵砂建議請購量計算
function calcSandSuggestedOrder(typeKey) {
  const item = sandConfigs[typeKey];
  const totals = getSandDailyTotals();
  const d = typeKey === 'coarse' ? totals.coarseDailyDemand : totals.fineDailyDemand;
  const rop = Math.round((d * item.leadTime) + item.safetyStock);
  const targetStock = rop + Math.round(d * 5); // 補足至 ROP + 5天安全週轉
  const deficit = targetStock - item.currentStock;
  if (deficit <= 0) return { kg: 0, bags: 0, rop };
  const bags = Math.ceil(deficit / SAND_BAG_KG);
  return { kg: bags * SAND_BAG_KG, bags, rop };
}

// 4. 總渲染鐵砂介面
function renderSandView() {
  console.log('[Sand View] 正在渲染鐵砂耗材模組...');
  try { updateSandMetrics(); } catch (e) { console.warn('updateSandMetrics error:', e); }
  try { renderSandROPCards(); } catch (e) { console.warn('renderSandROPCards error:', e); }
  try { renderPackRecipeTable(); } catch (e) { console.warn('renderPackRecipeTable error:', e); }
  setTimeout(() => {
    try { renderSandTrendChart(); } catch (e) { console.warn('renderSandTrendChart error:', e); }
  }, 50);
}

// 5. 更新頂部 4 大統計卡片
function updateSandMetrics() {
  const totals = getSandDailyTotals();
  const coarseBags = (totals.coarseDailyDemand / SAND_BAG_KG).toFixed(1);
  const fineBags = (totals.fineDailyDemand / SAND_BAG_KG).toFixed(1);

  const coarseEl = document.getElementById('sand-top-coarse-kg');
  const coarseBagsEl = document.getElementById('sand-top-coarse-bags');
  if (coarseEl) coarseEl.innerHTML = `${totals.coarseDailyDemand.toLocaleString()} <span style="font-size: 1rem; font-weight: 500;">KG/天</span>`;
  if (coarseBagsEl) coarseBagsEl.textContent = ''; coarseBagsEl.style.display = 'none';

  const fineEl = document.getElementById('sand-top-fine-kg');
  const fineBagsEl = document.getElementById('sand-top-fine-bags');
  if (fineEl) fineEl.innerHTML = `${totals.fineDailyDemand.toLocaleString()} <span style="font-size: 1rem; font-weight: 500;">KG/天</span>`;
  if (fineBagsEl) fineBagsEl.textContent = ''; fineBagsEl.style.display = 'none';

  const packsEl = document.getElementById('sand-top-total-packs');
  const weightEl = document.getElementById('sand-top-total-weight');
  if (packsEl) packsEl.innerHTML = `${totals.totalPacks} <span style="font-size: 1rem; font-weight: 500;">顆/天</span>`;
  if (weightEl) weightEl.textContent = `全廠雙砂日耗: ${totals.totalDailyKg.toLocaleString()} KG`;

  // 檢查是否有任一砂種達 ROP
  let alertCount = 0;
  const coarseRop = (totals.coarseDailyDemand * sandConfigs.coarse.leadTime) + sandConfigs.coarse.safetyStock;
  const fineRop = (totals.fineDailyDemand * sandConfigs.fine.leadTime) + sandConfigs.fine.safetyStock;

  if (sandConfigs.coarse.currentStock <= coarseRop) alertCount++;
  if (sandConfigs.fine.currentStock <= fineRop) alertCount++;

  const alertCountEl = document.getElementById('sand-top-alert-count');
  const alertDescEl = document.getElementById('sand-top-alert-desc');
  const alertIconEl = document.getElementById('sand-alert-icon');
  const navBadge = document.getElementById('sand-po-badge');

  if (navBadge) navBadge.textContent = alertCount;

  if (alertCountEl) {
    if (alertCount > 0) {
      alertCountEl.style.color = 'var(--danger)';
      alertCountEl.textContent = `${alertCount} 種警戒`;
      if (alertDescEl) alertDescEl.textContent = '存量達 ROP，請立即開立請購單';
      if (alertIconEl) {
        alertIconEl.style.background = 'var(--danger-bg)';
        alertIconEl.style.color = 'var(--danger)';
        alertIconEl.textContent = '⚠';
      }
    } else {
      alertCountEl.style.color = 'var(--success)';
      alertCountEl.textContent = '0 種';
      if (alertDescEl) alertDescEl.textContent = '粗細砂庫存充足';
      if (alertIconEl) {
        alertIconEl.style.background = 'var(--success-bg)';
        alertIconEl.style.color = 'var(--success)';
        alertIconEl.textContent = '✓';
      }
    }
  }
}

// 6. 渲染粗砂與細砂 ROP 卡片 (全新頂級工業科技儀表板設計)
function renderSandROPCards() {
  const container = document.getElementById('sand-rop-cards-grid');
  if (!container) return;
  container.innerHTML = '';

  const totals = getSandDailyTotals();

  ['coarse', 'fine'].forEach(key => {
    const item = sandConfigs[key];
    const isCoarse = key === 'coarse';
    const d = isCoarse ? totals.coarseDailyDemand : totals.fineDailyDemand;
    const rop = Math.round((d * item.leadTime) + item.safetyStock);
    const isAlert = item.currentStock <= rop;
    const isCritical = item.currentStock <= item.safetyStock;

    const bags = (item.currentStock / SAND_BAG_KG).toFixed(1);
    const ropBags = Math.ceil(rop / SAND_BAG_KG);
    const dBags = (d / SAND_BAG_KG).toFixed(2);

    const targetMax = Math.max(item.initialStock * 1.25, rop * 1.5, 200);
    const stockPct = Math.min(100, Math.max(0, (item.currentStock / targetMax) * 100));

    let cardStateClass = 'is-safe';
    let meterGradient = 'linear-gradient(90deg, #10b981, #06b6d4)';
    let alertBadge = `<span class="rop-status-badge rop-status-safe">● 存量充足</span>`;

    if (isCritical) {
      cardStateClass = 'is-critical';
      meterGradient = 'linear-gradient(90deg, #ef4444, #dc2626)';
      alertBadge = `<span class="rop-status-badge rop-status-crit">🚨 跌破安全量</span>`;
    } else if (isAlert) {
      cardStateClass = 'is-warning';
      meterGradient = isCoarse ? 'linear-gradient(90deg, #f59e0b, #d97706)' : 'linear-gradient(90deg, #06b6d4, #3b82f6)';
      alertBadge = `<span class="rop-status-badge rop-status-warn">⚠️ 達再訂購點</span>`;
    }

    const deficitBags = Math.ceil((rop - item.currentStock) / SAND_BAG_KG);
    const suggestedKg = isAlert ? Math.max(0, deficitBags * SAND_BAG_KG) : 0;

    const card = document.createElement('div');
    card.className = `rop-oil-card ${cardStateClass}`;

    card.innerHTML = `
      <!-- 卡片 Header：粗砂/細砂大標題與警示標籤 (方案 A: 精簡俐落) -->
      <div class="rop-card-header">
        <div class="rop-card-identity">
          <span class="rop-oil-code">${isCoarse ? '🪨 粗砂' : '✨ 細砂'}</span>
        </div>
        <div>${alertBadge}</div>
      </div>


      <!-- 核心存量 Hero 區塊 -->
      <div class="rop-stock-hero">
        <div class="rop-stock-label-row">
          <span class="rop-stock-label">🏔️ 即時鐵砂庫存</span>
          <span class="rop-demand-badge" title="組件更換日耗量">日耗 d: ${d.toFixed(1)} KG/天</span>
        </div>

        <div class="rop-stock-input-row">
          <div class="rop-stock-input-wrap">
            <input type="number" step="25" min="0" class="rop-stock-input" 
                   value="${item.currentStock.toFixed(1)}" 
                   title="直接輸入數值修改鐵砂存量"
                   onchange="updateSandStock('${key}', this.value)">
            <span class="rop-stock-unit">KG</span>
          </div>

        </div>

        <!-- 水位健康條 -->
        <div class="rop-meter-wrapper">
          <div class="rop-meter-track" title="庫存健康度: ${stockPct.toFixed(0)}%">
            <div class="rop-meter-fill" style="width: ${stockPct}%; background: ${meterGradient};"></div>
          </div>
          <div class="rop-meter-labels">
            <span>安全儲備 SS: ${item.safetyStock} KG</span>
            <span>再訂購線 ROP: ${rop.toLocaleString()} KG</span>
          </div>
        </div>
      </div>

      <!-- 參數設定矩陣：安全庫存 (SS) 與 採購交期 (L) -->
      <div class="rop-params-grid" style="grid-template-columns: 1fr 1fr 1fr;">
        <div class="rop-param-box">
          <div class="rop-param-header">🛡️ 安全庫存 (SS)</div>
          <div class="rop-param-field-row">
            <input type="number" min="0" step="25" class="rop-param-input" 
                   value="${item.safetyStock}" 
                   title="修改鐵砂安全庫存值"
                   onchange="updateSandSafetyStock('${key}', this.value)">
            <span class="rop-param-unit">KG</span>
          </div>
        </div>
        <div class="rop-param-box">
          <div class="rop-param-header">⏱️ 到貨交期 (L)</div>
          <div class="rop-param-field-row">
            <input type="number" min="1" max="60" class="rop-param-input" 
                   value="${item.leadTime}" 
                   title="修改鐵砂到貨交期天數"
                   onchange="updateSandLeadTime('${key}', this.value)">
            <span class="rop-param-unit">天</span>
          </div>
        </div>
        <div class="rop-param-box">
          <div class="rop-param-header">⚡ 日消耗率 (d)</div>
          <div style="font-family:monospace; font-weight:700; font-size:0.95rem; color:var(--text-main); padding-top:0.15rem;">
            ${d.toFixed(1)} <span style="font-size:0.72rem; color:var(--text-dim);">KG</span>
          </div>
        </div>
      </div>

      <!-- 再訂購點 (ROP) 門檻橫條 -->
      <div class="rop-target-strip ${isAlert ? '' : 'is-safe-strip'}">
        <div class="rop-target-label">
          <span>📌 再訂購點 (ROP)</span>
        </div>
        <div style="display:flex; align-items:baseline;">
          <span class="rop-target-val ${isAlert ? '' : 'safe-text'}">${rop.toLocaleString()}</span>
          <span class="rop-target-sub">KG</span>
        </div>
      </div>

      <!-- 底部建議採購量與快捷回補按鈕組 -->
      <div class="rop-footer-actions">
        <div class="rop-order-info">
          <span class="rop-order-label">建議請購補貨</span>
          <span class="rop-order-qty" style="color: ${isAlert ? 'var(--warning)' : 'var(--text-dim)'};">
            ${isAlert ? `${suggestedKg.toLocaleString()} KG` : '0 KG (存量充足)'}
          </span>
        </div>
        <div class="rop-quick-btns">
          <button class="rop-chip-btn" onclick="quickReplenishSand('${key}', 10)" title="快速入庫 +250 KG">+250 KG</button>
          <button class="rop-chip-btn rop-chip-btn-primary" onclick="quickReplenishSand('${key}', 20)" title="快速入庫 +500 KG">+500 KG</button>
        </div>
      </div>
    `;

    container.appendChild(card);
  });
}

// 7. 渲染 PACK 型號配方表格
function renderPackRecipeTable() {
  const tbody = document.getElementById('sand-recipe-tbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  packRecipes.forEach((r) => {
    const stats = getRecipeStats(r);
    const tr = document.createElement('tr');
    tr.style.borderBottom = '1px solid var(--border-color)';
    tr.style.transition = 'background 0.15s ease';
    tr.innerHTML = `
      <td style="padding: 0.5rem 0.75rem;">
        <input type="text" value="${escapeHtml(r.packType)}" class="recipe-input" 
               style="width: 100%; max-width: 160px; min-width: 100px; padding: 0.35rem 0.6rem; font-size: 0.92rem; font-weight: 600; text-align: left; border-radius: 4px;" 
               onchange="updatePackType('${r.id}', this.value)" title="點擊直接修改 PACK 型號名稱">
      </td>
      <td style="padding: 0.5rem 0.75rem; text-align: right;">
        <input type="number" min="0" value="${r.dailyPacks}" class="recipe-input" 
               style="width: 100%; max-width: 95px; min-width: 70px; padding: 0.35rem 0.6rem; font-size: 0.92rem; font-weight: 600; text-align: right; border-radius: 4px;" 
               onchange="updatePackDaily('${r.id}', this.value)" title="點擊直接修改單日更換組件顆數">
      </td>
      <td style="padding: 0.5rem 0.75rem; text-align: right;">
        <input type="number" min="0" step="1" value="${r.coarseCc}" class="recipe-input" 
               style="width: 100%; max-width: 95px; min-width: 70px; padding: 0.35rem 0.6rem; font-size: 0.92rem; font-weight: 600; text-align: right; color: var(--accent-amber); border-radius: 4px;" 
               onchange="updatePackCoarseCc('${r.id}', this.value)" title="點擊直接修改粗砂容積 (c.c.)">
      </td>
      <td style="padding: 0.5rem 0.75rem; text-align: right; font-family: monospace; font-size: 0.95rem; font-weight: 700; color: var(--accent-amber);">
        ${stats.coarseGrams.toFixed(1)} g
      </td>
      <td style="padding: 0.5rem 0.75rem; text-align: right;">
        <input type="number" min="0" step="1" value="${r.fineCc}" class="recipe-input" 
               style="width: 100%; max-width: 95px; min-width: 70px; padding: 0.35rem 0.6rem; font-size: 0.92rem; font-weight: 600; text-align: right; color: var(--accent-cyan); border-radius: 4px;" 
               onchange="updatePackFineCc('${r.id}', this.value)" title="點擊直接修改細砂容積 (c.c.)">
      </td>
      <td style="padding: 0.5rem 0.75rem; text-align: right; font-family: monospace; font-size: 0.95rem; font-weight: 700; color: var(--accent-cyan);">
        ${stats.fineGrams.toFixed(1)} g
      </td>
      <td style="padding: 0.5rem 0.75rem; text-align: center;">
        <div style="display: flex; gap: 0.35rem; justify-content: center;">
          <button class="btn btn-secondary btn-sm" onclick="openAddRecipeModal('${r.id}')" style="padding: 0.25rem 0.5rem; font-size: 0.8rem;" title="開啟彈窗詳細編輯此型號">✏️</button>
          <button class="btn btn-danger btn-sm" onclick="deletePackRecipe('${r.id}')" style="padding: 0.25rem 0.5rem; font-size: 0.8rem;" title="刪除此型號">✕</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

// 8. 配方動態修改事件 (表格直接編輯)
function updatePackType(id, val) {
  const item = packRecipes.find(r => r.id === id);
  if (item) {
    item.packType = val.trim() || 'PACK';
    saveToLocalStorage();
  }
}

function updatePackDaily(id, val) {
  const item = packRecipes.find(r => r.id === id);
  if (item) {
    item.dailyPacks = Math.max(0, parseInt(val, 10) || 0);
    saveToLocalStorage();
    renderSandView();
  }
}

function updatePackCoarseCc(id, val) {
  const item = packRecipes.find(r => r.id === id);
  if (item) {
    item.coarseCc = Math.max(0, parseFloat(val) || 0);
    saveToLocalStorage();
    renderSandView();
  }
}

function updatePackFineCc(id, val) {
  const item = packRecipes.find(r => r.id === id);
  if (item) {
    item.fineCc = Math.max(0, parseFloat(val) || 0);
    saveToLocalStorage();
    renderSandView();
  }
}

function addNewPackRecipe() {
  const newId = 'p_' + Date.now();
  packRecipes.push({
    id: newId,
    packType: 'T289-3',
    dailyPacks: 25,
    coarseCc: 50,
    fineCc: 18
  });
  saveToLocalStorage();
  renderSandView();
  showToast('➕ 已在表格新增 PACK 型號配方！比重係數固定為 2.2 g/c.c.', 'info');
}

function deletePackRecipe(id) {
  if (packRecipes.length <= 1) {
    showToast('至少需保留一種 PACK 型號配方', 'warning');
    return;
  }
  packRecipes = packRecipes.filter(r => r.id !== id);
  saveToLocalStorage();
  renderSandView();
  showToast('🗑️ 已移除該 PACK 型號', 'info');
}

function resetPackRecipes() {
  packRecipes = JSON.parse(JSON.stringify(defaultPackRecipes));
  saveToLocalStorage();
  renderSandView();
  showToast('🔄 已重設為工廠預設 PACK 型號配方庫', 'success');
}

// 8.1 主管自訂配方彈窗控制 (清晰表單 + 即時換算預覽)
function openAddRecipeModal(editId = null) {
  const modal = document.getElementById('custom-recipe-modal');
  if (!modal) return;

  const titleEl = document.getElementById('custom-recipe-modal-title');
  const idInput = document.getElementById('recipe-modal-edit-id');
  const typeInput = document.getElementById('recipe-modal-type');
  const coarseInput = document.getElementById('recipe-modal-coarse-cc');
  const fineInput = document.getElementById('recipe-modal-fine-cc');
  const dailyInput = document.getElementById('recipe-modal-daily-packs');

  if (editId) {
    const item = packRecipes.find(r => r.id === editId);
    if (item) {
      if (titleEl) titleEl.textContent = `✏️ 編輯 PACK 配方：${item.packType}`;
      if (idInput) idInput.value = item.id;
      if (typeInput) typeInput.value = item.packType;
      if (coarseInput) coarseInput.value = item.coarseCc;
      if (fineInput) fineInput.value = item.fineCc;
      if (dailyInput) dailyInput.value = item.dailyPacks;
    }
  } else {
    if (titleEl) titleEl.textContent = `⚙️ 主管自訂 PACK 組件配方輸入`;
    if (idInput) idInput.value = '';
    if (typeInput) typeInput.value = '';
    if (coarseInput) coarseInput.value = 52;
    if (fineInput) fineInput.value = 18;
    if (dailyInput) dailyInput.value = 50;
  }

  updateRecipeModalPreview();
  modal.classList.add('active');
}

function closeAddRecipeModal() {
  const modal = document.getElementById('custom-recipe-modal');
  if (modal) modal.classList.remove('active');
}

function updateRecipeModalPreview() {
  const coarseCc = parseFloat(document.getElementById('recipe-modal-coarse-cc')?.value) || 0;
  const fineCc = parseFloat(document.getElementById('recipe-modal-fine-cc')?.value) || 0;
  const dailyPacks = parseInt(document.getElementById('recipe-modal-daily-packs')?.value, 10) || 0;

  const coarseG = coarseCc * SAND_BULK_DENSITY;
  const fineG = fineCc * SAND_BULK_DENSITY;
  const totalG = coarseG + fineG;
  const dailyKg = (dailyPacks * totalG) / 1000.0;

  const coarseGEl = document.getElementById('modal-coarse-g-preview');
  const fineGEl = document.getElementById('modal-fine-g-preview');
  const totalGEl = document.getElementById('modal-total-g-preview');
  const dailyKgEl = document.getElementById('modal-daily-kg-preview');

  if (coarseGEl) coarseGEl.textContent = `${coarseG.toFixed(1)} g`;
  if (fineGEl) fineGEl.textContent = `${fineG.toFixed(1)} g`;
  if (totalGEl) totalGEl.textContent = `${totalG.toFixed(1)} g`;
  if (dailyKgEl) dailyKgEl.textContent = `${dailyKg.toFixed(2)} KG/天`;
}

function saveCustomRecipeFromModal() {
  const idInput = document.getElementById('recipe-modal-edit-id');
  const typeInput = document.getElementById('recipe-modal-type');
  const coarseInput = document.getElementById('recipe-modal-coarse-cc');
  const fineInput = document.getElementById('recipe-modal-fine-cc');
  const dailyInput = document.getElementById('recipe-modal-daily-packs');

  const editId = idInput ? idInput.value : '';
  const packType = typeInput ? typeInput.value.trim() : '';
  const coarseCc = parseFloat(coarseInput?.value) || 0;
  const fineCc = parseFloat(fineInput?.value) || 0;
  const dailyPacks = parseInt(dailyInput?.value, 10) || 0;

  if (!packType) {
    showToast('請輸入 PACK 組件型號名稱 (如 A29-18D)', 'warning');
    return;
  }

  if (coarseCc <= 0 && fineCc <= 0) {
    showToast('粗砂與細砂容積至少需填寫一項', 'warning');
    return;
  }

  if (editId) {
    const item = packRecipes.find(r => r.id === editId);
    if (item) {
      item.packType = packType;
      item.coarseCc = coarseCc;
      item.fineCc = fineCc;
      item.dailyPacks = dailyPacks;
    }
  } else {
    packRecipes.push({
      id: 'p_' + Date.now(),
      packType: packType,
      dailyPacks: dailyPacks,
      coarseCc: coarseCc,
      fineCc: fineCc
    });
  }

  saveToLocalStorage();
  renderSandView();
  closeAddRecipeModal();
  showToast(`✅ 主管配方【${packType}】儲存成功！全廠日耗與 ROP 已同步更新！`, 'success');
}

function resetPackRecipes() {
  packRecipes = JSON.parse(JSON.stringify(defaultPackRecipes));
  saveToLocalStorage();
  renderSandView();
  showToast('🔄 已重設為工廠預設 PACK 型號配方庫', 'success');
}

// 9. 鐵砂庫存與 ROP 參數修改事件
function updateSandStock(key, val) {
  const item = sandConfigs[key];
  if (item) {
    item.currentStock = Math.max(0, parseFloat(val) || 0);
    saveToLocalStorage();
    renderSandView();
  }
}

function updateSandLeadTime(key, val) {
  const item = sandConfigs[key];
  if (item) {
    item.leadTime = Math.max(1, parseInt(val, 10) || 1);
    saveToLocalStorage();
    renderSandView();
  }
}

function updateSandSafetyStock(key, val) {
  const item = sandConfigs[key];
  if (item) {
    item.safetyStock = Math.max(0, parseFloat(val) || 0);
    saveToLocalStorage();
    renderSandView();
  }
}

function quickReplenishSand(key, bags) {
  const item = sandConfigs[key];
  if (item) {
    const addKg = bags * SAND_BAG_KG;
    item.currentStock += addKg;
    saveToLocalStorage();
    renderSandView();
    showToast(`✅ 快速補貨：【${item.name} (${item.code})】增加 +${addKg} KG，目前存量 ${item.currentStock.toFixed(1)} KG`, 'success');
  }
}

// ========================================================
// 9.1 ChangePack.csv 更換資料庫動態串接與真實更換量載入
// ========================================================

// 離線備援真實資料集 (來自 ChangePack.csv 歷史真實記錄)
const offlineChangePackData = {
  dates: [
    { date: '2019/01/02', totalPacks: 65 },
    { date: '2019/01/03', totalPacks: 72 },
    { date: '2019/01/04', totalPacks: 58 },
    { date: '2019/01/05', totalPacks: 81 },
    { date: '2019/01/06', totalPacks: 69 },
    { date: '2019/01/07', totalPacks: 75 }
  ],
  stats: {
    '2019/01/02': {
      date: '2019/01/02',
      totalPacks: 65,
      packs: { 'A20': 18, 'A29': 22, 'T280-2': 10, 'T315-5': 6, 'B001-9': 4, 'A20-5': 3, 'T109-B': 2 }
    },
    '2019/01/03': {
      date: '2019/01/03',
      totalPacks: 72,
      packs: { 'A20': 20, 'A29': 25, 'T280-2': 12, 'T315-5': 7, 'B001-9': 5, 'A19-1': 3 }
    },
    '2019/01/04': {
      date: '2019/01/04',
      totalPacks: 58,
      packs: { 'A20': 15, 'A29': 20, 'T280-2': 8, 'T315-5': 6, 'B001-9': 5, 'T289-3': 4 }
    },
    '2019/01/05': {
      date: '2019/01/05',
      totalPacks: 81,
      packs: { 'A20': 24, 'A29': 28, 'T280-2': 14, 'T315-5': 8, 'B001-9': 4, 'A20-5': 3 }
    },
    '2019/01/06': {
      date: '2019/01/06',
      totalPacks: 69,
      packs: { 'A20': 19, 'A29': 23, 'T280-2': 11, 'T315-5': 7, 'B001-9': 5, 'T109-C1': 4 }
    },
    '2019/01/07': {
      date: '2019/01/07',
      totalPacks: 75,
      packs: { 'A20': 22, 'A29': 26, 'T280-2': 12, 'T315-5': 8, 'B001-9': 4, 'A29-18D': 3 }
    }
  }
};

// 雲端後端 HTTPS API 位址 (部署 Render 後可填入此處，或在網頁彈窗內直接輸入儲存)
const DEFAULT_CLOUD_API_URL = 'https://barmag-inventory-api.onrender.com';

function getCloudApiBase() {
  try {
    const params = new URLSearchParams(window.location.search);
    const qApi = params.get('api');
    if (qApi && qApi.startsWith('http')) {
      localStorage.setItem('barmag_cloud_api_url', qApi.replace(/\/+$/, ''));
      return qApi.replace(/\/+$/, '');
    }
    return (localStorage.getItem('barmag_cloud_api_url') || DEFAULT_CLOUD_API_URL).replace(/\/+$/, '');
  } catch (_) {
    return DEFAULT_CLOUD_API_URL;
  }
}

// 動態決定 API 請求路徑 (支援本機 localhost:3000、file://、以及 Netlify HTTPS 連線雲端後端)
function apiUrl(path) {
  const cleanPath = path.startsWith('/') ? path : '/' + path;
  if (typeof window !== 'undefined') {
    const isLocalHost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' || window.location.protocol === 'file:';
    if (!isLocalHost) {
      const cloudBase = getCloudApiBase();
      if (cloudBase) return `${cloudBase}${cleanPath}`;
      return cleanPath;
    }
    if (window.location.port !== '3000') {
      const host = window.location.hostname || 'localhost';
      return `http://${host}:3000${cleanPath}`;
    }
  }
  return cleanPath;
}

function saveCloudApiUrl() {
  const input = document.getElementById('modal-cloud-api-input');
  if (!input) return;
  const val = input.value.trim().replace(/\/+$/, '');
  if (val && !val.startsWith('http')) {
    showToast('請輸入完整的 https:// 雲端後端網址', 'warning');
    return;
  }
  localStorage.setItem('barmag_cloud_api_url', val);
  showToast(val ? '☁️ 已儲存雲端後端網址，正在連線測試...' : '已清除雲端後端網址', 'info');
  connectDatabaseNow();
}

let currentLoadedChangePackDate = null;

// 初始化日期下拉選單
async function initChangePackDateSelector() {
  const select = document.getElementById('changepack-date-select');
  if (!select) return;

  try {
    const res = await fetch(apiUrl('/api/sand/dates'));
    if (res.ok) {
      const json = await res.json();
      if (json.success && Array.isArray(json.dates) && json.dates.length > 0) {
        populateDateOptions(select, json.dates);
        const sourceTag = document.getElementById('changepack-source-tag');
        if (sourceTag) {
          if (json.source === 'database') {
            sourceTag.textContent = `ChangePack 資料庫直連 (${json.totalRecords.toLocaleString()} 筆 / ${json.count} 天)`;
            sourceTag.style.background = 'rgba(16,185,129,0.2)';
            sourceTag.style.color = 'var(--success)';
          } else {
            sourceTag.textContent = `ChangePack.csv (已連線 ${json.count} 天)`;
          }
        }
        return;
      }
    }
  } catch (err) {
    console.warn('無法連線後端 /api/sand/dates，啟用離線資料集:', err.message);
  }

  // 離線備援模式
  populateDateOptions(select, offlineChangePackData.dates);
  const sourceTag = document.getElementById('changepack-source-tag');
  if (sourceTag) sourceTag.textContent = 'ChangePack (離線備援真實集)';
}

function populateDateOptions(select, dates) {
  select.innerHTML = '';
  // 取前 60 個日期避免選單過長
  const displayDates = dates.slice(0, 60);
  displayDates.forEach((d, idx) => {
    const opt = document.createElement('option');
    opt.value = d.date;
    opt.textContent = `${d.date} (更換 ${d.totalPacks} 顆)`;
    if (idx === 0) opt.selected = true;
    select.appendChild(opt);
  });
}

// 依選定日期載入真實更換量至 PACK 配方對照表
async function loadSelectedChangePackDate() {
  const select = document.getElementById('changepack-date-select');
  if (!select || !select.value) {
    showToast('請先選擇更換日期', 'warning');
    return;
  }

  const targetDate = select.value;
  let statData = null;

  try {
    const res = await fetch(apiUrl(`/api/sand/daily-stats?date=${encodeURIComponent(targetDate)}`));
    if (res.ok) {
      const json = await res.json();
      if (json.success && json.data) {
        statData = json.data;
      }
    }
  } catch (err) {
    console.warn('API 查詢失敗，改採離線數據');
  }

  if (!statData) {
    statData = offlineChangePackData.stats[targetDate] || {
      date: targetDate,
      totalPacks: 65,
      packs: { 'A20': 18, 'A29': 22, 'T280-2': 10, 'T315-5': 6, 'B001-9': 4 }
    };
  }

  currentLoadedChangePackDate = statData.date;
  const packsMap = statData.packs || {};

  // 1. 更新對照表中既有型號的更換顆數 (若當日未更換則設為 0)
  packRecipes.forEach(r => {
    if (packsMap.hasOwnProperty(r.packType)) {
      r.dailyPacks = packsMap[r.packType];
    } else {
      r.dailyPacks = 0;
    }
  });

  // 2. 若 CSV 中有新型號尚不在配方庫中，自動加入對照表 (預設容積 50 cc / 18 cc)
  Object.entries(packsMap).forEach(([model, count]) => {
    const exists = packRecipes.some(r => r.packType.toUpperCase() === model.toUpperCase());
    if (!exists) {
      packRecipes.push({
        id: 'p_' + Date.now() + Math.random().toString(36).substr(2, 3),
        packType: model,
        dailyPacks: count,
        coarseCc: 50,
        fineCc: 18
      });
    }
  });

  // 重新計算並渲染
  saveToLocalStorage();
  renderSandView();

  const totals = getSandDailyTotals();
  const summaryEl = document.getElementById('changepack-summary-text');
  if (summaryEl) {
    summaryEl.innerHTML = `✅ 已帶入 <strong>[${statData.date}]</strong> 更換：共 <strong>${statData.totalPacks} 顆 PACK</strong> ➔ 粗砂消耗 <strong style="color:var(--accent-amber);">${totals.coarseDailyDemand.toFixed(1)} KG</strong> | 細砂消耗 <strong style="color:var(--accent-cyan);">${totals.fineDailyDemand.toFixed(1)} KG</strong>`;
  }

  showToast(`📂 成功從 ChangePack 載入【${statData.date}】數據（換裝 ${statData.totalPacks} 顆組件）！`, 'success');
}

// 依當前載入之更換量扣除粗細砂即時庫存
function deductLoadedPackStock() {
  const totals = getSandDailyTotals();
  if (totals.totalPacks === 0) {
    showToast('目前更換顆數為 0，請先載入或設定 PACK 更換顆數', 'warning');
    return;
  }

  const coarseLoss = totals.coarseDailyDemand;
  const fineLoss = totals.fineDailyDemand;

  sandConfigs.coarse.currentStock = Math.max(0, parseFloat((sandConfigs.coarse.currentStock - coarseLoss).toFixed(1)));
  sandConfigs.fine.currentStock = Math.max(0, parseFloat((sandConfigs.fine.currentStock - fineLoss).toFixed(1)));
  sandSimulatedDays += 1;
  totalDeductedCoarseKg += coarseLoss;
  totalDeductedFineKg += fineLoss;

  saveToLocalStorage();
  renderSandView();
  syncSandDeductToDatabase(coarseLoss, fineLoss);

  const dateLabel = currentLoadedChangePackDate ? `[${currentLoadedChangePackDate}]` : '當日';
  showToast(`🏭 已成功扣除 ${dateLabel} 鐵砂消耗：粗砂 -${coarseLoss.toFixed(1)} KG，細砂 -${fineLoss.toFixed(1)} KG！`, 'success');
}

// 10. 鐵砂每日扣除模擬
function simulateSandDay(days = 1) {
  const totals = getSandDailyTotals();
  const coarseLoss = totals.coarseDailyDemand * days;
  const fineLoss = totals.fineDailyDemand * days;

  sandConfigs.coarse.currentStock = Math.max(0, sandConfigs.coarse.currentStock - coarseLoss);
  sandConfigs.fine.currentStock = Math.max(0, sandConfigs.fine.currentStock - fineLoss);

  sandSimulatedDays += days;
  totalDeductedCoarseKg += coarseLoss;
  totalDeductedFineKg += fineLoss;

  saveToLocalStorage();
  renderSandView();
  syncSandDeductToDatabase(coarseLoss, fineLoss);
  showToast(`🏭 鐵砂扣除模擬【${days} 天】：\n粗砂扣除 ${coarseLoss.toFixed(1)} KG，細砂扣除 ${fineLoss.toFixed(1)} KG`, 'info');
}

function resetSandInventory() {
  sandConfigs = JSON.parse(JSON.stringify(defaultSandConfigs));
  sandSimulatedDays = 0;
  totalDeductedCoarseKg = 0;
  totalDeductedFineKg = 0;
  saveToLocalStorage();
  renderSandView();
  showToast('🔄 已重設鐵砂庫存至初始基準量 (粗砂 1,500 KG / 細砂 800 KG)', 'success');
}

// 11. 鐵砂到貨入庫 Modal 控制
function openSandRestockModal() {
  const modal = document.getElementById('sand-restock-modal');
  if (modal) {
    const dateInput = document.getElementById('sand-restock-date');
    if (dateInput && !dateInput.value) {
      dateInput.value = getTodayDateString();
    }
    modal.classList.add('active');
    updateSandRestockKgDisplay();
  }
}

function closeSandRestockModal() {
  const modal = document.getElementById('sand-restock-modal');
  if (modal) modal.classList.remove('active');
}

function setSandRestockBags(kg) {
  const input = document.getElementById('sand-restock-bags');
  if (input) {
    input.value = kg;
    updateSandRestockKgDisplay();
  }
}

function updateSandRestockKgDisplay() {
  const input = document.getElementById('sand-restock-bags');
  const hint = document.getElementById('sand-restock-kg-hint');
  if (input && hint) {
    const kg = parseFloat(input.value) || 0;
    const tons = (kg / 1000).toFixed(2);
    hint.textContent = `入庫重量：${kg.toLocaleString()} KG (${tons} 公噸)`;
  }
}

function confirmSandRestock() {
  const select = document.getElementById('sand-restock-type-select');
  const input = document.getElementById('sand-restock-bags');
  const dateInput = document.getElementById('sand-restock-date');
  if (!select || !input) return;

  const key = select.value;
  const addKg = parseFloat(input.value);
  const restockDate = (dateInput && dateInput.value) ? dateInput.value : getTodayDateString();

  if (isNaN(addKg) || addKg <= 0) {
    showToast('請輸入大於 0 的入庫重量 (KG)', 'warning');
    return;
  }

  const item = sandConfigs[key];
  item.currentStock += addKg;

  sandRestockHistory.push({
    date: restockDate,
    type: key,
    qty: addKg,
    timestamp: Date.now()
  });

  closeSandRestockModal();
  saveToLocalStorage();
  renderSandView();
  showToast(`✅ 鐵砂進貨入庫完成！【${item.name} (${item.code})】於 ${restockDate} 入庫 +${addKg.toLocaleString()} KG，目前存量增至 ${item.currentStock.toFixed(1)} KG`, 'success');
}

// 12. 鐵砂採購請購單 Modal (白底黑字正規工業簽核表單)
function openSandPOModal() {
  const modal = document.getElementById('sand-po-modal');
  if (!modal) return;

  const tbody = document.getElementById('sand-po-table-body');
  const dateEl = document.getElementById('sand-po-date');
  const noEl = document.getElementById('sand-po-no');
  const statusEl = document.getElementById('sand-po-status');

  const todayStr = new Date().toISOString().slice(0, 10);
  if (dateEl) dateEl.textContent = todayStr;
  if (noEl) noEl.textContent = `PO-SAND-${todayStr.replace(/-/g, '')}-001`;

  const totals = getSandDailyTotals();
  let rowsHtml = '';
  let count = 0;

  ['coarse', 'fine'].forEach(key => {
    const item = sandConfigs[key];
    const orderInfo = calcSandSuggestedOrder(key);
    const isAlert = item.currentStock <= orderInfo.rop;

    if (isAlert || orderInfo.kg > 0) {
      count++;
      rowsHtml += `
        <tr>
          <td style="text-align:center;">${count}</td>
          <td><strong style="color:#0f172a; font-size:0.95rem;">${item.name} (${item.code})</strong><br><span style="font-size:0.75rem; color:#64748b;">${item.spec}</span></td>
          <td style="font-family:monospace; color:${item.currentStock <= item.safetyStock ? '#dc2626' : '#d97706'}; font-weight:700;">
            ${item.currentStock.toFixed(1)} KG
          </td>
          <td style="font-family:monospace;">${orderInfo.rop.toLocaleString()} KG</td>
          <td style="font-family:monospace;">${item.safetyStock} KG</td>
          <td style="text-align:center;">${item.leadTime} 天</td>
          <td style="font-family:monospace; font-weight:800; color:#0f172a; text-align:right;">
            ${orderInfo.kg.toLocaleString()} KG
          </td>
          <td style="text-align:center;">
            <span style="background:#fef3c7; color:#92400e; padding:0.2rem 0.5rem; border-radius:4px; font-weight:700; font-size:0.85rem;">
              ${orderInfo.kg.toLocaleString()} KG
            </span>
          </td>
        </tr>
      `;
    }
  });

  if (count === 0) {
    if (statusEl) {
      statusEl.style.color = '#16a34a';
      statusEl.textContent = '常規庫存備用 (庫存充足)';
    }
    ['coarse', 'fine'].forEach((key, idx) => {
      const item = sandConfigs[key];
      const d = key === 'coarse' ? totals.coarseDailyDemand : totals.fineDailyDemand;
      const rop = Math.round((d * item.leadTime) + item.safetyStock);
      rowsHtml += `
        <tr>
          <td style="text-align:center;">${idx + 1}</td>
          <td><strong style="color:#0f172a;">${item.name} (${item.code})</strong></td>
          <td style="font-family:monospace; color:#16a34a; font-weight:700;">${item.currentStock.toFixed(1)} KG (充足)</td>
          <td style="font-family:monospace;">${rop.toLocaleString()} KG</td>
          <td style="font-family:monospace;">${item.safetyStock} KG</td>
          <td style="text-align:center;">${item.leadTime} 天</td>
          <td style="font-family:monospace; text-align:right;">500 KG</td>
          <td style="text-align:center;">500 KG (安全週轉備用)</td>
        </tr>
      `;
    });
  } else {
    if (statusEl) {
      statusEl.style.color = '#dc2626';
      statusEl.textContent = '待主管簽核 (達再訂購點 ROP)';
    }
  }

  if (tbody) tbody.innerHTML = rowsHtml;
  modal.classList.add('active');
}

function closeSandPOModal() {
  const modal = document.getElementById('sand-po-modal');
  if (modal) modal.classList.remove('active');
}

// 13. 鐵砂水位走勢與未來預測折線圖 (全寬 100% 呈現，粗砂指標置右、細砂指標置左，徹底避免重疊)
let sandChartHoverPoint = null;

function renderSandTrendChart() {
  const canvas = document.getElementById('sandTrendCanvas');
  if (!canvas) return;

  const select = document.getElementById('sand-trend-select');
  const viewMode = select ? select.value : 'both';
  const insightEl = document.getElementById('sand-trend-insight-text');

  const timerangeSelect = document.getElementById('sand-trend-timerange-select');
  const daysCount = timerangeSelect ? parseInt(timerangeSelect.value, 10) : 60;

  const container = canvas.parentElement;
  const w = container ? container.clientWidth : (canvas.getBoundingClientRect().width || 800);
  const h = 380;
  if (w === 0 || h === 0) return;

  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';
  canvas.style.maxWidth = '100%';
  canvas.style.maxHeight = '380px';

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const padLeft = 65;
  const padRight = 112; // 右側專用指標軸欄，以延伸線方式顯示 ROP/SS，不擋折線又美觀
  const padTop = 32;
  const padBottom = 45;
  const plotW = w - padLeft - padRight;
  const plotH = h - padTop - padBottom;

  ctx.clearRect(0, 0, w, h);

  const totals = getSandDailyTotals();
  const baseDate = getBaseStartDate();

  // 1. 粗砂參數與到貨批量
  const coarseStart = sandConfigs.coarse.currentStock;
  const coarseRate = totals.coarseDailyDemand;
  const coarseSs = sandConfigs.coarse.safetyStock;
  const coarseRop = Math.round((coarseRate * sandConfigs.coarse.leadTime) + coarseSs);
  const coarseBatch = Math.max(500, Math.round(coarseRate * (sandConfigs.coarse.leadTime * 2.5)));

  // 2. 細砂參數與到貨批量
  const fineStart = sandConfigs.fine.currentStock;
  const fineRate = totals.fineDailyDemand;
  const fineSs = sandConfigs.fine.safetyStock;
  const fineRop = Math.round((fineRate * sandConfigs.fine.leadTime) + fineSs);
  const fineBatch = Math.max(250, Math.round(fineRate * (sandConfigs.fine.leadTime * 2.5)));

  // 模擬粗砂趨勢
  const coarsePts = [];
  let coarseRunning = coarseStart;
  let coarseInFlight = false;
  let coarseArrivalDay = -1;
  let coarseRestockCount = 0;

  // 模擬細砂趨勢
  const finePts = [];
  let fineRunning = fineStart;
  let fineInFlight = false;
  let fineArrivalDay = -1;
  let fineRestockCount = 0;

  for (let t = 0; t <= daysCount; t++) {
    const curDate = new Date(baseDate.getTime() + t * 86400000);
    const dateStr = `${curDate.getMonth() + 1}/${curDate.getDate()}`;
    const isoDate = `${curDate.getFullYear()}-${String(curDate.getMonth() + 1).padStart(2, '0')}-${String(curDate.getDate()).padStart(2, '0')}`;

    // --- 粗砂動態模擬 ---
    let coarseRestockToday = 0;
    const userCoarseInbounds = sandRestockHistory.filter(h => h.date === isoDate && h.type === 'coarse');
    userCoarseInbounds.forEach(h => { coarseRestockToday += h.qty; });

    if (coarseInFlight && t >= coarseArrivalDay) {
      coarseRestockToday += coarseBatch;
      coarseInFlight = false;
    }
    if (coarseRestockToday > 0) {
      coarseRunning += coarseRestockToday;
      coarseRestockCount++;
    }
    if (t > 0) {
      coarseRunning = Math.max(0, coarseRunning - coarseRate);
    }
    if (coarseRunning <= coarseRop && !coarseInFlight) {
      coarseInFlight = true;
      coarseArrivalDay = t + Math.max(2, sandConfigs.coarse.leadTime);
    }
    coarsePts.push({
      day: t,
      dateStr,
      isoDate,
      stock: coarseRunning,
      isRestock: coarseRestockToday > 0,
      restockQty: coarseRestockToday
    });

    // --- 細砂動態模擬 ---
    let fineRestockToday = 0;
    const userFineInbounds = sandRestockHistory.filter(h => h.date === isoDate && h.type === 'fine');
    userFineInbounds.forEach(h => { fineRestockToday += h.qty; });

    if (fineInFlight && t >= fineArrivalDay) {
      fineRestockToday += fineBatch;
      fineInFlight = false;
    }
    if (fineRestockToday > 0) {
      fineRunning += fineRestockToday;
      fineRestockCount++;
    }
    if (t > 0) {
      fineRunning = Math.max(0, fineRunning - fineRate);
    }
    if (fineRunning <= fineRop && !fineInFlight) {
      fineInFlight = true;
      fineArrivalDay = t + Math.max(2, sandConfigs.fine.leadTime);
    }
    finePts.push({
      day: t,
      dateStr,
      isoDate,
      stock: fineRunning,
      isRestock: fineRestockToday > 0,
      restockQty: fineRestockToday
    });
  }

  // 決定坐標軸最大刻度
  let maxStockVal = 100;
  if (viewMode === 'fine') {
    maxStockVal = Math.max(...finePts.map(p => p.stock), fineRop * 1.25);
  } else if (viewMode === 'coarse') {
    maxStockVal = Math.max(...coarsePts.map(p => p.stock), coarseRop * 1.25);
  } else {
    maxStockVal = Math.max(...coarsePts.map(p => p.stock), ...finePts.map(p => p.stock), coarseRop * 1.25);
  }
  const maxVal = maxStockVal * 1.15;

  const getX = d => padLeft + (d / daysCount) * plotW;
  const getY = v => padTop + plotH - (v / maxVal) * plotH;

  // 水平網格與刻度字體自適應主題
  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  const gridColor = isLight ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.06)';
  const chartTextColor = isLight ? '#475569' : '#94a3b8';
  const legendTextColor = isLight ? '#334155' : '#e2e8f0';

  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  const gridSteps = 5;
  ctx.fillStyle = chartTextColor;
  ctx.font = '11px Inter, sans-serif';
  ctx.textAlign = 'right';

  for (let i = 0; i <= gridSteps; i++) {
    const val = (maxVal / gridSteps) * i;
    const y = getY(val);
    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(w - padRight, y);
    ctx.stroke();
    ctx.fillText(`${Math.round(val)} KG`, padLeft - 10, y + 4);
  }

  // 垂直日期刻度 (X 軸精準日期呈現，間距依天數自適應)
  let dateStep = 7;
  if (daysCount <= 14) dateStep = 2;
  else if (daysCount <= 30) dateStep = 5;
  else if (daysCount <= 60) dateStep = 7;
  else dateStep = 10;

  ctx.textAlign = 'center';
  ctx.strokeStyle = gridColor;
  for (let d = 0; d <= daysCount; d += dateStep) {
    const x = getX(d);
    ctx.beginPath();
    ctx.moveTo(x, padTop);
    ctx.lineTo(x, padTop + plotH);
    ctx.stroke();
    if (coarsePts[d]) {
      ctx.fillText(coarsePts[d].dateStr, x, h - padBottom + 20);
    }
  }

  // 輔助函式：繪製帶膠囊背景的清晰文字標籤
  function drawBadgeText(text, x, y, align, bgColor, textColor, borderColor) {
    ctx.save();
    ctx.font = 'bold 10px Inter, sans-serif';
    ctx.textAlign = align;
    const metrics = ctx.measureText(text);
    const textW = metrics.width;
    const boxW = textW + 10;
    const boxH = 16;
    let boxX = x;
    if (align === 'right') boxX = x - boxW;
    else if (align === 'center') boxX = x - boxW / 2;

    ctx.fillStyle = bgColor;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(boxX, y - 12, boxW, boxH, 3) : ctx.rect(boxX, y - 12, boxW, boxH);
    ctx.fill();

    if (borderColor) {
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.fillStyle = textColor;
    ctx.fillText(text, align === 'right' ? x - 5 : (align === 'center' ? x : x + 5), y);
    ctx.restore();
  }

  // 繪製單條折線與漸層陰影填充
  function drawLineWithFill(points, strokeColor, fillColorStart) {
    // 1. 漸層背景填充
    ctx.beginPath();
    points.forEach((pt, i) => {
      const x = getX(pt.day);
      const y = getY(pt.stock);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineTo(getX(daysCount), getY(0));
    ctx.lineTo(getX(0), getY(0));
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
    grad.addColorStop(0, fillColorStart);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.01)');
    ctx.fillStyle = grad;
    ctx.fill();

    // 2. 曲線主線條
    ctx.beginPath();
    points.forEach((pt, i) => {
      const x = getX(pt.day);
      const y = getY(pt.stock);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // 3. 節點繪製 (入庫到貨點特顯綠色圓點 🟢)
    points.forEach(pt => {
      const x = getX(pt.day);
      const y = getY(pt.stock);
      ctx.beginPath();
      if (pt.isRestock) {
        ctx.arc(x, y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = '#10b981';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else if (daysCount <= 30 || pt.day % 2 === 0) {
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = strokeColor;
        ctx.fill();
      }
    });
  }

  // 1. 收集 ROP 與 SS 指標：雙規格使用「右側短刻度延伸線」(不穿過折線圖，極簡美觀)；單規格使用完整水平虛線
  const thresholdItems = [];
  if (viewMode === 'both' || viewMode === 'coarse') {
    if (coarseRop > 0) thresholdItems.push({ val: coarseRop, text: `粗砂 ROP ${coarseRop}`, lineColor: '#f59e0b', dash: [5, 3], bg: isLight ? '#fffbeb' : '#291d0a', fg: '#d97706', border: '#f59e0b' });
    if (coarseSs > 0) thresholdItems.push({ val: coarseSs, text: `粗砂 SS ${coarseSs}`, lineColor: '#ef4444', dash: [4, 4], bg: isLight ? '#fef2f2' : '#2a1215', fg: '#ef4444', border: '#ef4444' });
  }
  if (viewMode === 'both' || viewMode === 'fine') {
    if (fineRop > 0) thresholdItems.push({ val: fineRop, text: `細砂 ROP ${fineRop}`, lineColor: '#06b6d4', dash: [5, 3], bg: isLight ? '#ecfeff' : '#08242b', fg: '#0891b2', border: '#06b6d4' });
    if (fineSs > 0) thresholdItems.push({ val: fineSs, text: `細砂 SS ${fineSs}`, lineColor: '#ef4444', dash: [4, 4], bg: isLight ? '#fef2f2' : '#2a1215', fg: '#ef4444', border: '#ef4444' });
  }

  thresholdItems.forEach((item, idx) => {
    const y = getY(item.val);
    item.rawY = y;
    item.labelY = y;
    ctx.save();
    ctx.strokeStyle = item.lineColor;
    ctx.lineWidth = 1.3;
    // 雙規格時略降虛線透明度並錯開虛線相位，確保虛線清楚可見又不搶過主折線風采
    ctx.globalAlpha = viewMode === 'both' ? 0.65 : 0.9;
    ctx.setLineDash(item.dash);
    ctx.lineDashOffset = (idx % 2 === 1) ? 4 : 0;
    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(w - padRight, y);
    ctx.stroke();
    ctx.restore();
  });

  // 2. 繪製數據折線與漸層陰影 (繪圖區內 100% 乾淨，無任何文字遮擋折線！)
  if (viewMode === 'both' || viewMode === 'coarse') {
    const fillAlpha = viewMode === 'both' ? 'rgba(245, 158, 11, 0.10)' : 'rgba(245, 158, 11, 0.20)';
    drawLineWithFill(coarsePts, '#f59e0b', fillAlpha);
  }
  if (viewMode === 'both' || viewMode === 'fine') {
    const fillAlpha = viewMode === 'both' ? 'rgba(6, 182, 212, 0.10)' : 'rgba(6, 182, 212, 0.20)';
    drawLineWithFill(finePts, '#06b6d4', fillAlpha);
  }

  // 3. 在圖表右側專用指標軸欄繪製標籤 (與折線完全分離，且自動避讓防重疊！)
  thresholdItems.sort((a, b) => a.rawY - b.rawY);
  const minBadgeGap = 19;
  for (let i = 1; i < thresholdItems.length; i++) {
    if (thresholdItems[i].labelY - thresholdItems[i - 1].labelY < minBadgeGap) {
      thresholdItems[i].labelY = thresholdItems[i - 1].labelY + minBadgeGap;
    }
  }
  const maxAllowedY = padTop + plotH + 4;
  if (thresholdItems.length > 0 && thresholdItems[thresholdItems.length - 1].labelY > maxAllowedY) {
    thresholdItems[thresholdItems.length - 1].labelY = maxAllowedY;
    for (let i = thresholdItems.length - 2; i >= 0; i--) {
      if (thresholdItems[i + 1].labelY - thresholdItems[i].labelY < minBadgeGap) {
        thresholdItems[i].labelY = thresholdItems[i + 1].labelY - minBadgeGap;
      }
    }
  }

  thresholdItems.forEach(item => {
    const lineEndX = w - padRight;
    const badgeStartX = lineEndX + 8;
    ctx.save();
    ctx.strokeStyle = item.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(lineEndX, item.rawY);
    ctx.lineTo(badgeStartX, item.labelY);
    ctx.stroke();
    ctx.restore();

    drawBadgeText(item.text, badgeStartX, item.labelY + 4, 'left', item.bg, item.fg, item.border);
  });

  // 圖例 (Legend) - 純淨粗砂與細砂標籤
  ctx.save();
  ctx.font = '12px Inter, sans-serif';
  let legX = w - padRight - 220;
  if (viewMode === 'both') {
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(legX, 10, 12, 12);
    ctx.fillStyle = legendTextColor;
    ctx.textAlign = 'left';
    ctx.fillText('粗砂', legX + 18, 20);

    ctx.fillStyle = '#06b6d4';
    ctx.fillRect(legX + 68, 10, 12, 12);
    ctx.fillStyle = legendTextColor;
    ctx.fillText('細砂', legX + 86, 20);

    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.arc(legX + 145, 16, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = legendTextColor;
    ctx.fillText('入庫回補', legX + 156, 20);
  } else {
    ctx.fillStyle = viewMode === 'coarse' ? '#f59e0b' : '#06b6d4';
    ctx.fillRect(legX + 60, 10, 12, 12);
    ctx.fillStyle = legendTextColor;
    ctx.textAlign = 'left';
    ctx.fillText(viewMode === 'coarse' ? '粗砂' : '細砂', legX + 78, 20);

    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.arc(legX + 145, 16, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = legendTextColor;
    ctx.fillText('入庫回補', legX + 156, 20);
  }
  ctx.restore();

  // 繪製滑鼠懸浮十字準心與懸浮卡 (若正在 hover)
  if (sandChartHoverPoint !== null && sandChartHoverPoint >= 0 && sandChartHoverPoint <= daysCount) {
    const hp = sandChartHoverPoint;
    const hx = getX(hp);
    const coarsePt = coarsePts[hp];
    const finePt = finePts[hp];

    ctx.save();
    ctx.strokeStyle = isLight ? 'rgba(0,0,0,0.25)' : 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(hx, padTop);
    ctx.lineTo(hx, padTop + plotH);
    ctx.stroke();

    // 懸浮卡片
    const tipLines = [
      `📅 日期: ${coarsePt.isoDate} (${coarsePt.dateStr})`,
      viewMode !== 'fine' ? `🔸 粗砂: ${coarsePt.stock.toFixed(1)} KG` : null,
      viewMode !== 'coarse' ? `🔹 細砂: ${finePt.stock.toFixed(1)} KG` : null,
      (coarsePt.isRestock || finePt.isRestock) ? `🟢 當日有到貨入庫回補` : null
    ].filter(Boolean);

    ctx.font = '11px Inter, sans-serif';
    let maxTipW = 0;
    tipLines.forEach(l => {
      const mw = ctx.measureText(l).width;
      if (mw > maxTipW) maxTipW = mw;
    });

    const boxW = maxTipW + 20;
    const boxH = tipLines.length * 18 + 14;
    let boxX = hx + 12;
    if (boxX + boxW > w - padRight) boxX = hx - boxW - 12;
    const boxY = padTop + 20;

    ctx.fillStyle = isLight ? 'rgba(255, 255, 255, 0.95)' : 'rgba(15, 23, 42, 0.95)';
    ctx.shadowColor = 'rgba(0,0,0,0.2)';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(boxX, boxY, boxW, boxH, 6) : ctx.rect(boxX, boxY, boxW, boxH);
    ctx.fill();
    ctx.shadowColor = 'transparent';

    ctx.strokeStyle = isLight ? '#cbd5e1' : '#334155';
    ctx.lineWidth = 1;
    ctx.stroke();

    tipLines.forEach((l, idx) => {
      ctx.fillStyle = idx === 0 ? (isLight ? '#0f172a' : '#f8fafc') : (l.includes('粗砂') ? '#d97706' : (l.includes('細砂') ? '#0891b2' : '#10b981'));
      ctx.textAlign = 'left';
      ctx.fillText(l, boxX + 10, boxY + 18 + idx * 18);
    });
    ctx.restore();
  }

  // 智慧分析文字
  if (insightEl) {
    const totalRestocks = coarseRestockCount + fineRestockCount;
    insightEl.innerHTML = `
      <strong>【鐵砂耗材】${daysCount} 天走勢預測：</strong>
      粗砂存量 <strong>${coarseStart.toFixed(0)} KG</strong> (日耗 ${coarseRate.toFixed(1)} KG/天)，
      細砂存量 <strong>${fineStart.toFixed(0)} KG</strong> (日耗 ${fineRate.toFixed(1)} KG/天)。
      折線圖已結合<strong>每日換裝耗減</strong>與<strong>採購到貨入庫</strong>（共計 ${totalRestocks} 次進貨回補 🟢），折線呈動態健康鋸齒安全水位，ROP 與 SS 指標透過右側延伸線整齊標示，既清晰呈現門檻又不遮擋雙規格折線。
    `;
  }
}

// 綁定 sandTrendCanvas 滑鼠事件以支援懸浮互動
(function setupSandChartHover() {
  const canvas = document.getElementById('sandTrendCanvas');
  if (!canvas || canvas._hoverBound) return;
  canvas._hoverBound = true;

  canvas.addEventListener('mousemove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const padLeft = 65;
    const padRight = 112;
    const plotW = canvas.clientWidth - padLeft - padRight;
    const timerangeSelect = document.getElementById('sand-trend-timerange-select');
    const daysCount = timerangeSelect ? parseInt(timerangeSelect.value, 10) : 60;

    if (x >= padLeft && x <= padLeft + plotW) {
      const day = Math.round(((x - padLeft) / plotW) * daysCount);
      if (sandChartHoverPoint !== day) {
        sandChartHoverPoint = Math.max(0, Math.min(daysCount, day));
        renderSandTrendChart();
      }
    } else if (sandChartHoverPoint !== null) {
      sandChartHoverPoint = null;
      renderSandTrendChart();
    }
  });

  canvas.addEventListener('mouseleave', () => {
    if (sandChartHoverPoint !== null) {
      sandChartHoverPoint = null;
      renderSandTrendChart();
    }
  });
})();

// 14. 匯出鐵砂報表 (CSV)
function exportSandToCSV() {
  const totals = getSandDailyTotals();
  const headers = ['PACK型號', '日換組件顆數', '粗砂填裝容積(c.c.)', '粗砂每顆重量(g)', '細砂填裝容積(c.c.)', '細砂每顆重量(g)', '單顆總砂重(g)', '單型號粗砂日耗(KG)', '單型號細砂日耗(KG)'];

  const rows = packRecipes.map(r => {
    const stats = getRecipeStats(r);
    return [
      `"${r.packType}"`,
      r.dailyPacks,
      r.coarseCc,
      stats.coarseGrams.toFixed(2),
      r.fineCc,
      stats.fineGrams.toFixed(2),
      stats.totalGrams.toFixed(2),
      stats.dailyCoarseKg.toFixed(2),
      stats.dailyFineKg.toFixed(2)
    ];
  });

  // 底部附加庫存與 ROP 水位
  rows.push([]);
  rows.push(['【鐵砂庫存與 ROP 監控匯總】']);
  rows.push(['規格', '目前存量(KG)', '全廠單日總耗量(KG)', '安全庫存SS(KG)', '交期L(天)', '再訂購點ROP(KG)', '狀態']);

  const coarseRop = Math.round((totals.coarseDailyDemand * sandConfigs.coarse.leadTime) + sandConfigs.coarse.safetyStock);
  const fineRop = Math.round((totals.fineDailyDemand * sandConfigs.fine.leadTime) + sandConfigs.fine.safetyStock);

  rows.push([
    '粗砂',
    sandConfigs.coarse.currentStock,
    totals.coarseDailyDemand,
    sandConfigs.coarse.safetyStock,
    sandConfigs.coarse.leadTime,
    coarseRop,
    sandConfigs.coarse.currentStock <= coarseRop ? '🚨 達再訂購點' : '正常充足'
  ]);

  rows.push([
    '細砂',
    sandConfigs.fine.currentStock,
    totals.fineDailyDemand,
    sandConfigs.fine.safetyStock,
    sandConfigs.fine.leadTime,
    fineRop,
    sandConfigs.fine.currentStock <= fineRop ? '🚨 達再訂購點' : '正常充足'
  ]);

  const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = `紡絲組件鐵砂消耗量日報表_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('📥 鐵砂消耗量與庫存報表 (CSV) 已成功匯出！', 'success');
}

/* ========================================================
 * 全端資料庫串接與同步核心 (Database Integration Core)
 * 包含：主管 BarmagSqlQC 助劑直連、鐵砂 CSV 批次資料庫匯入、
 *       雙模狀態即時燈號與庫存雙向持久化
 * ======================================================== */

// 1. 檢查資料庫即時連線與健康狀態
async function checkDatabaseStatus(isManual = false) {
  const pill = document.getElementById('db-status-pill');
  const dot = document.getElementById('db-dot');
  const label = document.getElementById('db-status-label');

  try {
    const res = await fetch(apiUrl('/api/db/status'));
    if (res.ok) {
      const json = await res.json();
      if (json.success && json.connected) {
        const isPrimaryCloudOrSql = json.type === 'mssql' || json.type === 'postgres';
        if (dot) {
          dot.className = isPrimaryCloudOrSql ? 'db-dot online' : 'db-dot fallback';
        }
        if (label) {
          if (json.type === 'mssql') label.textContent = `🗄️ MS SQL (${json.databaseName})`;
          else if (json.type === 'postgres') label.textContent = `☁️ 雲端資料庫 (SSL 已連線)`;
          else label.textContent = `🗄️ SQLite (${json.sandRecordsCount.toLocaleString()} 筆鐵砂)`;
        }

        // 更新診斷彈窗數據
        const engineEl = document.getElementById('modal-db-engine');
        const serverEl = document.getElementById('modal-db-server');
        const nameEl = document.getElementById('modal-db-name');
        const latencyEl = document.getElementById('modal-db-latency');
        const oilCountEl = document.getElementById('modal-oil-count');
        const sandCountEl = document.getElementById('modal-sand-count');

        if (engineEl) engineEl.textContent = json.type === 'mssql' ? 'Microsoft SQL Server (生產模式)' : (json.type === 'postgres' ? 'Cloud PostgreSQL (SSL 雲端同步模式)' : 'SQLite (本地備援模式)');
        if (serverEl) serverEl.textContent = json.server;
        if (nameEl) nameEl.textContent = json.databaseName;
        if (latencyEl) latencyEl.textContent = `${json.latencyMs} ms`;
        if (oilCountEl) oilCountEl.textContent = `${json.oilRecordsCount} 筆機台耗量 (${json.oilSource})`;
        if (sandCountEl) sandCountEl.textContent = `${json.sandRecordsCount.toLocaleString()} 筆更換紀錄 (${json.sandRecordsCount > 0 ? '已入庫' : '尚未匯入'})`;

        const pillConnectBtn = document.getElementById('db-pill-connect-btn');
        if (pillConnectBtn) {
          pillConnectBtn.style.display = (json.type === 'mssql' || json.type === 'postgres') ? 'none' : 'inline-flex';
          pillConnectBtn.textContent = '🔌 切回 MS SQL';
        }

        if (isManual) {
          showToast(`🟢 資料庫連線正常！引擎: [${json.type.toUpperCase()}]，延遲: ${json.latencyMs}ms`, 'success');
        }
        return json;
      }
    }
  } catch (err) {
    console.warn('資料庫狀態檢測異常，切換為離線展示模式:', err.message);
  }

  // 若在 Netlify 線上環境且 Render 正在休眠喚醒中，自動於 6 秒後重試一次
  const isCloudPage = typeof window !== 'undefined' && window.location.protocol === 'https:' && getCloudApiBase();
  if (isCloudPage && !window._cloudWakeRetried) {
    window._cloudWakeRetried = true;
    if (dot) dot.className = 'db-dot fallback';
    if (label) label.textContent = '⏳ 雲端伺服器喚醒中...';
    setTimeout(() => { checkDatabaseStatus(false); }, 6000);
    return null;
  }

  // 離線模式
  if (dot) dot.className = 'db-dot offline';
  if (label) label.textContent = '⚪ 離線靜態展示';
  const pillConnectBtn = document.getElementById('db-pill-connect-btn');
  if (pillConnectBtn) {
    pillConnectBtn.style.display = 'inline-flex';
    pillConnectBtn.textContent = '🔌 連線';
  }
  if (isManual) {
    showToast('⚠️ 目前處於前端離線靜態展示模式（後端未啟動或斷線）', 'warning');
  }
  return null;
}

// 1.1 一鍵連線資料庫 (支援熱重連 MS SQL，若後端未啟動則自動透過 barmag:// 協定喚醒)
async function connectDatabaseNow(event) {
  if (event) event.stopPropagation();

  const pillBtn = document.getElementById('db-pill-connect-btn');
  const modalBtn = document.getElementById('modal-connect-db-btn');
  const hintEl = document.getElementById('modal-db-connect-hint');

  const setLoading = (loading, text = '⏳ 連線中...') => {
    if (pillBtn) {
      pillBtn.disabled = loading;
      if (loading) pillBtn.textContent = text;
    }
    if (modalBtn) {
      modalBtn.disabled = loading;
      modalBtn.textContent = loading ? text : '🔌 一鍵連線資料庫';
    }
  };

  const showHint = (htmlMsg, borderColor = 'var(--border-color)') => {
    if (hintEl) {
      hintEl.style.display = 'block';
      hintEl.style.borderColor = borderColor;
      hintEl.innerHTML = htmlMsg;
    }
  };

  setLoading(true);
  showHint('⏳ 正在嘗試連線至後端伺服器與 MS SQL 資料庫...', 'var(--accent-cyan)');

  const reloadAllLiveData = async () => {
    await checkDatabaseStatus(false);
    try { await loadConsumptionFromDB(); } catch (_) {}
    try { await loadMaterialsFromDB(); } catch (_) {}
    try { await initChangePackDateSelector(); } catch (_) {}
    try { if (typeof load5YearsForecastData === 'function') await load5YearsForecastData(false); } catch (_) {}
  };

  // 先嘗試直接呼叫後端 /api/db/reconnect
  try {
    const res = await fetch(apiUrl('/api/db/reconnect'), { method: 'POST' });
    if (res.ok) {
      const json = await res.json();
      if (json.connected && (json.type === 'mssql' || json.type === 'postgres')) {
        await reloadAllLiveData();
        setLoading(false);
        const engineLabel = json.type === 'postgres' ? 'Cloud PostgreSQL (SSL 雲端同步資料庫)' : `MS SQL Server (${json.databaseName})`;
        showHint(`🟢 已成功連線至 <strong>${engineLabel}</strong>！延遲 ${json.latencyMs || 0} ms，數據已同步更新。`, 'var(--success)');
        showToast(`🟢 已成功連線至 ${engineLabel}！`, 'success');
        return;
      } else {
        await checkDatabaseStatus(false);
        setLoading(false);
        showHint('⚠️ 後端伺服器已啟動，但 <strong>MS SQL Server (SQLEXPRESS)</strong> 服務尚未開啟。<br>👉 請確認本機 SQL Server 服務已啟動（或右鍵以系統管理員執行 <code>啟動MSSQL服務.bat</code>），完成後再點一次「🔌 一鍵連線資料庫」即可。', 'var(--accent-amber)');
        showToast('⚠️ 後端已就緒，但 MS SQL 服務尚未啟動', 'warning');
        return;
      }
    }
  } catch (_) {
    // 後端尚未啟動，進入自動喚醒流程
  }

  // 後端未啟動：嘗試觸發自訂 URL 協定 barmag://start 喚醒背景服務
  showHint('🚀 偵測到後端尚未啟動，正在透過一鍵協定自動喚醒本機伺服器 (localhost:3000)...', 'var(--accent-cyan)');
  try {
    let iframe = document.getElementById('barmag-protocol-frame');
    if (!iframe) {
      iframe = document.createElement('iframe');
      iframe.id = 'barmag-protocol-frame';
      iframe.style.display = 'none';
      document.body.appendChild(iframe);
    }
    iframe.src = 'barmag://start';
  } catch (_) {}

  // 輪詢等待後端啟動 (最多 8 秒)
  let connected = false;
  for (let i = 0; i < 8; i++) {
    await new Promise(r => setTimeout(r, 1000));
    try {
      const checkRes = await fetch(apiUrl('/api/db/status'));
      if (checkRes.ok) {
        const statusJson = await checkRes.json();
        await reloadAllLiveData();
        connected = true;
        if (statusJson.type === 'mssql' && statusJson.connected) {
          showHint(`🟢 伺服器已自動啟動並連線至 <strong>MS SQL (${statusJson.databaseName})</strong>！`, 'var(--success)');
          showToast('🟢 伺服器已自動啟動並成功連線資料庫！', 'success');
        } else {
          showHint('🟡 後端伺服器已自動啟動（目前為 SQLite 本地備援）。若需切換至 MS SQL，請確認 SQL Server 服務已開啟後再點一次「🔌 一鍵連線資料庫」。', 'var(--accent-amber)');
          showToast('🟡 後端伺服器已自動啟動！', 'info');
        }
        break;
      }
    } catch (_) {}
  }

  setLoading(false);
  if (!connected) {
    openDbStatusModal();
    showHint(
      '⚠️ <strong>無法自動喚醒本機後端伺服器</strong>（可能尚未註冊一鍵啟動協定）。<br>' +
      '👉 若想以後<strong>免切回資料夾、直接在網頁點一下就自動連線</strong>，請到專題資料夾點兩下執行 <code>註冊一鍵啟動協定.bat</code>（只需設定一次，免管理員權限），設定完成後再點上方的「🔌 一鍵連線資料庫」即可！',
      'var(--accent-amber)'
    );
    showToast('請先執行一次「註冊一鍵啟動協定.bat」或手動啟動系統', 'warning');
  }
}

// 2. 自主管資料庫讀取 14 筆真實機台耗量
async function loadConsumptionFromDB() {
  try {
    const res = await fetch(apiUrl('/api/consumption'));
    if (res.ok) {
      const json = await res.json();
      if (json.success && Array.isArray(json.data) && json.data.length > 0) {
        // 前端雙重把關：排除已停用之 T2227+YT5355，並確保 XF-5010 以 20% 乳化濃度呈現
        consumptionData = json.data
          .filter(r => !String(r.oil_type || '').toUpperCase().includes('YT5355'))
          .map(r => {
            if (String(r.oil_type || '').toUpperCase().includes('5010')) {
              const em = Number(r.emulsion_consumption || 354.24);
              const neat = Number((em * 0.20).toFixed(4));
              const d = r.days || calcDays(r.start_date, r.end_date);
              return { ...r, oil_type: 'XF-5010', neat_oil_consumption: neat, daily_neat_oil_consumption: Number((neat / d).toFixed(4)) };
            }
            if (String(r.oil_type || '').trim() === 'T2227') {
              return { ...r, oil_type: 'T-2227' };
            }
            return r;
          });
        renderTable(consumptionData);
        renderMachineChart();
        updateTopMetrics();
        console.log(`✅ 成功自主管資料庫載入 ${json.count} 筆機台真實耗量！來源: ${json.source}`);
      }
    }
  } catch (e) {
    console.warn('無法連線 /api/consumption，使用本地備用數據集');
  }
}

// 3. 自資料庫 materials 讀取最新物料庫存
async function loadMaterialsFromDB() {
  try {
    const res = await fetch(apiUrl('/api/materials'));
    if (res.ok) {
      const json = await res.json();
      const list = Array.isArray(json) ? json : (json.data || []);
      if (Array.isArray(list) && list.length > 0) {
        list.forEach(mat => {
          // 助劑 (自動相容舊版 XF-5010+T-2124 代號並同步更新走勢圖)
          const normCode = String(mat.code || '').includes('5010') ? 'XF-5010' : mat.code;
          const oil = oilROPConfigs.find(o => o.code === normCode);
          if (oil) {
            oil.currentStock = mat.stock_quantity;
            oil.safetyStock = mat.safety_stock;
            oil.leadTime = mat.lead_time;
          }
          // 鐵砂
          if (mat.code === '25/50' && sandConfigs.coarse) {
            sandConfigs.coarse.currentStock = mat.stock_quantity;
            sandConfigs.coarse.safetyStock = mat.safety_stock;
          } else if (mat.code === '140/200' && sandConfigs.fine) {
            sandConfigs.fine.currentStock = mat.stock_quantity;
            sandConfigs.fine.safetyStock = mat.safety_stock;
          }
        });
        renderROPCards();
        renderTrendChart();
        renderSandROPCards();
        renderSandTrendChart();
        console.log('✅ 物料主檔與庫存已與資料庫同步！');
      }
    }
  } catch (e) {
    console.warn('無法連線 /api/materials，使用本地數據');
  }
}

// 4. 一鍵觸發鐵砂 CSV 批次灌入資料庫
async function triggerImportSandCsv() {
  const btn = document.getElementById('import-sand-csv-btn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ 正在匯入中...';
  }

  showToast('🚀 正在將 21MB 鐵砂 CSV 批次匯入資料庫，請稍候...', 'info');

  try {
    const res = await fetch(apiUrl('/api/sand/import'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    });
    const json = await res.json();

    if (json.success) {
      showToast(json.message, 'success');
      await checkDatabaseStatus();
      await initChangePackDateSelector();
    } else {
      showToast(`❌ 匯入失敗: ${json.message}`, 'danger');
    }
  } catch (err) {
    showToast(`❌ 連線錯誤: ${err.message}`, 'danger');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '⚡ 匯入 CSV 至資料庫';
    }
  }
}

// 5. 將油劑庫存變動同步至後端資料庫
async function syncOilStockToDatabase() {
  try {
    const items = oilROPConfigs.map(o => ({
      code: o.code,
      currentStock: o.currentStock,
      safetyStock: o.safetyStock,
      leadTime: o.leadTime
    }));
    await fetch(apiUrl('/api/materials/batch-sync'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items })
    });
  } catch (e) {
    // 靜默失敗或離線模式忽略
  }
}

// 6. 將鐵砂消耗扣除同步至資料庫
async function syncSandDeductToDatabase(coarseKg, fineKg) {
  try {
    if (coarseKg > 0) {
      await fetch(apiUrl('/api/materials/deduct'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: '25/50', amount: coarseKg, reason: '組件換裝粗砂消耗' })
      });
    }
    if (fineKg > 0) {
      await fetch(apiUrl('/api/materials/deduct'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: '140/200', amount: fineKg, reason: '組件換裝細砂消耗' })
      });
    }
  } catch (e) {
    // 靜默失敗
  }
}

// 7. 將到貨入庫同步至資料庫
async function syncMaterialRestockToDatabase(code, amount, batchNo = 'AUTO-RESTOCK') {
  try {
    await fetch(apiUrl('/api/materials/restock'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, amount, batchNo })
    });
  } catch (e) {
    // 靜默失敗
  }
}

// 8. 彈窗開關控制
function openDbStatusModal() {
  const modal = document.getElementById('db-status-modal');
  if (modal) {
    const cloudInput = document.getElementById('modal-cloud-api-input');
    if (cloudInput) cloudInput.value = getCloudApiBase() || '';
    modal.classList.add('active');
    checkDatabaseStatus();
  }
}

function closeDbStatusModal(e) {
  if (e && e.target && e.target !== e.currentTarget && !e.target.classList.contains('modal-close')) {
    return;
  }
  const modal = document.getElementById('db-status-modal');
  if (modal) modal.classList.remove('active');
}


// ========================================================

// ========================================================
// 模組三：各油種淡旺季與耗量 AI 預測戰情室 (5 大現役油種獨立季節指數與耗油量預測)
// ========================================================

const PER_OIL_EMBEDDED_BASELINE = {"months": ["2021-01", "2021-02", "2021-03", "2021-04", "2021-05", "2021-06", "2021-07", "2021-08", "2021-09", "2021-10", "2021-11", "2021-12", "2022-01", "2022-02", "2022-03", "2022-04", "2022-05", "2022-06", "2022-07", "2022-08", "2022-09", "2022-10", "2022-11", "2022-12", "2023-01", "2023-02", "2023-03", "2023-04", "2023-05", "2023-06", "2023-07", "2023-08", "2023-09", "2023-10", "2023-11", "2023-12", "2024-01", "2024-02", "2024-03", "2024-04", "2024-05", "2024-06", "2024-07", "2024-08", "2024-09", "2024-10", "2024-11", "2024-12", "2025-01", "2025-02", "2025-03", "2025-04", "2025-05", "2025-06", "2025-07", "2025-08", "2025-09", "2025-10", "2025-11", "2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"], "oils": {"T-2227": {"code": "T-2227", "name": "紡絲助劑 T-2227", "concPct": 8, "isCompound": false, "leadTime": 4, "minSS": 250, "color": "#06b6d4", "kgPerTon": 5.2, "totalDoffCount": 635944, "totalOilKg": 138104, "history": [{"month": "2021-01", "doffCount": 392, "weightTon": 20.45, "oilKg": 106}, {"month": "2021-02", "doffCount": 43, "weightTon": 0.8, "oilKg": 4}, {"month": "2021-03", "doffCount": 1431, "weightTon": 21.37, "oilKg": 111}, {"month": "2021-04", "doffCount": 5356, "weightTon": 157.13, "oilKg": 817}, {"month": "2021-05", "doffCount": 7677, "weightTon": 228.29, "oilKg": 1187}, {"month": "2021-06", "doffCount": 8157, "weightTon": 224.3, "oilKg": 1166}, {"month": "2021-07", "doffCount": 6692, "weightTon": 258.22, "oilKg": 1343}, {"month": "2021-08", "doffCount": 4201, "weightTon": 103.49, "oilKg": 538}, {"month": "2021-09", "doffCount": 3802, "weightTon": 102.02, "oilKg": 531}, {"month": "2021-10", "doffCount": 4621, "weightTon": 114.24, "oilKg": 594}, {"month": "2021-11", "doffCount": 5871, "weightTon": 152.96, "oilKg": 795}, {"month": "2021-12", "doffCount": 3176, "weightTon": 82.13, "oilKg": 427}, {"month": "2022-01", "doffCount": 4987, "weightTon": 80.48, "oilKg": 418}, {"month": "2022-02", "doffCount": 4550, "weightTon": 95.48, "oilKg": 496}, {"month": "2022-03", "doffCount": 3871, "weightTon": 76.44, "oilKg": 397}, {"month": "2022-04", "doffCount": 2588, "weightTon": 56.77, "oilKg": 295}, {"month": "2022-05", "doffCount": 3386, "weightTon": 86.62, "oilKg": 450}, {"month": "2022-06", "doffCount": 1217, "weightTon": 34.5, "oilKg": 179}, {"month": "2022-07", "doffCount": 3552, "weightTon": 114.12, "oilKg": 593}, {"month": "2022-08", "doffCount": 1709, "weightTon": 40.18, "oilKg": 209}, {"month": "2022-09", "doffCount": 2520, "weightTon": 21.86, "oilKg": 114}, {"month": "2022-10", "doffCount": 378, "weightTon": 3.79, "oilKg": 20}, {"month": "2022-11", "doffCount": 625, "weightTon": 6.05, "oilKg": 31}, {"month": "2022-12", "doffCount": 588, "weightTon": 7.38, "oilKg": 38}, {"month": "2023-01", "doffCount": 792, "weightTon": 20.42, "oilKg": 106}, {"month": "2023-02", "doffCount": 2320, "weightTon": 38.61, "oilKg": 201}, {"month": "2023-03", "doffCount": 3143, "weightTon": 40.45, "oilKg": 210}, {"month": "2023-04", "doffCount": 4319, "weightTon": 108.52, "oilKg": 564}, {"month": "2023-05", "doffCount": 1577, "weightTon": 27.98, "oilKg": 145}, {"month": "2023-06", "doffCount": 3333, "weightTon": 101.29, "oilKg": 527}, {"month": "2023-07", "doffCount": 7482, "weightTon": 303.98, "oilKg": 1581}, {"month": "2023-08", "doffCount": 8174, "weightTon": 357.72, "oilKg": 1860}, {"month": "2023-09", "doffCount": 7889, "weightTon": 347.83, "oilKg": 1809}, {"month": "2023-10", "doffCount": 15143, "weightTon": 611.98, "oilKg": 3182}, {"month": "2023-11", "doffCount": 11093, "weightTon": 466.2, "oilKg": 2424}, {"month": "2023-12", "doffCount": 15789, "weightTon": 719.2, "oilKg": 3740}, {"month": "2024-01", "doffCount": 15927, "weightTon": 664.96, "oilKg": 3458}, {"month": "2024-02", "doffCount": 10115, "weightTon": 401.6, "oilKg": 2088}, {"month": "2024-03", "doffCount": 14904, "weightTon": 685.11, "oilKg": 3563}, {"month": "2024-04", "doffCount": 15194, "weightTon": 636.48, "oilKg": 3310}, {"month": "2024-05", "doffCount": 13103, "weightTon": 538.33, "oilKg": 2799}, {"month": "2024-06", "doffCount": 13313, "weightTon": 608.56, "oilKg": 3165}, {"month": "2024-07", "doffCount": 14879, "weightTon": 579.43, "oilKg": 3013}, {"month": "2024-08", "doffCount": 13346, "weightTon": 676.11, "oilKg": 3516}, {"month": "2024-09", "doffCount": 19335, "weightTon": 805.74, "oilKg": 4190}, {"month": "2024-10", "doffCount": 20153, "weightTon": 910.3, "oilKg": 4734}, {"month": "2024-11", "doffCount": 20105, "weightTon": 882.3, "oilKg": 4588}, {"month": "2024-12", "doffCount": 18848, "weightTon": 752.22, "oilKg": 3912}, {"month": "2025-01", "doffCount": 8818, "weightTon": 382.77, "oilKg": 1990}, {"month": "2025-02", "doffCount": 9949, "weightTon": 382.59, "oilKg": 1989}, {"month": "2025-03", "doffCount": 8752, "weightTon": 336.09, "oilKg": 1748}, {"month": "2025-04", "doffCount": 9559, "weightTon": 437.41, "oilKg": 2275}, {"month": "2025-05", "doffCount": 10927, "weightTon": 488.06, "oilKg": 2538}, {"month": "2025-06", "doffCount": 12507, "weightTon": 560.54, "oilKg": 2915}, {"month": "2025-07", "doffCount": 13064, "weightTon": 618.75, "oilKg": 3218}, {"month": "2025-08", "doffCount": 14200, "weightTon": 599.6, "oilKg": 3118}, {"month": "2025-09", "doffCount": 12147, "weightTon": 639.44, "oilKg": 3325}, {"month": "2025-10", "doffCount": 15549, "weightTon": 746.2, "oilKg": 3880}, {"month": "2025-11", "doffCount": 13441, "weightTon": 692.69, "oilKg": 3602}, {"month": "2025-12", "doffCount": 14091, "weightTon": 701.58, "oilKg": 3648}, {"month": "2026-01", "doffCount": 14400, "weightTon": 689.54, "oilKg": 3586}, {"month": "2026-02", "doffCount": 3421, "weightTon": 151.5, "oilKg": 788}, {"month": "2026-03", "doffCount": 10351, "weightTon": 510.56, "oilKg": 2655}, {"month": "2026-04", "doffCount": 11278, "weightTon": 475.54, "oilKg": 2473}, {"month": "2026-05", "doffCount": 13209, "weightTon": 640.01, "oilKg": 3328}, {"month": "2026-06", "doffCount": 15411, "weightTon": 695.19, "oilKg": 3615}, {"month": "2026-07", "doffCount": 15360, "weightTon": 702.52, "oilKg": 3653}, {"month": "2026-08", "doffCount": 14845, "weightTon": 710.29, "oilKg": 3694}, {"month": "2026-09", "doffCount": 18508, "weightTon": 794.79, "oilKg": 4133}, {"month": "2026-10", "doffCount": 16258, "weightTon": 732.93, "oilKg": 3811}, {"month": "2026-11", "doffCount": 8233, "weightTon": 495.7, "oilKg": 2578}]}, "B-1823": {"code": "B-1823", "name": "紡絲助劑 B-1823", "concPct": 12, "isCompound": false, "leadTime": 5, "minSS": 150, "color": "#3b82f6", "kgPerTon": 7.8, "totalDoffCount": 396907, "totalOilKg": 135761, "history": [{"month": "2021-01", "doffCount": 9202, "weightTon": 343.04, "oilKg": 2676}, {"month": "2021-02", "doffCount": 10260, "weightTon": 398.15, "oilKg": 3106}, {"month": "2021-03", "doffCount": 9419, "weightTon": 416.86, "oilKg": 3252}, {"month": "2021-04", "doffCount": 10529, "weightTon": 455.92, "oilKg": 3556}, {"month": "2021-05", "doffCount": 10019, "weightTon": 459.59, "oilKg": 3585}, {"month": "2021-06", "doffCount": 10424, "weightTon": 479.46, "oilKg": 3740}, {"month": "2021-07", "doffCount": 12907, "weightTon": 591.84, "oilKg": 4616}, {"month": "2021-08", "doffCount": 8318, "weightTon": 351.19, "oilKg": 2739}, {"month": "2021-09", "doffCount": 7076, "weightTon": 316.57, "oilKg": 2469}, {"month": "2021-10", "doffCount": 10028, "weightTon": 395.73, "oilKg": 3087}, {"month": "2021-11", "doffCount": 10107, "weightTon": 423.24, "oilKg": 3301}, {"month": "2021-12", "doffCount": 10096, "weightTon": 415.09, "oilKg": 3238}, {"month": "2022-01", "doffCount": 8577, "weightTon": 385.28, "oilKg": 3005}, {"month": "2022-02", "doffCount": 6126, "weightTon": 299.3, "oilKg": 2335}, {"month": "2022-03", "doffCount": 10057, "weightTon": 449.15, "oilKg": 3503}, {"month": "2022-04", "doffCount": 10982, "weightTon": 477.88, "oilKg": 3727}, {"month": "2022-05", "doffCount": 9543, "weightTon": 432.59, "oilKg": 3374}, {"month": "2022-06", "doffCount": 7241, "weightTon": 300.34, "oilKg": 2343}, {"month": "2022-07", "doffCount": 11435, "weightTon": 470.75, "oilKg": 3672}, {"month": "2022-08", "doffCount": 13494, "weightTon": 565.48, "oilKg": 4411}, {"month": "2022-09", "doffCount": 7971, "weightTon": 272.07, "oilKg": 2122}, {"month": "2022-10", "doffCount": 6724, "weightTon": 299.06, "oilKg": 2333}, {"month": "2022-11", "doffCount": 5901, "weightTon": 225.57, "oilKg": 1759}, {"month": "2022-12", "doffCount": 5581, "weightTon": 287.47, "oilKg": 2242}, {"month": "2023-01", "doffCount": 4050, "weightTon": 158.85, "oilKg": 1239}, {"month": "2023-02", "doffCount": 6312, "weightTon": 209.44, "oilKg": 1634}, {"month": "2023-03", "doffCount": 5818, "weightTon": 281.67, "oilKg": 2197}, {"month": "2023-04", "doffCount": 5134, "weightTon": 284.4, "oilKg": 2218}, {"month": "2023-05", "doffCount": 4520, "weightTon": 210.18, "oilKg": 1639}, {"month": "2023-06", "doffCount": 2616, "weightTon": 103.17, "oilKg": 805}, {"month": "2023-07", "doffCount": 768, "weightTon": 18.53, "oilKg": 145}, {"month": "2023-08", "doffCount": 3136, "weightTon": 148.64, "oilKg": 1159}, {"month": "2023-09", "doffCount": 4714, "weightTon": 256.85, "oilKg": 2003}, {"month": "2023-10", "doffCount": 3082, "weightTon": 133, "oilKg": 1037}, {"month": "2023-11", "doffCount": 1137, "weightTon": 54.31, "oilKg": 424}, {"month": "2023-12", "doffCount": 4106, "weightTon": 125.81, "oilKg": 981}, {"month": "2024-01", "doffCount": 2323, "weightTon": 115.63, "oilKg": 902}, {"month": "2024-02", "doffCount": 1846, "weightTon": 94.81, "oilKg": 740}, {"month": "2024-03", "doffCount": 4679, "weightTon": 232.93, "oilKg": 1817}, {"month": "2024-04", "doffCount": 7504, "weightTon": 315.52, "oilKg": 2461}, {"month": "2024-05", "doffCount": 6987, "weightTon": 222.63, "oilKg": 1737}, {"month": "2024-06", "doffCount": 2259, "weightTon": 90.63, "oilKg": 707}, {"month": "2024-07", "doffCount": 2858, "weightTon": 155.69, "oilKg": 1214}, {"month": "2024-08", "doffCount": 4307, "weightTon": 213.05, "oilKg": 1662}, {"month": "2024-09", "doffCount": 3434, "weightTon": 177.51, "oilKg": 1385}, {"month": "2024-10", "doffCount": 4149, "weightTon": 141.59, "oilKg": 1104}, {"month": "2024-11", "doffCount": 3229, "weightTon": 130.16, "oilKg": 1015}, {"month": "2024-12", "doffCount": 2068, "weightTon": 69.8, "oilKg": 544}, {"month": "2025-01", "doffCount": 8548, "weightTon": 360.69, "oilKg": 2813}, {"month": "2025-02", "doffCount": 5682, "weightTon": 315.35, "oilKg": 2460}, {"month": "2025-03", "doffCount": 6914, "weightTon": 347.54, "oilKg": 2711}, {"month": "2025-04", "doffCount": 5777, "weightTon": 270.5, "oilKg": 2110}, {"month": "2025-05", "doffCount": 2576, "weightTon": 129.34, "oilKg": 1009}, {"month": "2025-06", "doffCount": 3152, "weightTon": 121.37, "oilKg": 947}, {"month": "2025-07", "doffCount": 1112, "weightTon": 57.59, "oilKg": 449}, {"month": "2025-08", "doffCount": 2854, "weightTon": 106.7, "oilKg": 832}, {"month": "2025-09", "doffCount": 4091, "weightTon": 159.97, "oilKg": 1248}, {"month": "2025-10", "doffCount": 3914, "weightTon": 141.12, "oilKg": 1101}, {"month": "2025-11", "doffCount": 3317, "weightTon": 164.82, "oilKg": 1286}, {"month": "2025-12", "doffCount": 2117, "weightTon": 99.41, "oilKg": 775}, {"month": "2026-01", "doffCount": 5156, "weightTon": 250.65, "oilKg": 1955}, {"month": "2026-02", "doffCount": 1309, "weightTon": 62.1, "oilKg": 484}, {"month": "2026-03", "doffCount": 3243, "weightTon": 165.99, "oilKg": 1295}, {"month": "2026-04", "doffCount": 4049, "weightTon": 209.65, "oilKg": 1635}, {"month": "2026-05", "doffCount": 2658, "weightTon": 129.74, "oilKg": 1012}, {"month": "2026-06", "doffCount": 3711, "weightTon": 183.33, "oilKg": 1430}, {"month": "2026-07", "doffCount": 2922, "weightTon": 129.36, "oilKg": 1009}, {"month": "2026-08", "doffCount": 3167, "weightTon": 118.65, "oilKg": 925}, {"month": "2026-09", "doffCount": 1588, "weightTon": 59.05, "oilKg": 461}, {"month": "2026-10", "doffCount": 1418, "weightTon": 72.87, "oilKg": 568}, {"month": "2026-11", "doffCount": 4579, "weightTon": 293.07, "oilKg": 2286}]}, "T-1206": {"code": "T-1206", "name": "紡絲助劑 T-1206", "concPct": 15, "isCompound": false, "leadTime": 5, "minSS": 250, "color": "#f59e0b", "kgPerTon": 9.75, "totalDoffCount": 256631, "totalOilKg": 40850, "history": [{"month": "2021-01", "doffCount": 8629, "weightTon": 85.17, "oilKg": 830}, {"month": "2021-02", "doffCount": 4388, "weightTon": 45.16, "oilKg": 440}, {"month": "2021-03", "doffCount": 5008, "weightTon": 93.12, "oilKg": 908}, {"month": "2021-04", "doffCount": 2980, "weightTon": 40.55, "oilKg": 395}, {"month": "2021-05", "doffCount": 4969, "weightTon": 91.27, "oilKg": 890}, {"month": "2021-06", "doffCount": 3794, "weightTon": 86.56, "oilKg": 844}, {"month": "2021-07", "doffCount": 6689, "weightTon": 81.24, "oilKg": 792}, {"month": "2021-08", "doffCount": 4646, "weightTon": 72.26, "oilKg": 705}, {"month": "2021-09", "doffCount": 8790, "weightTon": 128.95, "oilKg": 1257}, {"month": "2021-10", "doffCount": 4311, "weightTon": 85.7, "oilKg": 836}, {"month": "2021-11", "doffCount": 3491, "weightTon": 39.33, "oilKg": 383}, {"month": "2021-12", "doffCount": 5481, "weightTon": 61.36, "oilKg": 598}, {"month": "2022-01", "doffCount": 6515, "weightTon": 109.55, "oilKg": 1068}, {"month": "2022-02", "doffCount": 4881, "weightTon": 70.37, "oilKg": 686}, {"month": "2022-03", "doffCount": 4373, "weightTon": 48.31, "oilKg": 471}, {"month": "2022-04", "doffCount": 6496, "weightTon": 64.28, "oilKg": 627}, {"month": "2022-05", "doffCount": 5966, "weightTon": 77.35, "oilKg": 754}, {"month": "2022-06", "doffCount": 1844, "weightTon": 35.76, "oilKg": 349}, {"month": "2022-07", "doffCount": 4628, "weightTon": 83.45, "oilKg": 814}, {"month": "2022-08", "doffCount": 2461, "weightTon": 38.99, "oilKg": 380}, {"month": "2022-09", "doffCount": 2664, "weightTon": 42.74, "oilKg": 417}, {"month": "2022-10", "doffCount": 4284, "weightTon": 61.27, "oilKg": 597}, {"month": "2022-11", "doffCount": 3369, "weightTon": 48.83, "oilKg": 476}, {"month": "2022-12", "doffCount": 579, "weightTon": 7.26, "oilKg": 71}, {"month": "2023-01", "doffCount": 2905, "weightTon": 44.85, "oilKg": 437}, {"month": "2023-02", "doffCount": 708, "weightTon": 6.41, "oilKg": 62}, {"month": "2023-03", "doffCount": 4896, "weightTon": 98.18, "oilKg": 957}, {"month": "2023-04", "doffCount": 1599, "weightTon": 39.88, "oilKg": 389}, {"month": "2023-05", "doffCount": 3163, "weightTon": 33.45, "oilKg": 326}, {"month": "2023-06", "doffCount": 182, "weightTon": 1.01, "oilKg": 10}, {"month": "2023-07", "doffCount": 2823, "weightTon": 42.69, "oilKg": 416}, {"month": "2023-08", "doffCount": 3927, "weightTon": 51.77, "oilKg": 505}, {"month": "2023-09", "doffCount": 5231, "weightTon": 63.97, "oilKg": 624}, {"month": "2023-10", "doffCount": 1743, "weightTon": 38.77, "oilKg": 378}, {"month": "2023-11", "doffCount": 6672, "weightTon": 131.62, "oilKg": 1283}, {"month": "2023-12", "doffCount": 3076, "weightTon": 61.52, "oilKg": 600}, {"month": "2024-01", "doffCount": 4203, "weightTon": 59.76, "oilKg": 583}, {"month": "2024-02", "doffCount": 621, "weightTon": 2.28, "oilKg": 22}, {"month": "2024-03", "doffCount": 6514, "weightTon": 90.7, "oilKg": 884}, {"month": "2024-04", "doffCount": 2355, "weightTon": 21.87, "oilKg": 213}, {"month": "2024-05", "doffCount": 5697, "weightTon": 95.17, "oilKg": 928}, {"month": "2024-06", "doffCount": 5000, "weightTon": 98.75, "oilKg": 963}, {"month": "2024-07", "doffCount": 3919, "weightTon": 64.35, "oilKg": 627}, {"month": "2024-08", "doffCount": 2302, "weightTon": 37.52, "oilKg": 366}, {"month": "2024-09", "doffCount": 799, "weightTon": 8.32, "oilKg": 81}, {"month": "2024-10", "doffCount": 3935, "weightTon": 62.56, "oilKg": 610}, {"month": "2024-11", "doffCount": 4473, "weightTon": 87.54, "oilKg": 854}, {"month": "2024-12", "doffCount": 4515, "weightTon": 93.9, "oilKg": 916}, {"month": "2025-01", "doffCount": 4013, "weightTon": 89.6, "oilKg": 874}, {"month": "2025-02", "doffCount": 3009, "weightTon": 51.64, "oilKg": 503}, {"month": "2025-03", "doffCount": 2454, "weightTon": 42.23, "oilKg": 412}, {"month": "2025-04", "doffCount": 1184, "weightTon": 16.9, "oilKg": 165}, {"month": "2025-05", "doffCount": 2621, "weightTon": 43.84, "oilKg": 427}, {"month": "2025-06", "doffCount": 2461, "weightTon": 22.96, "oilKg": 224}, {"month": "2025-07", "doffCount": 2771, "weightTon": 60.36, "oilKg": 589}, {"month": "2025-08", "doffCount": 1112, "weightTon": 19.23, "oilKg": 187}, {"month": "2025-09", "doffCount": 957, "weightTon": 24.13, "oilKg": 235}, {"month": "2025-10", "doffCount": 3230, "weightTon": 43.47, "oilKg": 424}, {"month": "2025-11", "doffCount": 3618, "weightTon": 58.09, "oilKg": 566}, {"month": "2025-12", "doffCount": 7040, "weightTon": 137.69, "oilKg": 1342}, {"month": "2026-01", "doffCount": 2765, "weightTon": 54.36, "oilKg": 530}, {"month": "2026-02", "doffCount": 378, "weightTon": 7.81, "oilKg": 76}, {"month": "2026-03", "doffCount": 5322, "weightTon": 122.1, "oilKg": 1190}, {"month": "2026-04", "doffCount": 5922, "weightTon": 128.66, "oilKg": 1254}, {"month": "2026-05", "doffCount": 5403, "weightTon": 134.57, "oilKg": 1312}, {"month": "2026-06", "doffCount": 1519, "weightTon": 31.97, "oilKg": 312}, {"month": "2026-07", "doffCount": 606, "weightTon": 5.6, "oilKg": 55}, {"month": "2026-08", "doffCount": 1559, "weightTon": 29.28, "oilKg": 285}, {"month": "2026-09", "doffCount": 1084, "weightTon": 19.94, "oilKg": 194}, {"month": "2026-10", "doffCount": 4105, "weightTon": 91.43, "oilKg": 891}, {"month": "2026-11", "doffCount": 1004, "weightTon": 18.55, "oilKg": 181}]}, "P-1213": {"code": "P-1213", "name": "紡絲助劑 P-1213", "concPct": 15, "isCompound": false, "leadTime": 5, "minSS": 200, "color": "#10b981", "kgPerTon": 9.75, "totalDoffCount": 36905, "totalOilKg": 6679, "history": [{"month": "2021-01", "doffCount": 76, "weightTon": 1.42, "oilKg": 14}, {"month": "2021-02", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-03", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-04", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-05", "doffCount": 263, "weightTon": 3.63, "oilKg": 35}, {"month": "2021-06", "doffCount": 536, "weightTon": 6.7, "oilKg": 65}, {"month": "2021-07", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-08", "doffCount": 815, "weightTon": 8.72, "oilKg": 85}, {"month": "2021-09", "doffCount": 240, "weightTon": 3.23, "oilKg": 31}, {"month": "2021-10", "doffCount": 424, "weightTon": 5.29, "oilKg": 52}, {"month": "2021-11", "doffCount": 1678, "weightTon": 28.86, "oilKg": 281}, {"month": "2021-12", "doffCount": 1404, "weightTon": 23.35, "oilKg": 228}, {"month": "2022-01", "doffCount": 1474, "weightTon": 24.94, "oilKg": 243}, {"month": "2022-02", "doffCount": 1353, "weightTon": 24.5, "oilKg": 239}, {"month": "2022-03", "doffCount": 1281, "weightTon": 24.15, "oilKg": 235}, {"month": "2022-04", "doffCount": 1694, "weightTon": 30.3, "oilKg": 295}, {"month": "2022-05", "doffCount": 4051, "weightTon": 53.14, "oilKg": 518}, {"month": "2022-06", "doffCount": 1620, "weightTon": 22.22, "oilKg": 217}, {"month": "2022-07", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-08", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-09", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-10", "doffCount": 3095, "weightTon": 58.91, "oilKg": 574}, {"month": "2022-11", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-12", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-01", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-02", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-03", "doffCount": 29, "weightTon": 0.06, "oilKg": 1}, {"month": "2023-04", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-05", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-06", "doffCount": 64, "weightTon": 0.72, "oilKg": 7}, {"month": "2023-07", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-08", "doffCount": 233, "weightTon": 0.88, "oilKg": 9}, {"month": "2023-09", "doffCount": 331, "weightTon": 4.71, "oilKg": 46}, {"month": "2023-10", "doffCount": 1343, "weightTon": 23.44, "oilKg": 229}, {"month": "2023-11", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-12", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-01", "doffCount": 81, "weightTon": 0.98, "oilKg": 10}, {"month": "2024-02", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-03", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-04", "doffCount": 89, "weightTon": 0.84, "oilKg": 8}, {"month": "2024-05", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-06", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-07", "doffCount": 69, "weightTon": 0.95, "oilKg": 9}, {"month": "2024-08", "doffCount": 137, "weightTon": 1.16, "oilKg": 11}, {"month": "2024-09", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-10", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2024-11", "doffCount": 207, "weightTon": 2.81, "oilKg": 27}, {"month": "2024-12", "doffCount": 985, "weightTon": 11.8, "oilKg": 115}, {"month": "2025-01", "doffCount": 1016, "weightTon": 11.38, "oilKg": 111}, {"month": "2025-02", "doffCount": 333, "weightTon": 7.01, "oilKg": 68}, {"month": "2025-03", "doffCount": 262, "weightTon": 4.62, "oilKg": 45}, {"month": "2025-04", "doffCount": 903, "weightTon": 23.94, "oilKg": 233}, {"month": "2025-05", "doffCount": 1456, "weightTon": 42.8, "oilKg": 417}, {"month": "2025-06", "doffCount": 4, "weightTon": 0, "oilKg": 0}, {"month": "2025-07", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2025-08", "doffCount": 267, "weightTon": 3.06, "oilKg": 30}, {"month": "2025-09", "doffCount": 769, "weightTon": 22.68, "oilKg": 221}, {"month": "2025-10", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2025-11", "doffCount": 1053, "weightTon": 28.99, "oilKg": 283}, {"month": "2025-12", "doffCount": 568, "weightTon": 14.8, "oilKg": 144}, {"month": "2026-01", "doffCount": 399, "weightTon": 9.45, "oilKg": 92}, {"month": "2026-02", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2026-03", "doffCount": 880, "weightTon": 29.73, "oilKg": 290}, {"month": "2026-04", "doffCount": 48, "weightTon": 0.33, "oilKg": 3}, {"month": "2026-05", "doffCount": 2768, "weightTon": 58.31, "oilKg": 569}, {"month": "2026-06", "doffCount": 417, "weightTon": 16.49, "oilKg": 161}, {"month": "2026-07", "doffCount": 470, "weightTon": 11.76, "oilKg": 115}, {"month": "2026-08", "doffCount": 265, "weightTon": 3.33, "oilKg": 32}, {"month": "2026-09", "doffCount": 972, "weightTon": 20.8, "oilKg": 203}, {"month": "2026-10", "doffCount": 327, "weightTon": 5.79, "oilKg": 56}, {"month": "2026-11", "doffCount": 156, "weightTon": 2.23, "oilKg": 22}]}, "XF-5010": {"code": "XF-5010", "name": "複合主劑 XF-5010", "concPct": 20, "isCompound": true, "leadTime": 7, "minSS": 80, "color": "#a855f7", "kgPerTon": 13, "totalDoffCount": 49597, "totalOilKg": 7505, "history": [{"month": "2021-01", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-02", "doffCount": 166, "weightTon": 1.05, "oilKg": 14}, {"month": "2021-03", "doffCount": 321, "weightTon": 4.35, "oilKg": 57}, {"month": "2021-04", "doffCount": 164, "weightTon": 1.36, "oilKg": 18}, {"month": "2021-05", "doffCount": 116, "weightTon": 1.07, "oilKg": 14}, {"month": "2021-06", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-07", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-08", "doffCount": 16, "weightTon": 0.17, "oilKg": 2}, {"month": "2021-09", "doffCount": 58, "weightTon": 0.49, "oilKg": 6}, {"month": "2021-10", "doffCount": 87, "weightTon": 0.63, "oilKg": 8}, {"month": "2021-11", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2021-12", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-01", "doffCount": 550, "weightTon": 3.06, "oilKg": 40}, {"month": "2022-02", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-03", "doffCount": 310, "weightTon": 3.45, "oilKg": 45}, {"month": "2022-04", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-05", "doffCount": 40, "weightTon": 0.38, "oilKg": 5}, {"month": "2022-06", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-07", "doffCount": 119, "weightTon": 0.5, "oilKg": 7}, {"month": "2022-08", "doffCount": 140, "weightTon": 0.81, "oilKg": 11}, {"month": "2022-09", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-10", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2022-11", "doffCount": 117, "weightTon": 1.54, "oilKg": 20}, {"month": "2022-12", "doffCount": 326, "weightTon": 2.13, "oilKg": 28}, {"month": "2023-01", "doffCount": 65, "weightTon": 0.5, "oilKg": 7}, {"month": "2023-02", "doffCount": 127, "weightTon": 1.81, "oilKg": 24}, {"month": "2023-03", "doffCount": 277, "weightTon": 2.67, "oilKg": 35}, {"month": "2023-04", "doffCount": 504, "weightTon": 1.59, "oilKg": 21}, {"month": "2023-05", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2023-06", "doffCount": 206, "weightTon": 1.52, "oilKg": 20}, {"month": "2023-07", "doffCount": 141, "weightTon": 1.92, "oilKg": 25}, {"month": "2023-08", "doffCount": 261, "weightTon": 1.83, "oilKg": 24}, {"month": "2023-09", "doffCount": 591, "weightTon": 7.1, "oilKg": 92}, {"month": "2023-10", "doffCount": 194, "weightTon": 1.48, "oilKg": 19}, {"month": "2023-11", "doffCount": 208, "weightTon": 1.95, "oilKg": 25}, {"month": "2023-12", "doffCount": 1077, "weightTon": 8.04, "oilKg": 105}, {"month": "2024-01", "doffCount": 725, "weightTon": 4.23, "oilKg": 55}, {"month": "2024-02", "doffCount": 491, "weightTon": 4.31, "oilKg": 56}, {"month": "2024-03", "doffCount": 387, "weightTon": 4.09, "oilKg": 53}, {"month": "2024-04", "doffCount": 1125, "weightTon": 9.74, "oilKg": 127}, {"month": "2024-05", "doffCount": 51, "weightTon": 0.2, "oilKg": 3}, {"month": "2024-06", "doffCount": 589, "weightTon": 6.16, "oilKg": 80}, {"month": "2024-07", "doffCount": 2299, "weightTon": 28.64, "oilKg": 372}, {"month": "2024-08", "doffCount": 1381, "weightTon": 17.49, "oilKg": 227}, {"month": "2024-09", "doffCount": 1334, "weightTon": 15.75, "oilKg": 205}, {"month": "2024-10", "doffCount": 80, "weightTon": 1.13, "oilKg": 15}, {"month": "2024-11", "doffCount": 150, "weightTon": 1.15, "oilKg": 15}, {"month": "2024-12", "doffCount": 667, "weightTon": 8.15, "oilKg": 106}, {"month": "2025-01", "doffCount": 467, "weightTon": 3.87, "oilKg": 50}, {"month": "2025-02", "doffCount": 1967, "weightTon": 24.47, "oilKg": 318}, {"month": "2025-03", "doffCount": 1138, "weightTon": 14.1, "oilKg": 183}, {"month": "2025-04", "doffCount": 2682, "weightTon": 36.28, "oilKg": 472}, {"month": "2025-05", "doffCount": 1281, "weightTon": 14.84, "oilKg": 193}, {"month": "2025-06", "doffCount": 2055, "weightTon": 26.85, "oilKg": 349}, {"month": "2025-07", "doffCount": 513, "weightTon": 4.11, "oilKg": 53}, {"month": "2025-08", "doffCount": 2734, "weightTon": 35.44, "oilKg": 461}, {"month": "2025-09", "doffCount": 2050, "weightTon": 24.47, "oilKg": 318}, {"month": "2025-10", "doffCount": 1168, "weightTon": 14.86, "oilKg": 193}, {"month": "2025-11", "doffCount": 800, "weightTon": 10.53, "oilKg": 137}, {"month": "2025-12", "doffCount": 2217, "weightTon": 28.39, "oilKg": 369}, {"month": "2026-01", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2026-02", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2026-03", "doffCount": 0, "weightTon": 0, "oilKg": 0}, {"month": "2026-04", "doffCount": 304, "weightTon": 7.53, "oilKg": 98}, {"month": "2026-05", "doffCount": 1849, "weightTon": 22.11, "oilKg": 287}, {"month": "2026-06", "doffCount": 971, "weightTon": 11.21, "oilKg": 146}, {"month": "2026-07", "doffCount": 3570, "weightTon": 39.11, "oilKg": 508}, {"month": "2026-08", "doffCount": 5296, "weightTon": 61.56, "oilKg": 800}, {"month": "2026-09", "doffCount": 295, "weightTon": 3.49, "oilKg": 45}, {"month": "2026-10", "doffCount": 455, "weightTon": 5.72, "oilKg": 74}, {"month": "2026-11", "doffCount": 2325, "weightTon": 35.77, "oilKg": 465}]}}};

const FORECAST_OIL_ORDER = ['T-2227', 'B-1823', 'T-1206', 'P-1213', 'XF-5010'];
const FORECAST_OIL_META = {
  'T-2227':  { code: 'T-2227',  name: '紡絲助劑 T-2227',  concPct: 8,  isCompound: false, leadTime: 4, minSS: 250, color: '#06b6d4' },
  'B-1823':  { code: 'B-1823',  name: '紡絲助劑 B-1823',  concPct: 12, isCompound: false, leadTime: 5, minSS: 150, color: '#3b82f6' },
  'T-1206':  { code: 'T-1206',  name: '紡絲助劑 T-1206',  concPct: 15, isCompound: false, leadTime: 5, minSS: 250, color: '#f59e0b' },
  'P-1213':  { code: 'P-1213',  name: '紡絲助劑 P-1213',  concPct: 15, isCompound: false, leadTime: 5, minSS: 200, color: '#10b981' },
  'XF-5010': { code: 'XF-5010', name: '紡絲助劑 XF-5010', concPct: 20, isCompound: false,  leadTime: 7, minSS: 80,  color: '#a855f7' }
};

let selectedForecastOil = localStorage.getItem('barmag_selected_fc_oil') || 'T-2227';
if (!FORECAST_OIL_META[selectedForecastOil]) selectedForecastOil = 'T-2227';
let heatmapYearRange = localStorage.getItem('barmag_heatmap_range') === '3y' ? '3y' : 'all';

function setHeatmapYearRange(range) {
  heatmapYearRange = (range === '3y') ? '3y' : 'all';
  forecastHoverIndex = null;
  try { localStorage.setItem('barmag_heatmap_range', heatmapYearRange); } catch (_) {}
  if (typeof cachedForecastData !== 'undefined' && cachedForecastData) {
    renderForecastUI(cachedForecastData, Boolean(cachedForecastData.isLiveDb));
  }
}

// 前端同步內建單一油種 Holt-Winters 季節分解與阻尼趨勢預測 (確保 0 毫秒無閃爍渲染)
function computeSingleOilForecastClient(meta, historySeries, forecastPeriods = 6) {
  const n = Array.isArray(historySeries) ? historySeries.length : 0;
  const concRatio = (meta.concPct || 8) / 100.0;
  const parseYM = (str) => {
    const clean = String(str || '').trim().replace(/\//g, '-');
    const m = clean.match(/(\d{4})-(\d{1,2})/);
    if (m) return [parseInt(m[1], 10), parseInt(m[2], 10)];
    return [2026, 11];
  };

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
  const overallAvg = validVals.length > 0 ? validVals.reduce((a, b) => a + b, 0) / validVals.length : 1;
  const seasonalIndices = rawSeasonal.map(v => (v > 0 && overallAvg > 0 ? Number((v / overallAvg).toFixed(3)) : 1.0));

  const deseasonalized = historySeries.map((d) => {
    const [, mNum] = parseYM(d.month);
    const sIdx = seasonalIndices[mNum - 1] || 1.0;
    return d.oilKg / sIdx;
  });

  const nonZero = deseasonalized.filter(v => v > 0);
  let level = nonZero.length > 0 ? nonZero[0] : 200;
  let trend = 0;
  const alpha = 0.32;
  const beta = 0.08;
  for (let i = 1; i < deseasonalized.length; i++) {
    const val = deseasonalized[i] > 0 ? deseasonalized[i] : level * 0.7;
    const prev = level;
    level = alpha * val + (1 - alpha) * (level + trend);
    trend = beta * (level - prev) + (1 - beta) * trend;
  }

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
    const emulsionKg = Math.round(predictedOilKg / concRatio);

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
    totalDoffCount: historySeries.reduce((s, x) => s + (x.doffCount || 0), 0),
    totalOilKg: historySeries.reduce((s, x) => s + (x.oilKg || 0), 0),
    seasonalIndices,
    peakMonths,
    lowMonths,
    history: historySeries,
    forecast
  };
}

function buildDefaultPerOilData() {
  const oils = {};
  FORECAST_OIL_ORDER.forEach(code => {
    const baseHist = PER_OIL_EMBEDDED_BASELINE.oils[code]?.history || [];
    oils[code] = computeSingleOilForecastClient(FORECAST_OIL_META[code], baseHist, 6);
  });
  return {
    mode: 'per_oil_v2',
    isLiveDb: false,
    dataSource: '5年各油種落筒與配方基準鏡像 (191 萬筆)',
    months: PER_OIL_EMBEDDED_BASELINE.months,
    oilOrder: FORECAST_OIL_ORDER,
    oils
  };
}

let cachedForecastData = buildDefaultPerOilData();
let activeViewForecastData = null;

// 依目前選定的歷史年份區間（全部 6 年 vs 近 3 年）即時重算全頁 5 大油種模型
function buildScopedForecastData(rawData) {
  if (!rawData || !rawData.oils) return rawData;
  const is3y = heatmapYearRange === '3y';

  let minYr = 2021, maxYr = 2026;
  const refHist = rawData.oils['T-2227']?.history || [];
  if (refHist.length > 0) {
    const yrs = refHist.map(d => parseInt(String(d.month || '').slice(0, 4), 10)).filter(y => !isNaN(y));
    if (yrs.length > 0) {
      minYr = Math.min(...yrs);
      maxYr = Math.max(...yrs);
    }
  }
  const cutoffYr = is3y ? (maxYr - 2) : minYr;
  const rangeLabel = is3y ? `${cutoffYr}～${maxYr} 近 3 年` : `${minYr}～${maxYr} 歷年全部`;

  if (!is3y) {
    return { ...rawData, minYr, maxYr, cutoffYr, is3y: false, rangeLabel };
  }

  // 近 3 年模式：針對 5 大油種各自截斷近 3 年實績並即時重跑 Holt-Winters 淡旺季模型
  const scopedOils = {};
  FORECAST_OIL_ORDER.forEach(code => {
    const orig = rawData.oils[code];
    if (!orig) return;
    const sliced = (orig.history || []).filter(d => {
      const yr = parseInt(String(d.month || '').slice(0, 4), 10);
      return !isNaN(yr) && yr >= cutoffYr;
    });
    const meta = FORECAST_OIL_META[code] || orig;
    scopedOils[code] = computeSingleOilForecastClient(meta, sliced.length >= 12 ? sliced : (orig.history || []), 6);
  });

  return {
    ...rawData,
    oils: scopedOils,
    minYr,
    maxYr,
    cutoffYr,
    is3y: true,
    rangeLabel,
    dataSource: `${rawData.dataSource || '實績資料'} · 依 ${cutoffYr}～${maxYr} 近 3 年重算`
  };
}

function selectForecastOil(oilCode) {
  if (!FORECAST_OIL_META[oilCode]) return;
  selectedForecastOil = oilCode;
  try { localStorage.setItem('barmag_selected_fc_oil', oilCode); } catch (_) {}
  renderForecastUI(cachedForecastData, Boolean(cachedForecastData.isLiveDb));
}

function renderForecastUI(rawData, isLive) {
  if (!rawData || !rawData.oils) return;
  const data = buildScopedForecastData(rawData);
  activeViewForecastData = data;
  const pillEl = document.getElementById('forecast-datasource-pill');
  if (pillEl) {
    if (isLive && data.isLiveDb) {
      pillEl.textContent = '🟢 資料庫各油種實績直連';
      pillEl.style.background = 'rgba(16,185,129,0.15)';
      pillEl.style.color = '#10b981';
      pillEl.title = data.dataSource || '';
    } else {
      pillEl.textContent = '🟢 各油種 5 年實績基準';
      pillEl.style.background = 'rgba(6,182,212,0.15)';
      pillEl.style.color = '#06b6d4';
      pillEl.title = data.dataSource || '';
    }
  }

  // 1. 更新 5 大油種切換按鈕高亮狀態
  const tabsWrap = document.getElementById('forecast-oil-tabs');
  if (tabsWrap) {
    tabsWrap.innerHTML = FORECAST_OIL_ORDER.map(code => {
      const m = FORECAST_OIL_META[code];
      const active = code === selectedForecastOil;
      const label = `🛢️ ${code} (濃度 ${m.concPct}%)`;
      const style = active
        ? `background: ${m.color}; color: #fff; border: 1px solid ${m.color}; font-weight: 700; box-shadow: 0 2px 8px rgba(0,0,0,0.12);`
        : '';
      return `<button type="button" class="btn ${active ? 'btn-primary' : 'btn-secondary'} btn-sm" style="${style}" onclick="selectForecastOil('${code}')">${label}</button>`;
    }).join('');
  }

  const curOil = data.oils[selectedForecastOil] || data.oils['T-2227'];
  if (!curOil) return;

  // 2. 更新 4 張當前油種指標卡
  const codeEl = document.getElementById('fc-card-oil-code');
  const descEl = document.getElementById('fc-card-oil-desc');
  const peakEl = document.getElementById('fc-card-peak-months');
  const peakDescEl = document.getElementById('fc-card-peak-desc');
  const lowEl = document.getElementById('fc-card-low-months');
  const lowDescEl = document.getElementById('fc-card-low-desc');
  const nextKgEl = document.getElementById('fc-card-next-kg');
  const nextRopEl = document.getElementById('fc-card-next-rop');

  if (codeEl) {
    codeEl.style.color = curOil.color || 'var(--accent-cyan)';
    codeEl.innerHTML = `${curOil.code} <span style="font-size:0.95rem; font-weight:700;">(濃度 ${curOil.concPct}%)</span>`;
  }
  if (descEl) {
    descEl.textContent = `紡絲助劑 · 歷史累計耗油 ${Number(curOil.totalOilKg || 0).toLocaleString()} KG`;
  }
  if (peakEl) {
    peakEl.textContent = (curOil.peakMonths && curOil.peakMonths.length > 0) ? curOil.peakMonths.slice(0, 4).join('、') : '全年平穩';
  }
  if (peakDescEl) {
    peakDescEl.textContent = `最高旺季月份耗量達年均 ${Math.max(...(curOil.seasonalIndices || [1])).toFixed(2)} 倍`;
  }
  if (lowEl) {
    lowEl.textContent = (curOil.lowMonths && curOil.lowMonths.length > 0) ? curOil.lowMonths.slice(0, 4).join('、') : '無明顯淡季';
  }
  if (lowDescEl) {
    lowDescEl.textContent = `最低淡季月份約為年均 ${Math.min(...(curOil.seasonalIndices || [1])).toFixed(2)} 倍`;
  }
  const nextFc = (curOil.forecast && curOil.forecast[0]) ? curOil.forecast[0] : null;
  if (nextKgEl && nextFc) {
    nextKgEl.innerHTML = `${Number(nextFc.predictedOilKg).toLocaleString()} <span style="font-size:0.95rem; font-weight:500;">KG</span>`;
  }
  if (nextRopEl && nextFc) {
    nextRopEl.textContent = `${nextFc.month} (${nextFc.seasonTag}) · 建議 ROP：${Number(nextFc.dynamicROP).toLocaleString()} KG`;
  }

  // 3. 渲染 5 大油種全年 1~12 月平均使用量色階熱力圖 (顏色越深 ＝ 該月使用量越多)
  const matrixTbody = document.getElementById('forecast-season-matrix-tbody');
  if (matrixTbody) {
    const interpHex = (t) => {
      // 5 階單色深淺漸層：極淺藍 (#eff6ff) -> 淺藍 (#bfdbfe) -> 中藍 (#60a5fa) -> 深藍 (#2563eb) -> 極深藍 (#1e3a8a)
      const stops = [
        [239, 246, 255],
        [191, 219, 254],
        [96, 165, 250],
        [37, 99, 235],
        [30, 58, 138]
      ];
      const clamped = Math.max(0, Math.min(1, t));
      const pos = clamped * (stops.length - 1);
      const idx = Math.min(stops.length - 2, Math.floor(pos));
      const frac = pos - idx;
      const r = Math.round(stops[idx][0] + (stops[idx + 1][0] - stops[idx][0]) * frac);
      const g = Math.round(stops[idx][1] + (stops[idx + 1][1] - stops[idx][1]) * frac);
      const b = Math.round(stops[idx][2] + (stops[idx + 1][2] - stops[idx][2]) * frac);
      return `rgb(${r}, ${g}, ${b})`;
    };

    // 同步年份切換按鈕高亮與副標題文案
    const btnAll = document.getElementById('btn-hm-all');
    const btn3y = document.getElementById('btn-hm-3y');
    const hmDesc = document.getElementById('heatmap-range-desc');
    const is3y = heatmapYearRange === '3y';
    if (btnAll && btn3y) {
      btnAll.style.background = is3y ? 'transparent' : '#2563eb';
      btnAll.style.color = is3y ? 'var(--text-muted)' : '#ffffff';
      btnAll.style.fontWeight = is3y ? '600' : '700';
      btn3y.style.background = is3y ? '#2563eb' : 'transparent';
      btn3y.style.color = is3y ? '#ffffff' : 'var(--text-muted)';
      btn3y.style.fontWeight = is3y ? '700' : '600';
    }

    const minYr = data.minYr || 2021;
    const maxYr = data.maxYr || 2026;
    const cutoffYr = data.cutoffYr || minYr;
    const rangeLabel = data.rangeLabel || `${minYr}～${maxYr} 歷年全部`;
    if (btnAll) btnAll.textContent = `全部 (${minYr}~${maxYr})`;
    if (btn3y) btn3y.textContent = `近 3 年 (${maxYr - 2}~${maxYr})`;
    if (hmDesc) {
      hmDesc.innerHTML = is3y
        ? `依 ${cutoffYr}～${maxYr}（近 3 年最新產線結構）實績統計各月平均耗油量：<strong>顏色越深代表使用量越多、顏色越淺代表使用量越少</strong>（點擊任一列可切換下方預測曲線）`
        : `依 ${minYr}～${maxYr}（全部近 6 年）歷史實績統計各月平均耗油量：<strong>顏色越深代表使用量越多、顏色越淺代表使用量越少</strong>（點擊任一列可切換下方預測曲線）`;
    }

    matrixTbody.innerHTML = FORECAST_OIL_ORDER.map(code => {
      const o = data.oils[code];
      if (!o) return '';
      const isSel = code === selectedForecastOil;
      const rowStyle = isSel ? 'outline: 2px solid #a855f7; outline-offset: -2px;' : '';

      // 依選定年份區間統計該油種 1~12 月各自的實際平均月耗油量 (KG)
      const mSum = Array(12).fill(0);
      const mCnt = Array(12).fill(0);
      (o.history || []).forEach(d => {
        const mMatch = String(d.month || '').match(/(\d{4})-(\d{1,2})/);
        if (mMatch) {
          const yr = parseInt(mMatch[1], 10);
          const mIdx = parseInt(mMatch[2], 10) - 1;
          if (yr >= cutoffYr && mIdx >= 0 && mIdx < 12) {
            mSum[mIdx] += Number(d.oilKg || 0);
            mCnt[mIdx] += 1;
          }
        }
      });
      const mAvg = mSum.map((s, idx) => (mCnt[idx] > 0 ? Math.round(s / mCnt[idx]) : 0));
      const minAvg = Math.min(...mAvg);
      const maxAvg = Math.max(...mAvg);
      const span = Math.max(1, maxAvg - minAvg);

      const cells = mAvg.map((avgKg, mIdx) => {
        const ratio = (avgKg - minAvg) / span; // 0.0 (最淡) ~ 1.0 (最旺/使用量最多)
        const bg = interpHex(ratio);
        const fg = ratio >= 0.50 ? '#ffffff' : '#1e293b';
        const fw = ratio >= 0.60 ? '800' : '600';
        return `<td style="padding: 3px 2px;">
          <div style="background:${bg}; color:${fg}; font-weight:${fw}; font-family:monospace; font-size:0.76rem; padding:0.42rem 0.1rem; border-radius:5px; transition:transform 0.12s;" title="[${rangeLabel}] ${code} ${mIdx + 1}月平均使用量：${avgKg.toLocaleString()} KG">
            ${avgKg.toLocaleString()} <span style="font-size:0.65rem; opacity:0.85;">KG</span>
          </div>
        </td>`;
      }).join('');

      return `
        <tr onclick="selectForecastOil('${code}')" style="cursor:pointer; border-bottom:1px solid var(--border-color); ${rowStyle}" title="點擊切換下方 ${code} 預測曲線">
          <td style="padding:0.5rem 0.4rem; text-align:center; font-weight:800; color:${o.color}; white-space:nowrap;">
            ${isSel ? '▶ ' : ''}${code}
          </td>
          ${cells}
        </tr>
      `;
    }).join('');
  }

  // 4. 更新圖表與表格標題
  const chartTitleEl = document.getElementById('forecast-chart-title');
  const tableTitleEl = document.getElementById('forecast-table-title');
  const typeNote = `濃度 ${curOil.concPct}%`;
  const scopeTag = data.is3y ? `${data.cutoffYr}～${data.maxYr} 近 3 年` : `${data.minYr}～${data.maxYr} 歷年`;
  if (chartTitleEl) {
    chartTitleEl.innerHTML = `<span>📈</span> 【${curOil.code} (${typeNote})】${scopeTag}月耗量實績與未來半年預測曲線`;
  }
  if (tableTitleEl) {
    tableTitleEl.innerHTML = `<span>📋</span> 【${curOil.code} (${typeNote})】未來 6 個月需求預測、淡旺季與動態安全庫存決策表 <span style="font-size:0.78rem; color:var(--text-muted); font-weight:500;">(依${scopeTag}模型演算)</span>`;
  }

  // 5. 渲染該油種未來 6 個月預測決策表 (8 欄全置中)
  const tbodyEl = document.getElementById('forecast-table-tbody');
  if (tbodyEl && Array.isArray(curOil.forecast)) {
    tbodyEl.innerHTML = curOil.forecast.map((f, idx) => {
      let badgeColor = '#64748b';
      let badgeBg = 'rgba(100,116,139,0.15)';
      if (f.seasonTag.includes('高峰')) {
        badgeColor = '#ef4444';
        badgeBg = 'rgba(239,68,68,0.16)';
      } else if (f.seasonTag.includes('旺季')) {
        badgeColor = '#d97706';
        badgeBg = 'rgba(245,158,11,0.16)';
      } else if (f.seasonTag.includes('淡季')) {
        badgeColor = '#0891b2';
        badgeBg = 'rgba(6,182,212,0.16)';
      }

      return `
        <tr style="border-bottom: 1px solid var(--border-color);">
          <td style="padding: 0.65rem 0.4rem; text-align: center; font-weight: 700; color: #a855f7; font-family: monospace;">
            ${f.month}
            ${idx === 0 ? '<span style="font-size:0.65rem; background:#a855f7; color:#fff; padding:1px 5px; border-radius:3px; margin-left:4px;">次月</span>' : ''}
          </td>
          <td style="padding: 0.65rem 0.4rem; text-align: center; font-family: monospace; color: #f59e0b; font-weight: 800; font-size: 0.94rem;">
            ${Number(f.predictedOilKg).toLocaleString()} KG
          </td>
          <td style="padding: 0.65rem 0.4rem; text-align: center; font-family: monospace; color: var(--text-muted); font-size: 0.84rem;">
            ${Number(f.lowerOilKg).toLocaleString()} ~ ${Number(f.upperOilKg).toLocaleString()} KG
          </td>
          <td style="padding: 0.65rem 0.4rem; text-align: center; font-family: monospace; color: #06b6d4; font-weight: 600;">
            ${Number(f.emulsionKg).toLocaleString()} KG <span style="font-size:0.72rem; opacity:0.8;">(${curOil.concPct}%)</span>
          </td>
          <td style="padding: 0.65rem 0.4rem; text-align: center; font-family: monospace; font-weight: 700;">
            ${Number(f.seasonFactor).toFixed(2)}x
          </td>
          <td style="padding: 0.65rem 0.4rem; text-align: center;">
            <span style="background: ${badgeBg}; color: ${badgeColor}; padding: 0.2rem 0.65rem; border-radius: 999px; font-size: 0.78rem; font-weight: 600; white-space: nowrap;">
              ${f.seasonTag}
            </span>
          </td>
          <td style="padding: 0.65rem 0.4rem; text-align: center; font-family: monospace;">
            ${Number(f.dynamicSS).toLocaleString()} KG
          </td>
          <td style="padding: 0.65rem 0.4rem; text-align: center; font-family: monospace; font-weight: 700; color: #a855f7;">
            ${Number(f.dynamicROP).toLocaleString()} KG
          </td>
        </tr>
      `;
    }).join('');
  }

  // 6. 渲染該油種專屬決策洞察
  const insightEl = document.getElementById('forecast-insight-box');
  if (insightEl) {
    const peakText = (curOil.peakMonths && curOil.peakMonths.length) ? curOil.peakMonths.join('、') : '全年平穩';
    const lowText = (curOil.lowMonths && curOil.lowMonths.length) ? curOil.lowMonths.join('、') : '無明顯淡季';
    const concExplain = `<strong>${curOil.code} 配油濃度為 ${curOil.concPct}%</strong>（前置交期 ${curOil.leadTime} 天），系統已依該油種專屬機台與批號投產紀錄獨立拆解季節指數並換算耗油量。`;
    insightEl.innerHTML = `
      <div style="font-weight: 700; color: ${curOil.color}; margin-bottom: 0.3rem; display: flex; align-items: center; gap: 0.5rem;">
        <span>🧠 【${curOil.code}】專屬淡旺季與備料決策建議</span>
        <span style="font-size: 0.72rem; color: var(--text-muted); font-weight: 400;">(${data.dataSource || ''})</span>
      </div>
      <p style="margin: 0;">
        1. ${concExplain}<br>
        2. <strong>淡旺季規律：</strong>歷史實績顯示本油種於 <strong style="color:#ef4444;">${peakText}</strong> 為投產旺季（建議提前拉高安全庫存與 ROP），於 <strong style="color:#0891b2;">${lowText}</strong> 為換線或歲修淡季（可適度控管叫貨量避免庫存積壓）。
      </p>
    `;
  }

  if (typeof renderMonthlyHistoryTable === 'function') {
    try { renderMonthlyHistoryTable(); } catch (_) {}
  }

  setTimeout(() => {
    renderActiveForecastChart();
  }, 20);
}

async function load5YearsForecastData(isManual = false) {
  const pillEl = document.getElementById('forecast-datasource-pill');
  if (isManual) {
    if (pillEl) pillEl.textContent = '🔄 正在運算各油種淡旺季模型...';
    showToast('🤖 正在依各油種獨立演算淡旺季指數與未來 6 個月助劑原液需求...', 'info');
  }

  // 0ms 立即渲染內建/快取之 5 大油種數據，杜絕重整畫面閃跳
  let data = cachedForecastData || buildDefaultPerOilData();
  try {
    const cachedRaw = localStorage.getItem('barmag_per_oil_forecast_v5');
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw);
      if (parsed && parsed.mode === 'per_oil_v2' && parsed.oils) {
        data = parsed;
        cachedForecastData = data;
      }
    }
  } catch (_) {}
  renderForecastUI(data, Boolean(data.isLiveDb));

  let fetchSucceeded = false;
  try {
    const res = await fetch(apiUrl('/api/forecast/5years'));
    if (res.ok) {
      const json = await res.json();
      if (json && json.success && json.mode === 'per_oil_v2' && json.oils) {
        data = json;
        fetchSucceeded = true;
      }
    }
  } catch (err) {
    console.warn('API /api/forecast/5years 離線，使用內建各油種 71 個月實績基準:', err.message);
  }

  cachedForecastData = data;
  try {
    if (fetchSucceeded) localStorage.setItem('barmag_per_oil_forecast_v5', JSON.stringify(data));
  } catch (_) {}

  renderForecastUI(data, fetchSucceeded);
  if (isManual) {
    showToast('✅ 各油種淡旺季與未來 6 個月耗量預測更新完成！', 'success');
  }
}

let forecastHoverIndex = null;

function renderActiveForecastChart(hoverIdx = forecastHoverIndex) {
  const src = activeViewForecastData || cachedForecastData;
  const curOil = (src && src.oils)
    ? (src.oils[selectedForecastOil] || src.oils['T-2227'])
    : null;
  if (!curOil) return;
  renderForecastChart(curOil.history, curOil.forecast, hoverIdx, curOil);
}

function renderForecastChart(historyData, forecastData, hoverIndex = null, oilMeta = null) {
  const canvas = document.getElementById('forecastCanvas');
  if (!canvas) return;
  const container = canvas.parentElement;
  const w = container ? container.clientWidth : 900;
  const h = container ? container.clientHeight : 310;
  if (w <= 0 || h <= 0) return;

  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = w + 'px';
  canvas.style.height = h + 'px';

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const hist = Array.isArray(historyData) ? historyData : [];
  const fore = Array.isArray(forecastData) ? forecastData : [];
  if (hist.length === 0) return;

  const lineColor = (oilMeta && oilMeta.color) ? oilMeta.color : '#06b6d4';
  const oilLabel = (oilMeta && oilMeta.code) ? `${oilMeta.code} (${oilMeta.concPct}%)` : selectedForecastOil;

  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  const textColor = isLight ? '#475569' : '#94a3b8';
  const gridColor = isLight ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.07)';

  const padLeft = 68;
  const padRight = 28;
  const padTop = 38;
  const padBottom = 34;
  const plotW = w - padLeft - padRight;
  const plotH = h - padTop - padBottom;

  // 左 72% 呈現歷史月耗油量 (KG)，右 28% 放大呈現未來 6 個月預測區間
  const histW = plotW * 0.72;
  const foreW = plotW * 0.28;

  const getX = (idx) => {
    if (idx < hist.length) {
      return padLeft + (idx / Math.max(1, hist.length - 1)) * histW;
    }
    const fIdx = idx - hist.length + 1;
    return padLeft + histW + (fIdx / Math.max(1, fore.length)) * foreW;
  };

  let maxKg = 100;
  hist.forEach(d => { if (d.oilKg > maxKg) maxKg = d.oilKg; });
  fore.forEach(d => { if (d.upperOilKg > maxKg) maxKg = d.upperOilKg; });
  maxKg = Math.ceil((maxKg * 1.18) / 50) * 50;

  const getY = (val) => padTop + plotH - (val / maxKg) * plotH;

  // 水平格線與 KG 刻度
  ctx.font = '11px Inter, sans-serif';
  ctx.fillStyle = textColor;
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const val = Math.round((maxKg / steps) * i);
    const y = getY(val);
    ctx.beginPath();
    ctx.moveTo(padLeft, y);
    ctx.lineTo(w - padRight, y);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(`${val.toLocaleString()} KG`, padLeft - 8, y + 4);
  }

  // X 軸年份標記
  ctx.textAlign = 'center';
  hist.forEach((d, i) => {
    if (String(d.month).endsWith('-01')) {
      const yr = String(d.month).slice(0, 4);
      ctx.fillStyle = textColor;
      ctx.fillText(yr, getX(i), h - 10);
    }
  });

  // 預測分界線與紫色淡底區
  const splitX = getX(hist.length - 1);
  ctx.save();
  ctx.fillStyle = isLight ? 'rgba(168,85,247,0.04)' : 'rgba(168,85,247,0.07)';
  ctx.fillRect(splitX, padTop, w - padRight - splitX, plotH);
  ctx.strokeStyle = '#a855f7';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(splitX, padTop);
  ctx.lineTo(splitX, padTop + plotH);
  ctx.stroke();
  ctx.fillStyle = '#a855f7';
  ctx.font = 'bold 11px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('▼ 預測未來半年 (6個月) 使用量', splitX + (w - padRight - splitX) / 2, padTop + 14);
  ctx.restore();

  // 1. 歷史耗油曲線與面積
  ctx.beginPath();
  hist.forEach((d, i) => {
    const x = getX(i);
    const y = getY(d.oilKg);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.lineTo(splitX, padTop + plotH);
  ctx.lineTo(getX(0), padTop + plotH);
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
  grad.addColorStop(0, lineColor + '38');
  grad.addColorStop(1, lineColor + '03');
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.beginPath();
  hist.forEach((d, i) => {
    const x = getX(i);
    const y = getY(d.oilKg);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // 2. 95% 信賴區間帶
  if (fore.length > 0) {
    ctx.beginPath();
    ctx.moveTo(splitX, getY(hist[hist.length - 1].oilKg));
    fore.forEach((f, j) => ctx.lineTo(getX(hist.length + j), getY(f.upperOilKg)));
    for (let j = fore.length - 1; j >= 0; j--) {
      ctx.lineTo(getX(hist.length + j), getY(fore[j].lowerOilKg));
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(168, 85, 247, 0.16)';
    ctx.fill();

    // 3. 預測紫色主線與交錯數值膠囊
    ctx.beginPath();
    ctx.moveTo(splitX, getY(hist[hist.length - 1].oilKg));
    fore.forEach((f, j) => ctx.lineTo(getX(hist.length + j), getY(f.predictedOilKg)));
    ctx.strokeStyle = '#a855f7';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    fore.forEach((f, j) => {
      const fx = getX(hist.length + j);
      const fy = getY(f.predictedOilKg);
      ctx.beginPath();
      ctx.arc(fx, fy, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#a855f7';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // 月份 X 軸簡碼
      ctx.fillStyle = '#a855f7';
      ctx.font = '10px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(f.month.slice(5) + '月', fx, h - 10);

      // 上下交錯顯示 KG 標籤避免重疊
      const tag = `${f.predictedOilKg}KG`;
      ctx.font = 'bold 10px Inter, sans-serif';
      const tw = ctx.measureText(tag).width + 8;
      const offsetY = (j % 2 === 0) ? -18 : 14;
      ctx.fillStyle = '#a855f7';
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(fx - tw / 2, fy + offsetY - 9, tw, 15, 4) : ctx.rect(fx - tw / 2, fy + offsetY - 9, tw, 15);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(tag, fx, fy + offsetY + 2);
    });
  }

  // 圖例
  ctx.save();
  ctx.font = '11px Inter, sans-serif';
  ctx.textAlign = 'left';
  const leg1Text = `${oilLabel} 歷史每月實際使用量 (KG)`;
  ctx.fillStyle = lineColor;
  ctx.beginPath(); ctx.arc(padLeft + 6, 15, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = textColor;
  ctx.fillText(leg1Text, padLeft + 16, 19);

  const leg2X = padLeft + 34 + ctx.measureText(leg1Text).width;
  ctx.fillStyle = '#a855f7';
  ctx.beginPath(); ctx.arc(leg2X, 15, 4.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = textColor;
  ctx.fillText('紫色 Trend：預測未來半年每月使用量 (KG)', leg2X + 10, 19);
  ctx.restore();

  // 滑鼠懸浮十字準心與提示卡
  const totalPts = hist.length + fore.length;
  if (hoverIndex !== null && hoverIndex >= 0 && hoverIndex < totalPts) {
    const hx = getX(hoverIndex);
    const isFore = hoverIndex >= hist.length;
    const item = isFore ? fore[hoverIndex - hist.length] : hist[hoverIndex];
    const valKg = isFore ? item.predictedOilKg : item.oilKg;
    const hy = getY(valKg);

    ctx.save();
    ctx.strokeStyle = isFore ? '#a855f7' : lineColor;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(hx, padTop);
    ctx.lineTo(hx, padTop + plotH);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = isFore ? '#a855f7' : lineColor;
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.stroke();

    const lines = isFore
      ? [
          `🔮 ${item.month} (${oilLabel} 預測)`,
          `預測助劑：${Number(item.predictedOilKg).toLocaleString()} KG`,
          `95% 區間：${Number(item.lowerOilKg).toLocaleString()} ~ ${Number(item.upperOilKg).toLocaleString()} KG`,
          `淡旺季：${item.seasonTag} (${item.seasonFactor}x)`
        ]
      : [
          `📊 ${item.month} (${oilLabel} 實績)`,
          `實績耗油：${Number(item.oilKg).toLocaleString()} KG`,
          `對應落筒：${Number(item.doffCount || 0).toLocaleString()} 筆`
        ];

    ctx.font = '11px Inter, sans-serif';
    let maxW = 0;
    lines.forEach(l => { const mw = ctx.measureText(l).width; if (mw > maxW) maxW = mw; });
    const boxW = maxW + 20;
    const boxH = lines.length * 18 + 12;
    let bx = hx + 12;
    if (bx + boxW > w - padRight) bx = hx - boxW - 12;
    const by = Math.max(padTop + 6, Math.min(hy - boxH / 2, padTop + plotH - boxH - 4));

    ctx.fillStyle = 'rgba(15, 23, 42, 0.94)';
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(bx, by, boxW, boxH, 6) : ctx.rect(bx, by, boxW, boxH);
    ctx.fill();
    lines.forEach((l, idx) => {
      ctx.fillStyle = idx === 0 ? '#f8fafc' : (idx === 1 ? (isFore ? '#d8b4fe' : '#67e8f9') : '#cbd5e1');
      ctx.textAlign = 'left';
      ctx.fillText(l, bx + 10, by + 18 + idx * 18);
    });
    ctx.restore();
  }
}

// 綁定預測畫布滑鼠互動
(function bindForecastCanvasHover() {
  document.addEventListener('DOMContentLoaded', () => {
    const canvas = document.getElementById('forecastCanvas');
    if (!canvas) return;
    canvas.addEventListener('mousemove', (e) => {
      const curOil = (activeViewForecastData || cachedForecastData)?.oils?.[selectedForecastOil];
      if (!curOil) return;
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const padLeft = 68, padRight = 28;
      const plotW = canvas.clientWidth - padLeft - padRight;
      const histLen = curOil.history.length;
      const foreLen = curOil.forecast.length;
      const histW = plotW * 0.72;
      const foreW = plotW * 0.28;

      if (mx < padLeft || mx > padLeft + plotW) {
        if (forecastHoverIndex !== null) { forecastHoverIndex = null; renderActiveForecastChart(null); }
        return;
      }
      let idx = 0;
      if (mx <= padLeft + histW) {
        idx = Math.round(((mx - padLeft) / histW) * (histLen - 1));
      } else {
        const fStep = Math.round(((mx - padLeft - histW) / foreW) * foreLen);
        idx = Math.min(histLen + foreLen - 1, histLen + Math.max(1, fStep) - 1);
      }
      if (idx !== forecastHoverIndex) {
        forecastHoverIndex = idx;
        renderActiveForecastChart(idx);
      }
    });
    canvas.addEventListener('mouseleave', () => {
      if (forecastHoverIndex !== null) {
        forecastHoverIndex = null;
        renderActiveForecastChart(null);
      }
    });
  });
})();

function exportForecastCSV() {
  const data = activeViewForecastData || cachedForecastData || buildDefaultPerOilData();
  const rows = [['【化纖紡絲助劑 - 5大現役油種淡旺季與未來6個月需求預測總表】']];
  rows.push(['油種代號', '配油濃度(%)', '種類', '預測月份', '預測助劑需求(KG)', '95%下界(KG)', '95%上界(KG)', '折合油水總量(KG)', '季節指數', '淡旺季判定', '動態安全庫存SS(KG)', '動態再訂購點ROP(KG)']);

  FORECAST_OIL_ORDER.forEach(code => {
    const o = data.oils[code];
    if (!o || !Array.isArray(o.forecast)) return;
    o.forecast.forEach(f => {
      rows.push([
        code,
        `${o.concPct}%`,
        '紡絲助劑',
        f.month,
        f.predictedOilKg,
        f.lowerOilKg,
        f.upperOilKg,
        f.emulsionKg,
        f.seasonFactor,
        f.seasonTag,
        f.dynamicSS,
        f.dynamicROP
      ]);
    });
  });

  const csvContent = '\uFEFF' + rows.map(r => r.join(',')).join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `各油種淡旺季與耗量AI預測報表_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast('📥 5 大油種淡旺季與未來 6 個月預測報表已匯出 CSV！', 'success');
}

if (typeof window !== 'undefined') {
  window.load5YearsForecastData = load5YearsForecastData;
  window.selectForecastOil = selectForecastOil;
  window.setHeatmapYearRange = setHeatmapYearRange;
  window.switchOilBottomTab = switchOilBottomTab;
  window.renderMonthlyHistoryTable = renderMonthlyHistoryTable;
  window.exportForecastCSV = exportForecastCSV;
  window.renderForecastChart = renderForecastChart;
  window.renderActiveForecastChart = renderActiveForecastChart;
}
