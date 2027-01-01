/**
 * ぽかぽか牧場ライフ — 独立農業システム
 * ES module / UI・3Dエンジンに依存しないゲームロジック
 *
 * 仕様:
 * - 通常畑12区画を初期化可能（水田は別タイプとして拡張）
 * - 耕す→種まき→その日の水やり→日付更新で成長
 * - 水やりは同じ区画につき1日1回
 * - 水やりをした区画だけ、その日の更新で成長
 * - 耕す/水やりは各5体力、1日開始時に体力100へ回復
 * - 歩行はこのモジュールの体力を消費しない
 * - 収穫後は耕作済み状態へ戻る
 *
 * 未確定の季節・作物・肥料・品質ルールは外部設定で追加できる。
 */

export const FARMING_RULES = Object.freeze({
  initialStamina: 100,
  tillCost: 5,
  waterCost: 5,
  normalPlotCount: 12,
  waterOncePerPlotPerDay: true,
  growthRequiresDailyWater: true,
  restoreStaminaAtDayStart: true
});

export const DEFAULT_CROPS = Object.freeze({
  sweet_potato: {
    id: "sweet_potato", name: "さつまいも", season: "autumn",
    growthDays: 6, seedPrice: 20, sellPrice: 55, yield: 1
  },
  eggplant: {
    id: "eggplant", name: "なす", season: "autumn",
    growthDays: 7, seedPrice: 18, sellPrice: 48, yield: 1
  },
  spinach: {
    id: "spinach", name: "ほうれん草", season: "winter",
    growthDays: 5, seedPrice: 14, sellPrice: 38, yield: 1
  },
  cabbage: {
    id: "cabbage", name: "キャベツ", season: "winter",
    growthDays: 8, seedPrice: 22, sellPrice: 62, yield: 1
  }
});

const clone = value => JSON.parse(JSON.stringify(value));

export class FarmingError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "FarmingError";
    this.code = code;
  }
}

export class FarmingSystem {
  constructor(options = {}) {
    this.rules = { ...FARMING_RULES, ...(options.rules || {}) };
    this.crops = { ...DEFAULT_CROPS, ...(options.crops || {}) };
    this.state = options.state ? clone(options.state) : this.createInitialState(options);
    this.validateState();
  }

  createInitialState(options = {}) {
    const count = options.normalPlotCount ?? this.rules.normalPlotCount;
    return {
      version: 1,
      day: options.day ?? 1,
      season: options.season ?? "spring",
      stamina: this.rules.initialStamina,
      inventory: { seeds: {}, crops: {}, produce: {}, money: options.money ?? 500 },
      plots: Array.from({ length: count }, (_, i) => ({
        id: `plot_${i + 1}`,
        type: "normal",
        soil: "untilled", // untilled | tilled
        cropId: null,
        growth: 0,
        wateredOnDay: null,
        plantedOnDay: null,
        fertilizer: null
      })),
      paddy: {
        id: "paddy_1",
        type: "paddy",
        soil: "untilled",
        cropId: null,
        growth: 0,
        wateredOnDay: null,
        plantedOnDay: null,
        fertilizer: null
      },
      shippingBin: [],
      log: []
    };
  }

  validateState() {
    if (!this.state || !Array.isArray(this.state.plots) || !this.state.inventory) {
      throw new FarmingError("INVALID_STATE", "農業データの形式が正しくありません。");
    }
    if (!Number.isFinite(this.state.day) || this.state.day < 1) {
      throw new FarmingError("INVALID_DAY", "日付データが正しくありません。");
    }
    if (!Number.isFinite(this.state.stamina) || this.state.stamina < 0) {
      throw new FarmingError("INVALID_STAMINA", "体力データが正しくありません。");
    }
  }

  getState() { return clone(this.state); }

