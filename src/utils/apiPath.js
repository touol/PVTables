// Путь к API gtsAPI. Задаётся системной настройкой gtsapi_api_path (по умолчанию «gtsapi»);
// плагин gtsAPI выводит его на страницу как window.gtsapi_api_path = "/gtsapi/".
// Прибивать «/api/» в компонентах нельзя: на сайте путь может быть другим
// (например, /api занят чужим роутером). Все адреса API строить через apiUrl().
//
// SSR (Node): окна нет — путь приходит в globalThis.gtsapi_api_path, хост — в SSR_BASE_URL.

const DEFAULT_PATH = '/gtsapi/'

function normalize(p) {
  p = String(p || '').trim().replace(/^\/+|\/+$/g, '')
  return p ? `/${p}/` : DEFAULT_PATH
}

// «/gtsapi/» — с ведущим и завершающим слешем
export function apiPath() {
  if (typeof window !== 'undefined') return normalize(window.gtsapi_api_path)
  const origin = typeof globalThis.SSR_BASE_URL !== 'undefined' ? globalThis.SSR_BASE_URL : 'http://localhost/'
  return origin.replace(/\/+$/, '') + normalize(globalThis.gtsapi_api_path)
}

// apiUrl('gsOrder') → «/gtsapi/gsOrder»; apiUrl('files?path=…') → «/gtsapi/files?path=…»
export function apiUrl(rest = '') {
  return apiPath() + String(rest).replace(/^\/+/, '')
}

export default apiUrl
