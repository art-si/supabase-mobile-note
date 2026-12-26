import { defineStore } from 'pinia'
import { getUserFacingErrorMessage } from '@/api/supabase'
import { getCityWeather, getWeatherLocation, isWeatherCity, isWeatherReport, weatherDescription, type WeatherCity, type WeatherReport } from '@/api/weather'
import { dayKey, todayKey } from '@/utils/format'

const KEY = 'note-weather'
const REFRESH_INTERVAL_MS = 30 * 60_000

function isToday(report: WeatherReport | null) {
  return Boolean(report && dayKey(new Date(report.updatedAt).toISOString()) === todayKey())
}

function savePreference(city: WeatherCity | null, report: WeatherReport | null, source: 'location' | 'city') {
  try {
    if (city) uni.setStorageSync(KEY, JSON.stringify({ city, report, source }))
    else uni.removeStorageSync(KEY)
  } catch {
    // A storage quota error must not discard a successful forecast.
    console.warn('[weather] unable to save preference')
  }
}

function restore(): { city: WeatherCity | null; report: WeatherReport | null; source: 'location' | 'city' } {
  try {
    const saved: unknown = uni.getStorageSync(KEY)
    const value: unknown = typeof saved === 'string' && saved ? JSON.parse(saved) : saved
    if (value && typeof value === 'object' && 'city' in value && isWeatherCity(value.city)) {
      const report = 'report' in value && isWeatherReport(value.report) ? value.report : null
      return { city: value.city, report: report && report.updatedAt > 0 && report.updatedAt <= Date.now() ? report : null,
        source: 'source' in value && value.source === 'city' ? 'city' : 'location' }
    }
  } catch (error) {
    console.warn('[weather] unable to restore preference', error)
  }
  return { city: null, report: null, source: 'location' }
}

export const useWeatherStore = defineStore('weather', {
  state: () => ({ ...restore(), revision: 0, loading: false, locating: false, locationAttempted: false, error: '' }),
  getters: {
    fresh: state => isToday(state.report),
    headerLabel(): string {
      if (this.fresh && this.report) return `${weatherDescription(this.report.code)} · ${Math.round(this.report.temperature)}°C`
      if (this.locating) return '正在定位…'
      if (!this.city) return this.error ? '定位未完成' : '当地天气'
      return this.loading ? '更新天气中…' : '天气待更新'
    },
    icon(): 'sun' | 'rain' | 'cloud' | 'snow' | 'fog' | 'storm' {
      if (!this.fresh || !this.report) return 'cloud'
      const code = this.report.code
      if (code === 0) return 'sun'
      if (code === 45 || code === 48) return 'fog'
      if (code >= 95) return 'storm'
      if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow'
      return code >= 51 ? 'rain' : 'cloud'
    }
  },
  actions: {
    async refresh(force = false) {
      if (this.loading) return
      // #ifdef HARMONY_SHELL
      // The timeline can refresh already-authorized weather. A first permission prompt belongs to the weather button.
      if (!force && this.source === 'location' && !window.NoteHarmony?.hasLocationPermission?.()) return
      // #endif
      if (!force && this.report && isToday(this.report) && Date.now() - this.report.updatedAt < REFRESH_INTERVAL_MS) return
      if (!force && this.source === 'location' && this.locationAttempted && !this.city) return
      const revision = this.revision
      this.loading = true
      this.error = ''
      try {
        if (this.source === 'location') {
          this.locating = true
          this.locationAttempted = true
          const location = await getWeatherLocation()
          if (this.revision !== revision) return
          if (this.city && (this.city.latitude !== location.latitude || this.city.longitude !== location.longitude)) this.report = null
          this.city = location
          this.locating = false
        }
        const city = this.city
        if (!city) return
        const report = await getCityWeather(city)
        if (this.revision !== revision) return
        this.report = report
        savePreference(city, report, this.source)
      } catch (error) {
        if (this.revision === revision) this.error = getUserFacingErrorMessage(error, '天气暂不可用，请稍后重试')
      } finally {
        if (this.revision === revision) {
          this.locating = false
          this.loading = false
        }
      }
    },
    async selectCity(city: WeatherCity | null) {
      this.revision++
      this.loading = false
      this.locating = false
      this.source = city ? 'city' : 'location'
      this.city = city
      this.report = null
      savePreference(city, null, this.source)
      await this.refresh(true)
    },
    async useCurrentLocation() {
      await this.selectCity(null)
    }
  }
})