  getPlot(plotId) {
    const plot = this.state.plots.find(p => p.id === plotId) ||
      (this.state.paddy.id === plotId ? this.state.paddy : null);
    if (!plot) throw new FarmingError("PLOT_NOT_FOUND", `区画 ${plotId} が見つかりません。`);
    return plot;
  }

  getCrop(cropId) {
    const crop = this.crops[cropId];
    if (!crop) throw new FarmingError("CROP_NOT_FOUND", "作物データが見つかりません。");
    return crop;
  }

  requireStamina(cost) {
    if (this.state.stamina < cost) {
      throw new FarmingError("NOT_ENOUGH_STAMINA", "体力が足りません。");
    }
  }

  spendStamina(cost) { this.state.stamina -= cost; }

  addLog(type, details = {}) {
    this.state.log.push({ day: this.state.day, season: this.state.season, type, ...details });
    if (this.state.log.length > 200) this.state.log.splice(0, this.state.log.length - 200);
  }

  addSeeds(cropId, amount = 1) {
    this.getCrop(cropId);
    if (!Number.isInteger(amount) || amount < 1) throw new FarmingError("INVALID_AMOUNT", "個数が正しくありません。");
    this.state.inventory.seeds[cropId] = (this.state.inventory.seeds[cropId] || 0) + amount;
    return this.getState();
  }

  buySeeds(cropId, amount = 1) {
    const crop = this.getCrop(cropId);
    if (!Number.isInteger(amount) || amount < 1) throw new FarmingError("INVALID_AMOUNT", "個数が正しくありません。");
    const total = crop.seedPrice * amount;
    if (this.state.inventory.money < total) throw new FarmingError("NOT_ENOUGH_MONEY", "お金が足りません。");
    this.state.inventory.money -= total;
    this.addSeeds(cropId, amount);
    this.addLog("seed_purchase", { cropId, amount, total });
    return this.getState();
  }

  till(plotId) {
    const plot = this.getPlot(plotId);
    if (plot.cropId) throw new FarmingError("PLOT_OCCUPIED", "作物が育っている区画は耕せません。");
    if (plot.soil === "tilled") throw new FarmingError("ALREADY_TILLED", "この区画はすでに耕されています。");
    this.requireStamina(this.rules.tillCost);
    this.spendStamina(this.rules.tillCost);
    plot.soil = "tilled";
    this.addLog("till", { plotId });
    return this.getState();
  }

  plant(plotId, cropId) {
    const plot = this.getPlot(plotId);
    const crop = this.getCrop(cropId);
    if (plot.soil !== "tilled" || plot.cropId) throw new FarmingError("NOT_READY_TO_PLANT", "先に空いている区画を耕してください。");
    if (crop.season && crop.season !== this.state.season) {
      throw new FarmingError("WRONG_SEASON", "この種は現在の季節には植えられません。");
    }
    const stock = this.state.inventory.seeds[cropId] || 0;
    if (stock < 1) throw new FarmingError("NO_SEEDS", "種を持っていません。");
    this.state.inventory.seeds[cropId] = stock - 1;
    plot.cropId = cropId;
    plot.growth = 0;
    plot.plantedOnDay = this.state.day;
    plot.wateredOnDay = null;
    plot.fertilizer = null;
    this.addLog("plant", { plotId, cropId });
    return this.getState();
  }

  water(plotId) {
    const plot = this.getPlot(plotId);
    if (!plot.cropId) throw new FarmingError("NO_CROP", "水やりする作物がありません。");
    if (plot.wateredOnDay === this.state.day) {
      throw new FarmingError("ALREADY_WATERED", "この区画には今日は水やり済みです。");
    }
    this.requireStamina(this.rules.waterCost);
    this.spendStamina(this.rules.waterCost);
    plot.wateredOnDay = this.state.day;
    this.addLog("water", { plotId, cropId: plot.cropId });
    return this.getState();
  }

