import { INITIAL_FUEL_PRICES } from './boholData';

export function loadFromStorage<T>(key: string, defaultData: T): T {
  try {
    const item = localStorage.getItem(key);
    if (!item) {
      localStorage.setItem(key, JSON.stringify(defaultData));
      return defaultData;
    }
    const parsed = JSON.parse(item);
    if (key === 'byahe_fuel_prices' && Array.isArray(parsed)) {
      const hasOldStations = parsed.some((p: any) =>
        p.station_name?.includes('Petron Tagbilaran') ||
        p.station_name?.includes('Shell CPG') ||
        p.station_name?.includes('Caltex') ||
        p.station_name?.includes('Tubigon Wharf')
      );
      if (hasOldStations || parsed.length > 6) {
        localStorage.setItem(key, JSON.stringify(INITIAL_FUEL_PRICES));
        return INITIAL_FUEL_PRICES as unknown as T;
      }
    }
    return parsed;
  } catch (err) {
    console.error(`Error loading key ${key}:`, err);
    return defaultData;
  }
}

export function saveToStorage<T>(key: string, data: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (err) {
    console.error(`Error saving key ${key}:`, err);
  }
}
