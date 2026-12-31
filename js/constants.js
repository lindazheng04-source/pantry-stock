// Constants & Defaults for Pantry Stock

export const THEME_KEY = 'bujo_theme_mode';
export const STATE_KEY = 'pantry_stock_state_v1';
export const CONFIG_KEY = 'pantry_stock_config_v1';
export const QUEUE_KEY = 'pantry_stock_queue_v1';

export const BACKUP_VERSION = 1;
export const BACKUP_REMINDER_DAYS = 14;
export const MAX_LOCAL_LOGS = 60;

export const CATEGORIES = ['衛浴', '廚房', '清潔', '常備'];

export const UNIT_PRESETS = ['卷', '瓶', '包', '盒', '袋', '個', '條', '罐'];

export const DEFAULT_ACTORS = ['我', '媽媽'];

export const SAMPLE_ITEMS = [
  { name: '抽取式衛生紙', category: '衛浴', quantity: 2, unit: '包', minThreshold: 3 },
  { name: '捲筒衛生紙', category: '衛浴', quantity: 6, unit: '卷', minThreshold: 4 },
  { name: '洗髮精', category: '衛浴', quantity: 1, unit: '瓶', minThreshold: 1 },
  { name: '洗碗精', category: '廚房', quantity: 0, unit: '瓶', minThreshold: 1 },
  { name: '廚房紙巾', category: '廚房', quantity: 4, unit: '卷', minThreshold: 2 },
  { name: '洗衣精', category: '清潔', quantity: 1, unit: '瓶', minThreshold: 1 },
  { name: '垃圾袋（中）', category: '清潔', quantity: 3, unit: '卷', minThreshold: 2 },
  { name: '酒精噴霧', category: '常備', quantity: 2, unit: '瓶', minThreshold: 1 },
  { name: '口罩', category: '常備', quantity: 1, unit: '盒', minThreshold: 1 }
];