  applyFertilizer(plotId, fertilizerId, effect = {}) {
    const plot = this.getPlot(plotId);
    if (!plot.cropId) throw new FarmingError("NO_CROP", "肥料を使う作物がありません。");
    // 肥料の種類・入手方法・効果量は未確定のため、効果値は呼び出し側から注入する。
    plot.fertilizer = {
      id: fertilizerId,
      growthBonus: Number(effect.growthBonus || 0),
      qualityBonus: Number(effect.qualityBonus || 0),
      yieldBonus: Number(effect.yieldBonus || 0)
    };
    this.addLog("fertilize", { plotId, fertilizerId });
    return this.getState();
  }

  advanceDay(nextSeason = this.state.season) {
    const grown = [];
    for (const plot of [...this.state.plots, this.state.paddy]) {
      if (!plot.cropId) continue;
      if (plot.wateredOnDay === this.state.day) {
        const crop = this.getCrop(plot.cropId);
        const bonus = plot.fertilizer?.growthBonus || 0;
        plot.growth = Math.min(crop.growthDays, plot.growth + 1 + bonus);
        grown.push({ plotId: plot.id, cropId: plot.cropId, growth: plot.growth, growthDays: crop.growthDays });
      }
      plot.wateredOnDay = null;
    }
    this.state.day += 1;
    this.state.season = nextSeason;
    if (this.rules.restoreStaminaAtDayStart) this.state.stamina = this.rules.initialStamina;
    this.addLog("day_advanced", { grown });
    return { state: this.getState(), grown };
  }

  harvest(plotId) {
    const plot = this.getPlot(plotId);
    if (!plot.cropId) throw new FarmingError("NO_CROP", "収穫できる作物がありません。");
    const crop = this.getCrop(plot.cropId);
    if (plot.growth < crop.growthDays) throw new FarmingError("NOT_MATURE", "作物はまだ育ちきっていません。");
    const fertilizer = plot.fertilizer || {};
    const amount = Math.max(1, crop.yield + (fertilizer.yieldBonus || 0));
    const qualityBonus = fertilizer.qualityBonus || 0;
    const item = {
      cropId: crop.id,
      name: crop.name,
      amount,
      quality: qualityBonus > 0 ? "high" : "normal",
      unitPrice: crop.sellPrice,
      harvestedOnDay: this.state.day
    };
    this.state.inventory.produce[crop.id] = (this.state.inventory.produce[crop.id] || 0) + amount;
    Object.assign(plot, {
      soil: "tilled", cropId: null, growth: 0,
      wateredOnDay: null, plantedOnDay: null, fertilizer: null
    });
    this.addLog("harvest", { plotId, item });
    return { item, state: this.getState() };
  }

  ship(cropId, amount) {
    const crop = this.getCrop(cropId);
    const stock = this.state.inventory.produce[cropId] || 0;
    if (!Number.isInteger(amount) || amount < 1 || amount > stock) {
      throw new FarmingError("INVALID_SHIP_AMOUNT", "出荷する個数が正しくありません。");
    }
    this.state.inventory.produce[cropId] = stock - amount;
    const revenue = crop.sellPrice * amount;
    this.state.inventory.money += revenue;
    const shipment = { cropId, name: crop.name, amount, revenue, day: this.state.day };
    this.state.shippingBin.push(shipment);
    this.addLog("ship", shipment);
    return { shipment, state: this.getState() };
  }

  getAvailableCrops() {
    return Object.values(this.crops)
      .filter(c => !c.season || c.season === this.state.season)
      .map(clone);
  }

  getPlotSummary(plotId) {
    const plot = this.getPlot(plotId);
    if (!plot.cropId) return { ...clone(plot), status: plot.soil === "tilled" ? "tilled" : "untilled" };
    const crop = this.getCrop(plot.cropId);
    return {
      ...clone(plot),
      crop: clone(crop),
      status: plot.growth >= crop.growthDays ? "ready" : "growing",
      progress: Math.min(1, plot.growth / crop.growthDays)
    };
  }
}

export function createFarmingSystem(options) {
  return new FarmingSystem(options);
}
