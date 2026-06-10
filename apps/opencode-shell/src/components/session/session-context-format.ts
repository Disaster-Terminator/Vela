import { DateTime } from "luxon"

export function createSessionContextFormatter(locale: string) {
  return {
    number(value: number | null | undefined) {
      if (value === undefined) return "—"
      if (value === null) return "—"
      return value.toLocaleString(locale)
    },
    percent(value: number | null | undefined) {
      if (value === undefined) return "—"
      if (value === null) return "—"
      return value.toLocaleString(locale) + "%"
    },
    time(value: number | undefined) {
      if (!value) return "—"
      return DateTime.fromMillis(value).setLocale(locale).toLocaleString(DateTime.DATETIME_MED)
    },
    duration(value: number | undefined) {
      if (value === undefined) return "—"
      if (value < 1_000) return `${Math.round(value).toLocaleString(locale)} ms`
      return `${(Math.round(value / 100) / 10).toLocaleString(locale)} s`
    },
  }
}
